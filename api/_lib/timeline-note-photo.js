// api/_lib/timeline-note-photo.js — private Timeline/Activity Note photos
// (IGV1-P0-TIMELINE-PRIVACY-01, #103).
//
// New note photos are never public: the object is created private at its
// very first write, no permanent URL is ever stored or returned, and every
// view goes through api/get-note-photo-url.js, which issues a short-lived
// signed read link only after deriving — server-side — that the requester
// may see that exact note's image.
//
// TRUSTED BINDING: the upload endpoint (Admin SDK) writes a
// `timelineNotePhotoUploads/{photoRef}` record {dogId, uploaderUid, path,
// createdAt}. The note stores only the opaque `photoRef` (never a path or
// URL). The signer never accepts a client path; it reads the storage path
// from that server-written record and only when the record's dog/uploader
// match the note's dogId/createdBy. The collection is default-denied to
// clients by firestore.rules' catch-all.

import { randomUUID } from 'node:crypto'
import { hasDogWriteAccess } from './dog-access.js'

export const UPLOADS_COLLECTION = 'timelineNotePhotoUploads'
export const NOTE_PHOTO_CACHE_CONTROL = 'private, no-store'
export const NOTE_PHOTO_SIGNED_URL_TTL_MS = 5 * 60 * 1000 // hard maximum
const ID_RE = /^[A-Za-z0-9_-]{1,160}$/

export const isSafeId = v => typeof v === 'string' && ID_RE.test(v)

// Creates the private object, then the server-side binding record.
// Fails closed: any error propagates, there is NO retry with a default ACL,
// and nothing public is ever granted. `predefinedAcl: 'private'` is applied
// on the creation request itself (attested Fine-grained bucket mode).
export async function createPrivateNotePhoto({ bucket, db, uid, dogId, buffer, mediaType, ext, now = () => new Date() }) {
  const photoRef = randomUUID()
  const path = `dogs/${uid}/${dogId}/notes/${photoRef}.${ext}`
  const file = bucket.file(path)
  await file.save(buffer, {
    resumable: false,
    predefinedAcl: 'private',
    metadata: { contentType: mediaType, cacheControl: NOTE_PHOTO_CACHE_CONTROL },
  })
  try {
    await db.collection(UPLOADS_COLLECTION).doc(photoRef).set({
      dogId, uploaderUid: uid, path, createdAt: now().toISOString(),
    })
  } catch (err) {
    // An unbound private object is unreachable; remove it best-effort.
    try { await file.delete({ ignoreNotFound: true }) } catch { /* private anyway */ }
    throw err
  }
  return { photoRef }
}

const deny = (status = 404) => ({ ok: false, status, error: status === 400 ? 'Invalid request' : 'Photo unavailable' })

// Pure authorization: returns { ok:true, path } or { ok:false, status, error }.
// `deps` supplies reads only (so it is testable without Firebase):
//   getDog(id), getNote(id), getUpload(ref), findLiveNoteIdsByPhotoRef(ref),
//   getSnapshot(id), latestSnapshotIdFor(uid, dogId)
export async function resolveNotePhotoAccess(deps, { uid, noteId, snapshotId }) {
  if (!uid || !isSafeId(noteId) || (snapshotId !== undefined && !isSafeId(snapshotId))) return deny(400)

  let note, boundaryMs = null
  if (snapshotId === undefined) {
    // Live access: current effective owner only. A former owner never gets
    // live note access — they must present their frozen snapshot.
    note = await deps.getNote(noteId)
    if (!note || !isSafeId(note.dogId)) return deny()
    const dog = await deps.getDog(note.dogId)
    if (!hasDogWriteAccess(dog, uid)) return deny()
  } else {
    // Frozen access: the requester's own LATEST snapshot for that dog (the
    // same one get-dog-history presents), the exact note inside it, and only
    // if the requester authored it.
    const snap = await deps.getSnapshot(snapshotId)
    if (!snap || snap.fromOwnerId !== uid || !isSafeId(snap.dogId)) return deny()
    if (await deps.latestSnapshotIdFor(uid, snap.dogId) !== snapshotId) return deny()
    note = (Array.isArray(snap.activityNotes) ? snap.activityNotes : []).find(n => n && n.id === noteId)
    if (!note || note.createdBy !== uid || note.dogId !== snap.dogId) return deny()
    boundaryMs = Date.parse(snap.transferredAt)
    if (!Number.isFinite(boundaryMs)) return deny()
  }

  const photoRef = note.photoRef
  if (photoRef == null && isSafeId(note.createdBy) && typeof note.photoUrl === 'string' && deps.bucketName) {
    // Only the original upload.js object format. Never sign a path sourced
    // from an editable note, including objects that have since gone private.
    const prefix = `https://storage.googleapis.com/${deps.bucketName}/dogs/${note.createdBy}/${note.dogId}/notes/`
    if (!note.photoUrl.startsWith(prefix)) return deny()
    const file = note.photoUrl.slice(prefix.length)
    if (!/^\d{13}-[a-z0-9]{6}\.(?:jpe?g|png|webp)$/.test(file)) return deny()
    if (boundaryMs !== null && Number(file.slice(0, 13)) > boundaryMs) return deny()
    return { ok: true, legacy: prefix + file }
  }
  if (!isSafeId(photoRef)) return deny()

  const upload = await deps.getUpload(photoRef)
  if (!upload || upload.dogId !== note.dogId || upload.uploaderUid !== note.createdBy) return deny()
  const prefix = `dogs/${upload.uploaderUid}/${upload.dogId}/notes/${photoRef}.`
  if (!isSafeId(upload.uploaderUid) || !isSafeId(upload.dogId) || typeof upload.path !== 'string'
    || !upload.path.startsWith(prefix) || !/^[a-z0-9]{2,5}$/.test(upload.path.slice(prefix.length))) return deny()
  if (boundaryMs !== null) {
    const uploadedMs = Date.parse(upload.createdAt)
    if (!Number.isFinite(uploadedMs) || uploadedMs > boundaryMs) return deny() // post-transfer image
  }

  // The image must be referenced by this note alone — never by another
  // note (on this or any other dog).
  const ids = await deps.findLiveNoteIdsByPhotoRef(photoRef)
  if (ids.some(id => id !== noteId)) return deny()
  return { ok: true, path: upload.path }
}

// Signs the read link with a bounded, non-cacheable-by-us response.
export async function signNotePhoto(bucket, path, now = Date.now()) {
  const [url] = await bucket.file(path).getSignedUrl({
    action: 'read',
    expires: now + NOTE_PHOTO_SIGNED_URL_TTL_MS,
  })
  return { url, expiresInSeconds: NOTE_PHOTO_SIGNED_URL_TTL_MS / 1000 }
}
