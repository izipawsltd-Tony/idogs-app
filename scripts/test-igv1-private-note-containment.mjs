// scripts/test-igv1-private-note-containment.mjs — IGV1-PRIVATE-CONTAINMENT-01.
//
// Timeline/Activity Note photos are private, but api/upload.js?type=note
// stored them with makePublic(). The note type is now rejected before
// config, auth, Firestore or Storage — including from already-open old
// clients that still send ?type=note — while the intentionally public
// profile-photo callers (no type, or exactly 'profile') are unchanged.
//
// Fully offline and synthetic: FIREBASE_STORAGE_BUCKET is deliberately
// unset, so any request that got past the type gate stops at the
// bucket-config check (500) without touching Auth/Firestore/Storage or the
// network — a regression shows up as a 500 instead of the expected 403/400.
//
// Usage: node scripts/test-igv1-private-note-containment.mjs

import { readFileSync } from 'node:fs'
import { generateKeyPairSync } from 'node:crypto'
import { makeChecker } from './_lib/test-check.mjs'

const { check, checkAsync, summary } = makeChecker()

// Disposable per-run key — never a real credential, never logged.
process.env.FIREBASE_PROJECT_ID = 'demo-idogs-qa'
process.env.FIREBASE_CLIENT_EMAIL = 'test@demo-idogs-qa.iam.gserviceaccount.com'
process.env.FIREBASE_PRIVATE_KEY = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
}).privateKey
delete process.env.FIREBASE_STORAGE_BUCKET

const { default: handler } = await import('../api/upload.js')

function makeRes() {
  const res = { _status: 200, _json: null }
  res.status = c => { res._status = c; return res }
  res.json = p => { res._json = p; return res }
  return res
}
async function call(query) {
  const res = makeRes()
  const body = { base64: Buffer.from('synthetic').toString('base64'), mediaType: 'image/jpeg', dogId: 'synthetic-dog' }
  await handler({ method: 'POST', query, headers: { authorization: 'Bearer synthetic-token' }, body }, res)
  return res
}

await checkAsync('?type=note (old-client Timeline photo upload) is rejected 403 before config/auth/Storage', async () => {
  const res = await call({ type: 'note' })
  return res._status === 403 && res._json?.reason === 'PRIVATE_NOTE_PHOTO_UNAVAILABLE' && !('fileUrl' in (res._json || {}))
})
for (const type of [['note'], ['note', 'note'], 'Note', 'note ', '', 'document']) {
  await checkAsync(`unrecognised type ${JSON.stringify(type)} is rejected 400, never defaulted to the profile-photo overwrite`, async () => {
    const res = await call({ type })
    return res._status === 400 && !('fileUrl' in (res._json || {}))
  })
}
for (const query of [{}, { type: 'profile' }]) {
  await checkAsync(`profile-photo caller ${JSON.stringify(query)} still passes the type gate (reaches the bucket-config check)`, async () => {
    const res = await call(query)
    return res._status === 500 && res._json?.error === 'FIREBASE_STORAGE_BUCKET not configured'
  })
}

const src = readFileSync(new URL('../api/upload.js', import.meta.url), 'utf8')
check('api/upload.js no longer has a notes/ Storage path', !/\/notes\//.test(src))
check('api/upload.js calls makePublic() exactly once (the intentional profile photo)', (src.match(/makePublic\(\)/g) || []).length === 1)
check('the note rejection precedes the bucket-config check and token verification',
  src.indexOf("'PRIVATE_NOTE_PHOTO_UNAVAILABLE'") > 0
  && src.indexOf("'PRIVATE_NOTE_PHOTO_UNAVAILABLE'") < src.indexOf('requireStorageBucket()')
  && src.indexOf("'PRIVATE_NOTE_PHOTO_UNAVAILABLE'") < src.indexOf('verifyIdToken'))

for (const path of ['../src/pages/DogDetailPage.tsx', '../src/pages/LittersPage.tsx']) {
  check(`${path} no longer uploads Timeline photos via ?type=note`, !readFileSync(new URL(path, import.meta.url), 'utf8').includes('/api/upload?type=note'))
}

await summary()
