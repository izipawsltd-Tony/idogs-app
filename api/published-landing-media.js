// api/published-landing-media.js — public delivery of PUBLISHED Landing Page
// Media (IGV1-PUBLIC-MEDIA-LOCAL-01). Published objects are private; this is
// the only way the public landing page reaches them.
//
// GET /api/published-landing-media?slotId=hero
//   -> 302 to a short-lived read link pinned to the validated generation and
//      content type | 404 | 429
//
// Re-derived on EVERY request: slotId must be one of the four fixed slots,
// the landingMediaPublished/{slotId} record must exist (so Remove/replace
// takes effect on the next request; drafts are never read here), and the
// record must agree with the object's own metadata/generation (see
// validateLandingPublished). Legacy records (public URL, no private
// delivery) are not served here — the client keeps using their stored URL.
// No client-supplied path, bucket, or generation is ever used (`v` is only a
// cache-busting hint and is ignored). The redirect is no-store (incl. CDN
// override) so a fresh decision is made on every load; an already-issued link
// lives at most LANDING_REDIRECT_TTL_MS.

import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { requireStorageBucket, logConfigError } from './_lib/require-config.js'
import { checkRateLimit, getClientIp, hashClientKey } from './_lib/rate-limit.js'
import { logSanitizedError } from './_lib/http-helpers.js'
import { isValidSlotId, LANDING_MEDIA_PUBLISHED_COLLECTION } from './_lib/landing-media.js'
import {
  applyDeliveryHeaders, validateLandingPublished, signPinnedRead,
  LANDING_REDIRECT_TTL_MS, REDIRECT_CACHE_CONTROL,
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

const RATE_LIMIT_MAX = 240

const notFound = res => {
  applyDeliveryHeaders(res, 'private, no-store')
  return res.status(404).json({ error: 'Not found' })
}

export default async function handler(req, res) {
  // No-store (incl. CDN override) before ANY response — 405/429/500/404 as well
  // as the redirect — so no edge cache can hold any outcome.
  applyDeliveryHeaders(res, REDIRECT_CACHE_CONTROL)
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

  const limit = checkRateLimit(`landing:${hashClientKey(getClientIp(req))}`, undefined, RATE_LIMIT_MAX)
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds))
    return res.status(429).json({ error: 'Too many requests' })
  }

  const bucketName = requireStorageBucket()
  if (!bucketName) {
    logConfigError('published-landing-media', 'STORAGE_BUCKET_NOT_CONFIGURED')
    return res.status(500).json({ error: 'FIREBASE_STORAGE_BUCKET not configured' })
  }

  const slotId = req.query?.slotId
  if (!isValidSlotId(slotId)) return notFound(res)

  try {
    const snap = await getFirestore().collection(LANDING_MEDIA_PUBLISHED_COLLECTION).doc(slotId).get()
    if (!snap.exists) return notFound(res)
    const record = snap.data()

    const bucket = getStorage().bucket(bucketName)
    let metadata
    try {
      ;[metadata] = await bucket.file(record.path).getMetadata()
    } catch {
      return notFound(res)
    }
    const check = validateLandingPublished({ slotId, record, metadata })
    if (!check.ok) return notFound(res)

    const url = await signPinnedRead(bucket, record.path, {
      generation: check.generation, contentType: check.contentType, ttlMs: LANDING_REDIRECT_TTL_MS,
    })
    applyDeliveryHeaders(res, REDIRECT_CACHE_CONTROL)
    res.setHeader('Location', url)
    return res.status(302).end()
  } catch {
    logSanitizedError('published-landing-media', 'DELIVERY_FAILED')
    return res.status(500).json({ error: 'Could not load media' })
  }
}
