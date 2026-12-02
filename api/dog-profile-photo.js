// api/dog-profile-photo.js — delivery of a dog's PRIVATE profile photo
// (IGV1-PUBLIC-MEDIA-LOCAL-01, G09). Same audience the photo always had on the
// public QR Passport: whoever holds the passportId. It is looked up by
// passportId ONLY (never a public dogId lookup), exactly like api/passport.js.
//
// GET /api/dog-profile-photo?passportId=XXXXX
//   -> 200 image bytes served by this function (same-origin; no redirect, no
//      native signed URL, no storage locator reaches the browser), no-store
//      | 404 | 429 | 500. The URL is stable; every request re-resolves
//      eligibility and re-validates the object's generation and metadata.
// POST /api/dog-profile-photo {dogId}  (Bearer) — owner / claimant, no
//   Passport ID needed -> 200 image bytes (no-store) | 401 | 404 | 429 | 500
//   (the app fetches it with the token and shows a local blob URL)
// HEAD (and any other method) -> 405 with no body and no Firestore/Storage
//   access.
//
// The dog document's `profilePhotoPath` is only a locator (the dog document
// is user-writable): the path must sit under dogs/{uid}/{thisDogDocId}/
// profile/, and the object's own server-written metadata must name this dog
// and uploader (see validateProfileObject). Authorization is re-derived on
// every request; nothing is stored. Dogs whose photo is still a legacy public
// URL never reach this route (their stored URL is unchanged). Bytes already
// fetched cannot be recalled, and an in-flight request is not cancelled.
//
// Size: served bytes are bounded (MAX_PROFILE_PHOTO_BYTES, well under Vercel's
// 4.5 MB response limit); the size is checked from the pinned metadata before
// download and against the downloaded length; anything else fails closed.
//
// QA-only: when IGV1_QA_SYNTHETIC_GRANT is configured (exact approved QA
// project only) a fresh request must first be atomically admitted by the
// fixture grant (open, unexpired, count/bytes reserved, in-flight marked) and
// is released in `finally`; a closed + drained grant answers 410 before any
// bucket call — see api/_lib/qa-synthetic-grant.js. Unset = no effect (the live
// route has no grant, quota or extra reads). The app does not cancel requests
// admitted before a closure and cannot recall bytes already delivered.

import { randomUUID } from 'node:crypto'
import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { getAuth } from 'firebase-admin/auth'
import { requireStorageBucket, logConfigError } from './_lib/require-config.js'
import { checkRateLimit, getClientIp, hashClientKey } from './_lib/rate-limit.js'
import { logSanitizedError } from './_lib/http-helpers.js'
import {
  applyDeliveryHeaders, isValidPassportId, isSafeId, parseProfilePath,
  resolvePublicPassportDog, readPrivateProfilePhoto, sendPrivateProfilePhoto, canReadOwnDog,
  MAX_PROFILE_PHOTO_BYTES, REDIRECT_CACHE_CONTROL,
} from './_lib/public-media-delivery.js'
import {
  resolveQaGrantConfig, admitQaGrant, releaseQaGrant, QA_RESERVE_BYTES, QA_RECEIPT_HEADER,
} from './_lib/qa-synthetic-grant.js'
import { createQaStorageBucket, resolveQaStorageIdentity } from './_lib/qa-storage-client.js'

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

async function readAndSend(res, { bucketName, bucket = getStorage().bucket(bucketName), dogId, dog, maxBytes }) {
  const photo = await readPrivateProfilePhoto({ bucket, dogId, dog, maxBytes })
  if (!photo) return notFound(res)
  return sendPrivateProfilePhoto(res, photo)
}

// QA-only denial mapping (fail closed; every status is no-store). 410 means
// exactly "grant closed AND every admitted request drained" for the fixture.
function qaDenied(res, reason) {
  applyDeliveryHeaders(res, REDIRECT_CACHE_CONTROL)
  if (reason === 'quota') return res.status(429).json({ error: 'Too many requests' })
  if (reason === 'closed-drained') return res.status(410).json({ error: 'Gone' })
  if (reason === 'bad-grant' || reason === 'bad-counters') return res.status(503).json({ error: 'Unavailable' })
  return res.status(404).json({ error: 'Not found' })
}

