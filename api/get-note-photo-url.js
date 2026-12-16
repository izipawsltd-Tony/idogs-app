// api/get-note-photo-url.js — authenticated, short-lived signed read link for
// ONE Timeline note photo. Body: { noteId, snapshotId? }. Never accepts a
// storage path; see api/_lib/timeline-note-photo.js for the authorization.
import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { requireStorageBucket, logConfigError } from './_lib/require-config.js'
import { logSanitizedError } from './_lib/http-helpers.js'
import {
  NOTE_PHOTO_CACHE_CONTROL, UPLOADS_COLLECTION, resolveNotePhotoAccess, signNotePhoto,
} from './_lib/timeline-note-photo.js'

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  })
}

const SNAPSHOT_COLLECTION = 'ownershipHistorySnapshots'

function firestoreDeps(db, bucketName) {
  const data = async ref => { const s = await ref.get(); return s.exists ? s.data() : null }
  return {
    bucketName,
    getDog: id => data(db.collection('dogs').doc(id)),
    getNote: id => data(db.collection('activityNotes').doc(id)),
    getUpload: id => data(db.collection(UPLOADS_COLLECTION).doc(id)),
    getSnapshot: id => data(db.collection(SNAPSHOT_COLLECTION).doc(id)),
    findLiveNoteIdsByPhotoRef: async ref =>
      (await db.collection('activityNotes').where('photoRef', '==', ref).limit(3).get()).docs.map(d => d.id),
    // Same selection as get-dog-history's detail view: the requester's own
    // snapshots for the dog, newest transferredAt first.
    latestSnapshotIdFor: async (uid, dogId) => {
      const snaps = await db.collection(SNAPSHOT_COLLECTION).where('fromOwnerId', '==', uid).get()
      const docs = snaps.docs.filter(d => d.data().dogId === dogId).sort((a, b) =>
        String(b.data().transferredAt || '').localeCompare(String(a.data().transferredAt || '')))
      return docs.length ? docs[0].id : null
    },
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', NOTE_PHOTO_CACHE_CONTROL)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const bucketName = requireStorageBucket()
  if (!bucketName) {
    logConfigError('get-note-photo-url', 'STORAGE_BUCKET_NOT_CONFIGURED')
    return res.status(500).json({ error: 'Photo unavailable' })
  }
  const token = (req.headers.authorization || '').match(/^Bearer (.+)$/)?.[1]
  if (!token) return res.status(401).json({ error: 'Sign in required' })
  let uid
  try { uid = (await getAuth().verifyIdToken(token)).uid } catch { return res.status(401).json({ error: 'Sign in required' }) }

  const { noteId, snapshotId } = req.body && typeof req.body === 'object' ? req.body : {}
  try {
    const access = await resolveNotePhotoAccess(firestoreDeps(getFirestore(), bucketName), { uid, noteId, snapshotId: snapshotId ?? undefined })
    if (!access.ok) return res.status(access.status).json({ error: access.error })
    if (access.legacy) {
      // Anonymous read only, no bearer token, redirects, ACL changes or signing.
      const image = await fetch(access.legacy, { redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8000) })
      const size = Number(image.headers.get('content-length'))
      const mime = image.headers.get('content-type')
      if (image.status !== 200 || !['image/jpeg','image/png','image/webp'].includes(mime) ||
          image.headers.has('content-encoding') || !Number.isSafeInteger(size) || size <= 0 || size > 3 * 1024 * 1024) {
        await image.body?.cancel()
        return res.status(404).json({ error: 'Photo unavailable' })
      }
      const bytes = Buffer.from(await image.arrayBuffer())
      if (bytes.length !== size) return res.status(404).json({ error: 'Photo unavailable' })
      return res.status(200).json({ url: `data:${mime};base64,${bytes.toString('base64')}` })
    }
    const bucket = getStorage().bucket(bucketName)
    const [exists] = await bucket.file(access.path).exists()
    if (!exists) return res.status(404).json({ error: 'Photo unavailable' })
    return res.status(200).json(await signNotePhoto(bucket, access.path))
  } catch {
    logSanitizedError('get-note-photo-url', 'SIGNED_URL_FAILED')
    return res.status(500).json({ error: 'Photo unavailable' })
  }
}
