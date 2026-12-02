// api/dog-profile-photo.js — delivery of a dog's PRIVATE profile photo
// (IGV1-PUBLIC-MEDIA-LOCAL-01). Same audience the photo always had on the
// public QR Passport: whoever holds the passportId. It is looked up by
// passportId ONLY (never a public dogId lookup), exactly like api/passport.js.
//
// GET /api/dog-profile-photo?passportId=XXXXX
//   -> 302 (no-store, incl. CDN override) to a 60-second read link pinned to
//      the validated generation and content type | 404 | 429
// POST /api/dog-profile-photo {dogId}  (Bearer) — owner / claimant, no
//   Passport ID needed -> 200 {url} (no-store) | 401 | 404 | 429
//
// The dog document's `profilePhotoPath` is only a locator (the dog document
// is user-writable): the path must sit under dogs/{uid}/{thisDogDocId}/
// profile/, and the object's own server-written metadata must name this dog
// and uploader (see validateProfileObject). Authorization is re-derived on
// every request; no signed link is ever stored. Dogs whose photo is still a
// legacy public URL never reach this route (their stored URL is unchanged).

import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { getAuth } from 'firebase-admin/auth'
import { requireStorageBucket, logConfigError } from './_lib/require-config.js'
import { checkRateLimit, getClientIp, hashClientKey } from './_lib/rate-limit.js'
import { logSanitizedError } from './_lib/http-helpers.js'
import {
  applyDeliveryHeaders, isValidPassportId, isSafeId, parseProfilePath, validateProfileObject, signPinnedRead,
  resolvePublicPassportDog, mintProfilePhotoGrant, canReadOwnDog,
  PROFILE_REDIRECT_TTL_MS, OWNER_GRANT_TTL_MS, REDIRECT_CACHE_CONTROL,
} from './_lib/public-media-delivery.js'

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  })
}

// Higher than api/passport.js: a list or dashboard renders one avatar per dog.
const RATE_LIMIT_MAX = 300

const notFound = res => {
  applyDeliveryHeaders(res, 'private, no-store')
  return res.status(404).json({ error: 'Not found' })
}

// POST { dogId } + Bearer token — owner / transfer-claimant display. Works with
// no usable Passport ID. Entitlement is re-derived server-side on every call
// from the dog document (breeder-of-record or current owner, or the verified-
// email transfer claimant of a still-'transferred' dog — the same predicates
// as firestore.rules / api/claim-transferred-dogs.js). The short-lived link
// is returned only in this no-store response to that user; never stored.
async function ownerGrant(req, res, bucketName) {
  const idToken = (req.headers?.authorization || '').startsWith('Bearer ') ? req.headers.authorization.slice(7) : null
  if (!idToken) return res.status(401).json({ error: 'Missing Authorization header' })
  let uid, email, verified
  try {
    const decoded = await getAuth().verifyIdToken(idToken)
    uid = decoded.uid; email = decoded.email; verified = decoded.email_verified === true
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' })
  }
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body || '{}') } catch { return {} } })() : (req.body || {})
  const dogId = body.dogId
  if (!isSafeId(dogId)) return res.status(400).json({ error: 'dogId required' })

  try {
    const snap = await getFirestore().collection('dogs').doc(dogId).get()
    const dog = snap.exists ? snap.data() : null
    const isClaimant = Boolean(dog) && verified && typeof email === 'string' && dog.status === 'transferred'
      && typeof dog.buyerEmail === 'string' && dog.buyerEmail === email.toLowerCase()
    if (!dog || !(canReadOwnDog(dog, uid) || isClaimant)) return notFound(res)

    const url = await mintProfilePhotoGrant({ bucket: getStorage().bucket(bucketName), dogId, dog })
    if (!url) return notFound(res)
    applyDeliveryHeaders(res, 'private, no-store')
    return res.status(200).json({ url, expiresInSeconds: OWNER_GRANT_TTL_MS / 1000 })
  } catch {
    logSanitizedError('dog-profile-photo', 'OWNER_GRANT_FAILED')
    return res.status(500).json({ error: 'Could not load photo' })
  }
}

export default async function handler(req, res) {
  // No-store (incl. CDN override) before ANY response — 401/400/405/429/500 as
  // well as the grant and redirect — so no edge cache can hold any outcome.
  applyDeliveryHeaders(res, REDIRECT_CACHE_CONTROL)
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const limit = checkRateLimit(`profile:${hashClientKey(getClientIp(req))}`, undefined, RATE_LIMIT_MAX)
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds))
    return res.status(429).json({ error: 'Too many requests' })
  }

  if (req.method === 'POST') {
    const name = requireStorageBucket()
    if (!name) {
      logConfigError('dog-profile-photo', 'STORAGE_BUCKET_NOT_CONFIGURED')
      return res.status(500).json({ error: 'FIREBASE_STORAGE_BUCKET not configured' })
    }
    return ownerGrant(req, res, name)
  }

  const passportId = req.query?.passportId
  if (!isValidPassportId(passportId)) return res.status(400).json({ error: 'passportId required' })

  const bucketName = requireStorageBucket()
  if (!bucketName) {
    logConfigError('dog-profile-photo', 'STORAGE_BUCKET_NOT_CONFIGURED')
    return res.status(500).json({ error: 'FIREBASE_STORAGE_BUCKET not configured' })
  }

  try {
    // Same resolver api/passport.js uses: a Passport the page would not show
    // (or that no longer resolves) gets no fresh link — on every request, so a
    // revisit after an earlier link expired works only while still eligible.
    const resolved = await resolvePublicPassportDog(getFirestore(), passportId)
    if (!resolved) return notFound(res)
    const dogDoc = { id: resolved.id }
    const path = resolved.data.profilePhotoPath
    if (!parseProfilePath(path, dogDoc.id)) return notFound(res)

    const bucket = getStorage().bucket(bucketName)
    let metadata
    try {
      ;[metadata] = await bucket.file(path).getMetadata()
    } catch {
      return notFound(res)
    }
    const check = validateProfileObject({ dogId: dogDoc.id, path, metadata })
    if (!check.ok) return notFound(res)

    const url = await signPinnedRead(bucket, path, {
      generation: check.generation, contentType: check.contentType, ttlMs: PROFILE_REDIRECT_TTL_MS,
    })
    applyDeliveryHeaders(res, REDIRECT_CACHE_CONTROL)
    res.setHeader('Location', url)
    return res.status(302).end()
  } catch {
    logSanitizedError('dog-profile-photo', 'DELIVERY_FAILED')
    return res.status(500).json({ error: 'Could not load photo' })
  }
}
