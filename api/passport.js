// api/passport.js — Public QR Passport lookup.
//
// WHY THIS EXISTS: after locking down firestore.rules so only a dog's
// breeder/owner can read its document, the public "scan a QR code, see
// the dog's passport without logging in" flow broke (rules no longer
// allow an anonymous client to query `dogs` directly). This endpoint
// uses the Firebase Admin SDK (server-side, bypasses Firestore rules
// entirely) to do that lookup, returning an explicit field allowlist —
// never the raw document.
//
// ADR-002 Phase A (accepted 2026-07-14): microchip and ANKC/pedigree
// registration are private by default — removed from this allowlist.
// sourceType (with the same BREEDER_ISSUED legacy fallback used
// elsewhere) and isDeceased are added. Never add a real person's or
// organisation's name/identity to this response — see ADR-002 §5/§7.
//
// ADR-002 Phase C1: rate-limited by client IP (see api/_lib/rate-limit.js
// for the limiter itself and its documented serverless limitations). The
// rate-limit check runs before any passportId validation or Firestore
// query, so a 429 never differs in timing/shape based on whether the
// requested passport would have existed.
//
// GET /api/passport?passportId=XXXXX
// Returns: { dog: {...}, vaccines: [...], healthTests: [...] } | 404 | 429

import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { checkRateLimit, getClientIp, hashClientKey } from './_lib/rate-limit.js'
import { logSanitizedError } from './_lib/http-helpers.js'
import { dogProfilePhotoForResponse, resolvePublicPassportDog } from './_lib/public-media-delivery.js'

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  })
}

const db = getFirestore()
// Serverless: Firestore's REST transport avoids the per-instance gRPC channel
// setup that dominated public QR passport latency (measured on staging).
try { db.settings({ preferRest: true }) } catch { /* already initialised elsewhere */ }

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  // Rate limit first, before any other validation or lookup — applies
  // uniformly regardless of what's being requested or whether it exists.
  const clientKey = hashClientKey(getClientIp(req))
  const rateLimitResult = checkRateLimit(clientKey)
  if (!rateLimitResult.allowed) {
    res.setHeader('Retry-After', String(rateLimitResult.retryAfterSeconds))
    return res.status(429).json({ error: 'Too many requests' })
  }

  const { passportId } = req.query
  if (typeof passportId !== 'string' || !passportId || passportId.length > 128) {
    return res.status(400).json({ error: 'passportId required' })
  }

  const t0 = Date.now()
  const timing = []
  const mark = name => timing.push(`${name};dur=${Date.now() - t0}`)
  try {
    // Shared with api/dog-profile-photo.js so the photo route and this page
    // can never disagree about which Passport is publicly resolvable.
    const resolved = await resolvePublicPassportDog(db, passportId)

    mark('dog')
    if (!resolved) {
      return res.status(404).json({ error: 'Passport not found' })
    }

    const dogDoc = { id: resolved.id }
    const dogData = resolved.data

    // Explicit public allowlist (ADR-002 Phase A) — never the raw
    // document. Deliberately excludes: microchip, ankc/pedigree
    // registration (private by default per ADR-002 §9 Decisions 7-8),
    // tenantId, currentOwnerId, createdByUserId, originBreederId, notes,
    // buyer/reservation/deposit fields, breeder ID values, document
    // storage paths, and any real person/organisation name.
    const dog = {
      id: dogDoc.id,
      name: dogData.name,
      breed: dogData.breed,
      sex: dogData.sex,
      dateOfBirth: dogData.dateOfBirth,
      colour: dogData.colour,
      lifeStage: dogData.lifeStage,
      // Private-delivery route (api/dog-profile-photo.js, keyed by this same
      // passportId) when a private photo is recorded; otherwise the legacy
      // stored URL, unchanged. Never a signed link.
      profilePhoto: dogProfilePhotoForResponse(dogDoc.id, dogData),
      passportId: dogData.passportId,
      status: dogData.status || null,
      // Same read-time legacy fallback used throughout the app (see
      // normalizeDog() in src/lib/db.ts) — absence of sourceType means
      // "known-breeder-issued, pre-dating ADR-001", never "unknown".
      sourceType: dogData.sourceType || 'BREEDER_ISSUED',
      isDeceased: dogData.isDeceased || false,
    }

    const [vaccinesSnap, healthTestsSnap] = await Promise.all([
      db.collection('vaccineRecords').where('dogId', '==', dogDoc.id).get(),
      db.collection('healthTests').where('dogId', '==', dogDoc.id).get(),
    ])

    mark('records')
    const vaccines = vaccinesSnap.docs.map(v => {
      const d = v.data()
      return {
        id: v.id,
        name: d.name,
        dateGiven: d.dateGiven,
        nextDue: d.nextDue || null,
        vetClinic: d.vetClinic || null,
        uncertain: d.uncertain || false,
      }
    })

    const healthTests = healthTestsSnap.docs.map(h => {
      const d = h.data()
      return {
        id: h.id,
        testType: d.testType,
        result: d.result,
        dateTested: d.dateTested,
        lab: d.lab || null,
        certNumber: d.certNumber || null,
      }
    })

    // Log the scan (write-only — clients can never read scanLogs back
    // per firestore.rules, only this trusted server can).
    try {
      await db.collection('scanLogs').add({
        dogId: dogDoc.id,
        passportId,
        scannedAt: new Date().toISOString(),
        result: 'public_view',
      })
    } catch {
      logSanitizedError('passport-scan', 'SCAN_LOG_FAILED')
    }

    mark('log')
    res.setHeader('Server-Timing', timing.join(', '))
    return res.status(200).json({ dog, vaccines, healthTests })
  } catch {
    logSanitizedError('passport', 'LOOKUP_FAILED')
    return res.status(500).json({ error: 'Could not load this profile. Please try again.' })
  }
}
