// api/_lib/public-media-delivery.js — private-by-default storage + server-
// mediated delivery for the two media flows that used to be made public with
// file.makePublic(): dog profile photos (api/upload.js) and published
// Landing Page Media (api/manage-landing-media.js). (IGV1-PUBLIC-MEDIA-LOCAL-01)
//
// MODEL: objects are created PRIVATE (predefinedAcl 'private' on the
// creation request itself, never retried public). Nothing in Firestore ever
// holds a signed/bearer URL — only a path (a locator) and, for display
// cache-busting, a version. A viewer reaches the bytes through a same-origin
// route that re-derives authorization on EVERY request. Published Landing
// media then redirects to a short-lived read link pinned to the object's
// authoritative generation and content type; dog profile photos (G09) are
// instead served as same-origin application bytes (no URL leaves the server).
//
// TRUST: the dog document is user-writable (firestore.rules), so its
// `profilePhotoPath` is treated purely as a LOCATOR. Whether an object may be
// served is decided from facts a client cannot forge: the path must sit
// under `dogs/{uid}/{thatDogId}/profile/`, and the object's own custom
// metadata — written only by the Admin SDK at creation, Storage rules deny
// every client — must name the same dog/uploader. Generation and content
// type are always read from the object, never from the document.

import { randomUUID } from 'node:crypto'
import { extensionForLandingUpload } from './landing-media.js'

export const PROFILE_MEDIA_KIND = 'dog-profile'
export const LANDING_PUBLISHED_MEDIA_KIND = 'landing-published'
export const PRIVATE_DELIVERY = 'private-signed'

// TTL semantics: a link is only MINTED while the request is authorized right
// now, so an eligibility change (unpublish, ownership change, deletion) stops
// fresh links on the very next request. Links already handed out stay valid
// until they expire (<= the TTL below) and bytes already fetched/copied cannot
// be recalled; the short TTLs bound that window. Bytes are served with a short
// private object cache for the same reason.
export const LANDING_REDIRECT_TTL_MS = 2 * 60 * 1000
// Profile photos are served as application bytes through the function, so the
// response must stay safely below Vercel's 4.5 MB function response limit.
export const MAX_PROFILE_PHOTO_BYTES = 3 * 1024 * 1024
// The authorization response / redirect is never cached by browsers or CDNs.
export const REDIRECT_CACHE_CONTROL = 'private, no-store'
export const OBJECT_CACHE_CONTROL = 'private, max-age=60'

const ID_RE = /^[A-Za-z0-9_-]{1,160}$/
const OBJECT_ID_RE = /^[A-Za-z0-9-]{8,64}$/
const PASSPORT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const GENERATION_RE = /^\d{1,24}$/
const PROFILE_TYPES = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']])

export const isSafeId = v => typeof v === 'string' && ID_RE.test(v)
export const isValidPassportId = v => typeof v === 'string' && PASSPORT_ID_RE.test(v)

export function applyDeliveryHeaders(res, cacheControl) {
  res.setHeader('Cache-Control', cacheControl)
  // CDN-specific overrides so an edge cache can never hold an authorization
  // response or redirect even if a platform default would otherwise cache it.
  if (/no-store/.test(cacheControl)) {
    res.setHeader('CDN-Cache-Control', 'no-store')
    res.setHeader('Vercel-CDN-Cache-Control', 'no-store')
  }
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
}

// ── Dog profile photo ──

// Same-origin route (not a credential): re-authorizes on every request.
export function profilePhotoRoute(passportId, version) {
  if (!isValidPassportId(passportId)) return null
  const v = typeof version === 'string' && GENERATION_RE.test(version) ? `&v=${version}` : ''
  return `/api/dog-profile-photo?passportId=${encodeURIComponent(passportId)}${v}`
}

// Shape-only parse of a stored locator; null unless it is exactly
// dogs/{uid}/{dogId}/profile/{objectId}.{ext} for THIS dog.
export function parseProfilePath(path, dogId) {
  if (typeof path !== 'string' || !isSafeId(dogId)) return null
  const parts = path.split('/')
  if (parts.length !== 5 || parts[0] !== 'dogs' || parts[3] !== 'profile') return null
  if (!isSafeId(parts[1]) || parts[2] !== dogId) return null
  const dot = parts[4].lastIndexOf('.')
  if (dot < 1) return null
  const objectId = parts[4].slice(0, dot)
  const ext = parts[4].slice(dot + 1)
  if (!OBJECT_ID_RE.test(objectId) || ![...PROFILE_TYPES.values()].includes(ext)) return null
  return { uid: parts[1], dogId, objectId, ext }
}

