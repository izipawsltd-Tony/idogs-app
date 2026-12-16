// api/upload.js — unified photo upload endpoint.
//
// Merges the former api/upload-photo.js + api/upload-note-photo.js into
// one function to stay within Vercel's Hobby plan limit of 12 serverless
// functions. Differentiated via ?type= query param:
//
//   ?type=profile (default) — dog's profile picture. PRIVATE object at a
//     fresh path (dogs/{uid}/{dogId}/profile/{uuid}.{ext}); records only
//     `profilePhotoPath`/`profilePhotoVersion` on the dog (never a URL) and
//     replaces the previous private photo. Served via api/dog-profile-photo.js.
//
//   ?type=note — a photo attached to an ActivityNote (timeline/story
//     entry). Unique filename per upload (a dog can have many note
//     photos over its lifetime). Does NOT touch profilePhoto. The object is
//     PRIVATE (see _lib/timeline-note-photo.js); only a server-side
//     binding record is written, and the client saves the returned opaque
//     photoRef onto the note itself separately.
//
// Kept as two clearly-separate branches rather than unified logic, to
// preserve exactly the separation upload-note-photo.js was originally
// created to guarantee: a note upload must never be able to silently
// overwrite the dog's profile photo.
//
// SECURITY FIX: previously trusted dogId/userId straight from the
// request body with no auth check — anyone who knew/guessed a dogId
// could overwrite another breeder's dog's profile photo. Now requires a
// valid Firebase ID token and verifies the caller owns/breeds the dog.

import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getStorage } from 'firebase-admin/storage'
import { getFirestore } from 'firebase-admin/firestore'
import { requireStorageBucket, logConfigError } from './_lib/require-config.js'
import { logSanitizedError } from './_lib/http-helpers.js'
import { canAddDogRecord } from './_lib/dog-access.js'
import { processImageForStorage, ImagePipelineError } from './_lib/image-pipeline.js'
import { createPrivateNotePhoto, NOTE_PHOTO_CACHE_CONTROL, isSafeId } from './_lib/timeline-note-photo.js'

import { createPrivateProfilePhoto, deleteSupersededProfilePhoto, discardObjectQuietly, MAX_PROFILE_PHOTO_BYTES } from './_lib/public-media-delivery.js'

class ProfileUploadDenied extends Error {}