// Shared tail for both audiences, run only AFTER the caller established
// eligibility. In QA mode the admission transaction (open / unexpired / count /
// bytes / in-flight mark) happens before the first Storage call, so a denied
// or closed request makes zero bucket operations. An admitted request is never
// cancelled by a later closure; it drains and is marked completed in `finally`.
// No refund, no retry or resend after admission.
async function serveProfilePhoto(res, { db, bucketName, dogId, dog, qa }) {
  if (qa.mode !== 'on') return readAndSend(res, { bucketName, dogId, dog, maxBytes: MAX_PROFILE_PHOTO_BYTES })
  // QA identity (exact project + bucket + runtime credentials present) is
  // checked BEFORE admission so a bad identity spends no quota and makes no
  // bucket call; there is no fallback to the default client.
  if (!resolveQaStorageIdentity()) {
    logConfigError('dog-profile-photo', 'QA_STORAGE_IDENTITY_INVALID')
    return qaDenied(res, 'bad-grant')
  }
  const admission = await admitQaGrant({ db, grantId: qa.grantId, dogId, receiptId: randomUUID() })
  if (!admission.ok) return qaDenied(res, admission.reason)
  res.setHeader(QA_RECEIPT_HEADER, admission.receiptId)
  try {
    // Separate QA client with automatic retry disabled, created only now
    // (eligible + admitted); the default client is never used on this path.
    const bucket = await createQaStorageBucket({ bucketName })
    return await readAndSend(res, { bucketName, bucket, dogId, dog, maxBytes: QA_RESERVE_BYTES })
  } finally {
    // A failed release leaves the grant 'draining' (never wrongly drained).
    try { await releaseQaGrant({ db, grantId: qa.grantId, receiptId: admission.receiptId }) } catch { logSanitizedError('dog-profile-photo', 'QA_RELEASE_FAILED') }
  }
}

// POST { dogId } + Bearer token — owner / transfer-claimant display. Works with
// no usable Passport ID. Entitlement is re-derived server-side on every call
// from the dog document (breeder-of-record or current owner, or the verified-
// email transfer claimant of a still-'transferred' dog — the same predicates
// as firestore.rules / api/claim-transferred-dogs.js).
async function ownerPhoto(req, res, bucketName, qa) {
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
    const db = getFirestore()
    const snap = await db.collection('dogs').doc(dogId).get()
    const dog = snap.exists ? snap.data() : null
    const isClaimant = Boolean(dog) && verified && typeof email === 'string' && dog.status === 'transferred'
      && typeof dog.buyerEmail === 'string' && dog.buyerEmail === email.toLowerCase()
    if (!dog || !(canReadOwnDog(dog, uid) || isClaimant)) return notFound(res)
    if (!parseProfilePath(dog.profilePhotoPath, dogId)) return notFound(res)
    return await serveProfilePhoto(res, { db, bucketName, dogId, dog, qa })
  } catch {
    logSanitizedError('dog-profile-photo', 'OWNER_PHOTO_FAILED')
    return res.status(500).json({ error: 'Could not load photo' })
  }
}

export default async function handler(req, res) {
  // No-store (incl. CDN override) before ANY response — 401/400/405/429/500 as
  // well as the photo itself — so no edge cache can hold any outcome.
  applyDeliveryHeaders(res, REDIRECT_CACHE_CONTROL)
  if (req.method !== 'GET' && req.method !== 'POST') {
    // HEAD included: zero media bytes and no Firestore/Storage access.
    res.setHeader('Allow', 'GET, POST')
    return req.method === 'HEAD' ? res.status(405).end() : res.status(405).json({ error: 'Method not allowed' })
  }

  const limit = checkRateLimit(`profile:${hashClientKey(getClientIp(req))}`, undefined, RATE_LIMIT_MAX)
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds))
    return res.status(429).json({ error: 'Too many requests' })
  }

  // QA grant mode: a mismatched/bad configuration serves nothing at all.
  const qa = resolveQaGrantConfig()
  if (qa.mode === 'invalid') {
    logConfigError('dog-profile-photo', 'QA_GRANT_CONFIG_INVALID')
    return res.status(503).json({ error: 'Unavailable' })
  }

  const bucketName = requireStorageBucket()
  if (!bucketName) {
    logConfigError('dog-profile-photo', 'STORAGE_BUCKET_NOT_CONFIGURED')
    return res.status(500).json({ error: 'FIREBASE_STORAGE_BUCKET not configured' })
  }

  if (req.method === 'POST') return ownerPhoto(req, res, bucketName, qa)

  const passportId = req.query?.passportId
  if (!isValidPassportId(passportId)) return res.status(400).json({ error: 'passportId required' })

  try {
    // Same resolver api/passport.js uses: a Passport the page would not show
    // (or that no longer resolves) gets no bytes — on every request, so a
    // revisit works only while still eligible.
    const db = getFirestore()
    const resolved = await resolvePublicPassportDog(db, passportId)
    if (!resolved) return notFound(res)
    if (!parseProfilePath(resolved.data.profilePhotoPath, resolved.id)) return notFound(res)
    return await serveProfilePhoto(res, { db, bucketName, dogId: resolved.id, dog: resolved.data, qa })
  } catch {
    logSanitizedError('dog-profile-photo', 'DELIVERY_FAILED')
    return res.status(500).json({ error: 'Could not load photo' })
  }
}