// What a public/claim response may show for a dog: the private-delivery route
// when a valid private photo is recorded, else the legacy stored URL exactly
// as before (unchanged legacy records keep working).
export function dogProfilePhotoForResponse(dogId, dog) {
  if (dog && parseProfilePath(dog.profilePhotoPath, dogId)) {
    const route = profilePhotoRoute(dog.passportId, dog.profilePhotoVersion)
    if (route) return route
  }
  return typeof dog?.profilePhoto === 'string' && dog.profilePhoto ? dog.profilePhoto : null
}

// The ONE public Passport eligibility resolver: the same server-side lookup
// api/passport.js has always used (Admin SDK, passportId only, never a dogId
// or a client-supplied locator). Both the public Passport response and the
// public photo route call this, so the photo can never be served for a
// Passport the page itself would not show. Returns {id, data} or null.
export async function resolvePublicPassportDog(db, passportId) {
  // Same bounds api/passport.js has always enforced (kept loose so existing
  // Passports keep resolving); the photo route additionally pre-checks the
  // stricter isValidPassportId shape before calling.
  if (typeof passportId !== 'string' || !passportId || passportId.length > 128) return null
  const snap = await db.collection('dogs').where('passportId', '==', passportId).limit(1).get()
  if (snap.empty) return null
  const doc = snap.docs[0]
  const data = doc.data()
  if (!data) return null
  return { id: doc.id, data }
}

// Reads a dog's private profile photo as application bytes (same-origin
// delivery; no URL of any kind leaves the server). Reads the object's
// authoritative metadata, validates it, bounds the size BEFORE downloading,
// then downloads exactly the validated generation. `dog.profilePhotoVersion`
// (the generation recorded at upload) must agree with the object when
// present. Returns {contentType, buffer} or null (fail closed); provider
// errors propagate to the caller, which never retries. The caller has ALREADY
// established eligibility/entitlement for this request.
export async function readPrivateProfilePhoto({ bucket, dogId, dog, maxBytes = MAX_PROFILE_PHOTO_BYTES }) {
  const path = dog?.profilePhotoPath
  if (!parseProfilePath(path, dogId)) return null
  let metadata
  try {
    ;[metadata] = await bucket.file(path).getMetadata()
  } catch {
    return null
  }
  const check = validateProfileObject({ dogId, path, metadata })
  if (!check.ok) return null
  const recorded = dog.profilePhotoVersion
  if (typeof recorded === 'string' && GENERATION_RE.test(recorded) && recorded !== check.generation) return null
  const size = typeof metadata.size === 'string' || typeof metadata.size === 'number' ? Number(metadata.size) : NaN
  if (!Number.isSafeInteger(size) || size <= 0 || size > maxBytes) return null
  const [buffer] = await bucket.file(path, { generation: check.generation }).download()
  if (!Buffer.isBuffer(buffer) || buffer.length !== size) return null
  return { contentType: check.contentType, buffer }
}

// Writes the bytes as a same-origin response. Only called after every check
// above has passed; headers (no-store etc.) were applied at request entry.
export function sendPrivateProfilePhoto(res, { contentType, buffer }) {
  res.setHeader('Content-Type', contentType)
  res.setHeader('Content-Length', String(buffer.length))
  res.setHeader('Content-Disposition', 'inline')
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  res.status(200)
  return res.end(buffer)
}

// Read-level entitlement for the owner UI: the breeder of record (tenantId,
// permanent provenance) or the current owner — identical to the check
// api/get-signed-url.js and firestore.rules' dogBelongsToUser apply.
export function canReadOwnDog(dog, uid) {
  if (!dog || typeof uid !== 'string' || !uid) return false
  if (dog.tenantId === uid) return true
  return Object.prototype.hasOwnProperty.call(dog, 'currentOwnerId') && dog.currentOwnerId === uid
}

// Creates the private object. Fails closed: any error propagates, there is
// no retry with a default ACL, nothing public is ever granted.
export async function createPrivateProfilePhoto({ bucket, uid, dogId, buffer, mediaType, ext, objectId = randomUUID() }) {
  if (!isSafeId(uid) || !isSafeId(dogId) || PROFILE_TYPES.get(mediaType) !== ext) {
    throw new Error('UNSUPPORTED_PROFILE_PHOTO')
  }
  // Never create an object the same-origin reader would refuse to serve.
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > MAX_PROFILE_PHOTO_BYTES) {
    throw new Error('PROFILE_PHOTO_SIZE')
  }
  const path = `dogs/${uid}/${dogId}/profile/${objectId}.${ext}`
  const file = bucket.file(path)
  await file.save(buffer, {
    resumable: false,
    predefinedAcl: 'private',
    metadata: {
      contentType: mediaType,
      cacheControl: OBJECT_CACHE_CONTROL,
      metadata: { idogsMedia: PROFILE_MEDIA_KIND, dogId, uploaderUid: uid },
    },
  })
  const [meta] = await file.getMetadata()
  const generation = String(meta?.generation ?? '')
  if (!GENERATION_RE.test(generation)) {
    await discardObjectQuietly(bucket, path)
    throw new Error('GENERATION_UNAVAILABLE')
  }
  return { path, generation }
}