// Bounded staging-isolation safety patch: storageBucket is intentionally
// NOT passed here anymore — it used to fall back to
// `${FIREBASE_PROJECT_ID}.firebasestorage.app`, and ultimately to the
// hardcoded PRODUCTION bucket name if even FIREBASE_PROJECT_ID was
// missing. The bucket is now resolved explicitly, per request, via
// requireStorageBucket() below and passed directly to
// getStorage().bucket(name) at the point of use — never defaulted here.
if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  })
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const uploadType = req.query?.type === undefined ? 'profile' : req.query.type
  if (uploadType !== 'note' && uploadType !== 'profile') return res.status(400).json({ error: 'Unsupported upload type' })
  if (uploadType === 'note') res.setHeader('Cache-Control', NOTE_PHOTO_CACHE_CONTROL)

  // Fail closed BEFORE any Firebase/Storage request, and before even
  // verifying the caller's token — a missing/malformed
  // FIREBASE_STORAGE_BUCKET must never be papered over by silently
  // targeting production, regardless of who's asking.
  const bucketName = requireStorageBucket()
  if (!bucketName) {
    logConfigError('upload', 'STORAGE_BUCKET_NOT_CONFIGURED')
    return res.status(500).json({ error: 'FIREBASE_STORAGE_BUCKET not configured' })
  }

  const authHeader = req.headers.authorization || ''
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null
  if (!idToken) {
    return res.status(401).json({ error: 'Missing Authorization header' })
  }

  let uid
  try {
    const decoded = await getAuth().verifyIdToken(idToken)
    uid = decoded.uid
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' })
  }

  // mediaType is deliberately no longer read from the body at all — see
  // api/_lib/image-pipeline.js: the actual file type is always sniffed
  // from the real bytes, never trusted from a client-supplied claim.
  const { dogId, privateNoteBase64 } = req.body || {}
  if (uploadType === 'note' && !privateNoteBase64 && req.body?.base64) {
    return res.status(426).json({ error: 'Update iDogs to save private timeline photos.' })
  }
  if (uploadType !== 'note' && privateNoteBase64 !== undefined) {
    return res.status(400).json({ error: 'Invalid photo destination' })
  }
  const privateProfile = req.body?.privateProfileBase64
  if ((uploadType === 'note' && privateProfile !== undefined) ||
      (req.body?.base64 !== undefined && (privateNoteBase64 !== undefined || privateProfile !== undefined))) {
    return res.status(400).json({ error: 'Ambiguous image request' })
  }
  const base64 = uploadType === 'note' ? privateNoteBase64 : privateProfile ?? req.body?.base64
  if (typeof base64 !== 'string' || !base64 || !dogId || !isSafeId(dogId)) {
    return res.status(400).json({ error: 'Missing required fields' })
  }

  const db = getFirestore()

  try {
    const dogSnap = await db.collection('dogs').doc(dogId).get()
    if (!dogSnap.exists) {
      return res.status(404).json({ error: 'Dog not found' })
    }
    const dog = dogSnap.data()
    // Codex H8 (round 2) — both branches below create/overwrite new
    // dog-associated content (the dogs.profilePhoto field, or a photo
    // destined for a new ActivityNote), so this must match
    // firestore.rules' dogAllowsNewRecords (current effective owner only,
    // never on a restricted dog) — not the broader read-level
    // tenantId-OR-currentOwnerId check this used to have, which let a
    // former breeder (tenantId still matches, no longer currentOwnerId)
    // overwrite a dog they no longer own's profile photo, or upload note
    // photos for a dog whose activityNotes writes firestore.rules would
    // otherwise deny outright.
    if (!canAddDogRecord(dog, uid)) {
      return res.status(403).json({ error: 'Not authorized to upload photos for this dog' })
    }

    const bucket = getStorage().bucket(bucketName)
    const rawBuffer = Buffer.from(base64, 'base64')

    // The one reusable pipeline (Slice 2) — sniffs the real file type
    // from its bytes (JPEG/PNG/WebP pass through unchanged; HEIC/HEIF is
    // actually decoded via heic-convert + sharp, fixing what was
    // previously a broken HEIC path — see image-pipeline.js's own header
    // comment) and rejects anything else (including a mislabeled or
    // corrupt file, or a file exceeding the size limit) before any
    // Storage write is attempted.
    let buffer, finalMediaType, ext
    try {
      const processed = await processImageForStorage(rawBuffer)
      buffer = processed.buffer
      finalMediaType = processed.mimeType
      ext = processed.extension
    } catch (err) {
      if (err instanceof ImagePipelineError) {
        return res.status(400).json({ error: err.message, reason: err.code })
      }
      throw err
    }

    if (uploadType === 'note') {
      // ── Note photo: PRIVATE from the first creation request (#103). No
      // makePublic, no public/token URL; the client saves only the opaque
      // photoRef and views it via /api/get-note-photo-url. Any failure
      // (including an ACL rejection) fails closed — never retried public.
      const { photoRef } = await createPrivateNotePhoto({
        bucket, db, uid, dogId, buffer, mediaType: finalMediaType, ext,
      })
      return res.status(200).json({ success: true, photoRef })
    }

    // The same-origin reader serves profile photos as function response bytes
    // and refuses anything above MAX_PROFILE_PHOTO_BYTES (kept below Vercel's
    // documented 4.5 MB body limit). Only the final PROCESSED profile output is
    // bounded here, before any Storage write, so an accepted upload can always
    // be displayed. Other upload paths and legacy photos are unaffected.
    if (buffer.length > MAX_PROFILE_PHOTO_BYTES) {
      return res.status(400).json({ error: `Profile photo exceeds the ${Math.floor(MAX_PROFILE_PHOTO_BYTES / (1024 * 1024))}MB limit`, reason: 'FILE_TOO_LARGE' })
    }

    // ── Profile photo: PRIVATE from the first creation request (IGV1-PUBLIC-
    // MEDIA-LOCAL-01). A fresh object per upload; only a path locator and
    // the authoritative generation are recorded on the dog — never a URL.
    // Viewers go through /api/dog-profile-photo (see public-media-delivery.js).
    // Legacy dogs.profilePhoto URLs are left exactly as they are.
    const { path: privatePath, generation } = await createPrivateProfilePhoto({
      bucket, uid, dogId, buffer, mediaType: finalMediaType, ext,
    })

    // Authorization is re-read inside the transaction so a transfer or
    // restriction that landed during the upload still wins; the previous
    // private path is read in the same transaction so concurrent uploads
    // never delete each other's new object.
    const dogRef = db.collection('dogs').doc(dogId)
    let previousPath
    try {
      previousPath = await db.runTransaction(async tx => {
        const fresh = await tx.get(dogRef)
        if (!fresh.exists || !canAddDogRecord(fresh.data(), uid)) throw new ProfileUploadDenied()
        tx.update(dogRef, { profilePhotoPath: privatePath, profilePhotoVersion: generation, updatedAt: new Date() })
        return fresh.data().profilePhotoPath
      })
    } catch (err) {
      await discardObjectQuietly(bucket, privatePath)
      if (err instanceof ProfileUploadDenied) {
        return res.status(403).json({ error: 'Not authorized to upload photos for this dog' })
      }
      throw err
    }

    await deleteSupersededProfilePhoto({ bucket, dogId, previousPath, currentPath: privatePath })

    return res.status(200).json({ success: true, profilePhotoPath: privatePath, profilePhotoVersion: generation })
  } catch (err) {
    // Round 19: never echo String(err) (a GCS SDK error can embed the
    // bucket/file path) to the client, and log only a fixed operation
    // label + allowlisted code — never the raw error. uploadType is one
    // of exactly two server-controlled values (never raw request text).
    logSanitizedError(`upload (${uploadType})`, 'UPLOAD_FAILED')
    return res.status(500).json({ error: 'Upload failed' })
  }
}