// Pure: decides whether `metadata` (read from the object) authorizes serving
// `path` as dogId's profile photo. Returns {ok, contentType, generation}.
export function validateProfileObject({ dogId, path, metadata }) {
  const parsed = parseProfilePath(path, dogId)
  if (!parsed || !metadata || typeof metadata !== 'object') return { ok: false }
  const custom = metadata.metadata || {}
  if (custom.idogsMedia !== PROFILE_MEDIA_KIND || custom.dogId !== dogId || custom.uploaderUid !== parsed.uid) return { ok: false }
  if (PROFILE_TYPES.get(metadata.contentType) !== parsed.ext) return { ok: false }
  const generation = String(metadata.generation ?? '')
  if (!GENERATION_RE.test(generation)) return { ok: false }
  return { ok: true, contentType: metadata.contentType, generation }
}

export async function discardObjectQuietly(bucket, path) {
  try { await bucket.file(path).delete({ ignoreNotFound: true }) } catch { /* private object; best effort */ }
}

// Removes the SUPERSEDED private profile photo of this same dog after a
// replacement committed. Never touches legacy fixed-path objects or anything
// that does not validate as this dog's own private profile object.
export async function deleteSupersededProfilePhoto({ bucket, dogId, previousPath, currentPath }) {
  if (!previousPath || previousPath === currentPath || !parseProfilePath(previousPath, dogId)) return
  try {
    const [metadata] = await bucket.file(previousPath).getMetadata()
    if (validateProfileObject({ dogId, path: previousPath, metadata }).ok) await discardObjectQuietly(bucket, previousPath)
  } catch { /* already gone or unreadable: nothing to clean */ }
}

// ── Published Landing Media ──

export function landingPublishedPath(slotId, ext, objectId = randomUUID()) {
  return `landing-media/${slotId}/published/${objectId}.${ext}`
}

export function landingPublishedRoute(slotId, generation) {
  const v = typeof generation === 'string' && GENERATION_RE.test(generation) ? `&v=${generation}` : ''
  return `/api/published-landing-media?slotId=${encodeURIComponent(slotId)}${v}`
}

// Pure: `record` is the landingMediaPublished/{slotId} document (write-denied
// to every client by firestore.rules, so server-trusted); `metadata` is read
// from the object. Both must agree, and the path must be a PUBLISHED path of
// this slot (never a draft path or another slot's object).
export function validateLandingPublished({ slotId, record, metadata }) {
  if (!record || record.slotId !== slotId || record.delivery !== PRIVATE_DELIVERY) return { ok: false }
  const parts = typeof record.path === 'string' ? record.path.split('/') : []
  if (parts.length !== 4 || parts[0] !== 'landing-media' || parts[1] !== slotId || parts[2] !== 'published') return { ok: false }
  const dot = parts[3].lastIndexOf('.')
  if (dot < 1 || !OBJECT_ID_RE.test(parts[3].slice(0, dot))) return { ok: false }
  const ext = extensionForLandingUpload(record.kind, record.contentType)
  if (!ext || parts[3].slice(dot + 1) !== ext) return { ok: false }
  if (!metadata || metadata.contentType !== record.contentType) return { ok: false }
  const custom = metadata.metadata || {}
  if (custom.idogsMedia !== LANDING_PUBLISHED_MEDIA_KIND || custom.slotId !== slotId) return { ok: false }
  const generation = String(metadata.generation ?? '')
  if (!GENERATION_RE.test(generation) || generation !== String(record.generation ?? '')) return { ok: false }
  return { ok: true, contentType: record.contentType, generation }
}

// ── Shared ──

// Short-lived read link pinned to the exact generation that was validated and
// to the validated content type. Returned only as a redirect target, never
// stored.
export async function signPinnedRead(bucket, path, { generation, contentType, ttlMs, now = Date.now() }) {
  const [url] = await bucket.file(path, { generation }).getSignedUrl({
    version: 'v4',
    action: 'read',
    expires: now + ttlMs,
    responseType: contentType,
  })
  return url
}
