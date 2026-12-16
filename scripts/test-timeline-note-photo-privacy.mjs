// scripts/test-timeline-note-photo-privacy.mjs — IGV1-P0-TIMELINE-PRIVACY-01 (#103)
// Standalone, Node built-ins only, synthetic identities, no Firebase/network.
//   node scripts/test-timeline-note-photo-privacy.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  createPrivateNotePhoto, resolveNotePhotoAccess, signNotePhoto,
  NOTE_PHOTO_SIGNED_URL_TTL_MS, UPLOADS_COLLECTION,
} from '../api/_lib/timeline-note-photo.js'

let failed = 0
async function test(name, fn) {
  try { await fn(); console.log(`ok   - ${name}`) } catch (e) { failed++; console.log(`FAIL - ${name}\n       ${e.message}`) }
}

// ── synthetic fixtures ──
const FORMER = 'user-former', CURRENT = 'user-current', STRANGER = 'user-stranger'
const DOG = 'dog-1', OTHER_DOG = 'dog-2'
const T0 = '2026-01-01T00:00:00.000Z', TRANSFER = '2026-02-01T00:00:00.000Z', T2 = '2026-03-01T00:00:00.000Z'
const up = (ref, uid, dogId, createdAt) => ({ dogId, uploaderUid: uid, path: `dogs/${uid}/${dogId}/notes/${ref}.jpg`, createdAt })

function world() {
  const w = {
    dogs: { [DOG]: { tenantId: FORMER, currentOwnerId: CURRENT, status: 'active' },
            [OTHER_DOG]: { tenantId: STRANGER, currentOwnerId: STRANGER } },
    notes: {
      'n-former': { dogId: DOG, createdBy: FORMER, photoRef: 'r-former' },
      'n-other-author': { dogId: DOG, createdBy: 'user-third', photoRef: 'r-third' },
      'n-post': { dogId: DOG, createdBy: CURRENT, photoRef: 'r-post' },
      'n-legacy': { dogId: DOG, createdBy: FORMER, photoUrl: 'https://storage.googleapis.com/b/dogs/x/y/notes/1.jpg' },
      'n-steal': { dogId: DOG, createdBy: FORMER, photoRef: 'r-stranger' },       // points at someone else's upload
      'n-dup-a': { dogId: DOG, createdBy: FORMER, photoRef: 'r-dup' },
      'n-dup-b': { dogId: OTHER_DOG, createdBy: FORMER, photoRef: 'r-dup' },
    },
    uploads: {
      'r-former': up('r-former', FORMER, DOG, T0),
      'r-third': up('r-third', 'user-third', DOG, T0),
      'r-post': up('r-post', CURRENT, DOG, T2),
      'r-stranger': up('r-stranger', STRANGER, OTHER_DOG, T0),
      'r-dup': up('r-dup', FORMER, DOG, T0),
    },
    snapshots: {
      s1: { fromOwnerId: FORMER, dogId: DOG, transferredAt: TRANSFER, activityNotes: [
        { id: 'n-former', dogId: DOG, createdBy: FORMER, photoRef: 'r-former' },
        { id: 'n-other-author', dogId: DOG, createdBy: 'user-third', photoRef: 'r-third' },
        { id: 'n-legacy', dogId: DOG, createdBy: FORMER, photoUrl: 'https://x.example/legacy.jpg' },
        // frozen note whose upload postdates the boundary (must still be denied)
        { id: 'n-late', dogId: DOG, createdBy: FORMER, photoRef: 'r-late' },
      ] },
      'old-s0': { fromOwnerId: FORMER, dogId: DOG, transferredAt: T0, activityNotes: [{ id: 'n-former', dogId: DOG, createdBy: FORMER, photoRef: 'r-former' }] },
      sOther: { fromOwnerId: STRANGER, dogId: DOG, transferredAt: TRANSFER, activityNotes: [] },
    },
  }
  w.uploads['r-late'] = up('r-late', FORMER, DOG, T2)
  w.deps = {
    getDog: async id => w.dogs[id] ?? null,
    getNote: async id => w.notes[id] ?? null,
    getUpload: async id => w.uploads[id] ?? null,
    getSnapshot: async id => w.snapshots[id] ?? null,
    findLiveNoteIdsByPhotoRef: async ref => Object.entries(w.notes).filter(([, n]) => n.photoRef === ref).map(([id]) => id),
    latestSnapshotIdFor: async (uid, dogId) => Object.entries(w.snapshots)
      .filter(([, s]) => s.fromOwnerId === uid && s.dogId === dogId)
      .sort((a, b) => b[1].transferredAt.localeCompare(a[1].transferredAt))[0]?.[0] ?? null,
  }
  return w
}
const access = (w, args) => resolveNotePhotoAccess(w.deps, args)

// ── authorization ──
await test('current owner can sign eligible active notes (own + another author + post-transfer)', async () => {
  const w = world()
  for (const noteId of ['n-former', 'n-other-author', 'n-post']) assert.equal((await access(w, { uid: CURRENT, noteId })).ok, true, noteId)
})
await test('former owner gets NO live note access, even for their own note', async () => {
  const r = await access(world(), { uid: FORMER, noteId: 'n-former' })
  assert.equal(r.ok, false)
})
await test('stranger / other-dog owner denied live access', async () => {
  const w = world()
  assert.equal((await access(w, { uid: STRANGER, noteId: 'n-former' })).ok, false)
})
await test('former owner: own eligible frozen image is allowed via latest own snapshot', async () => {
  const r = await access(world(), { uid: FORMER, noteId: 'n-former', snapshotId: 's1' })
  assert.equal(r.ok, true); assert.equal(r.path, `dogs/${FORMER}/${DOG}/notes/r-former.jpg`)
})
await test("former owner: another author's frozen image is denied", async () => {
  assert.equal((await access(world(), { uid: FORMER, noteId: 'n-other-author', snapshotId: 's1' })).ok, false)
})
await test('former owner: post-transfer image (live note, not in snapshot) is denied', async () => {
  const w = world()
  assert.equal((await access(w, { uid: FORMER, noteId: 'n-post', snapshotId: 's1' })).ok, false)
  assert.equal((await access(w, { uid: FORMER, noteId: 'n-late', snapshotId: 's1' })).ok, false) // upload after boundary
})
await test('former owner: stale (non-latest) snapshot and another owner\'s snapshot are denied', async () => {
  const w = world()
  assert.equal((await access(w, { uid: FORMER, noteId: 'n-former', snapshotId: 'old-s0' })).ok, false)
  assert.equal((await access(w, { uid: FORMER, noteId: 'n-former', snapshotId: 'sOther' })).ok, false)
  assert.equal((await access(w, { uid: STRANGER, noteId: 'n-former', snapshotId: 's1' })).ok, false)
})
await test('legacy URL-only notes are unavailable (never signed), live and frozen', async () => {
  const w = world()
  assert.equal((await access(w, { uid: CURRENT, noteId: 'n-legacy' })).ok, false)
  assert.equal((await access(w, { uid: FORMER, noteId: 'n-legacy', snapshotId: 's1' })).ok, false)
})
await test('upload-to-note binding: note pointing at another user/dog upload is denied', async () => {
  assert.equal((await access(world(), { uid: CURRENT, noteId: 'n-steal' })).ok, false)
})
await test('upload referenced by more than one note is denied', async () => {
  const w = world()
  assert.equal((await access(w, { uid: CURRENT, noteId: 'n-dup-a' })).ok, false)
})
await test('malformed ids and client-supplied paths are rejected (400); no path input exists', async () => {
  const w = world()
  for (const noteId of ['../x', 'a/b', '', undefined, 5]) assert.equal((await access(w, { uid: CURRENT, noteId })).status, 400)
  assert.equal((await access(w, { uid: CURRENT, noteId: 'n-former', snapshotId: '../s' })).status, 400)
  const r = await access(w, { uid: CURRENT, noteId: 'n-former', path: 'dogs/x/y/notes/z.jpg' })
  assert.equal(r.path, `dogs/${FORMER}/${DOG}/notes/r-former.jpg`) // server-derived, extra field ignored
})
await test('restricted dog: current owner may still READ (read-only), unlike new uploads', async () => {
  const w = world(); w.dogs[DOG].status = 'restricted'
  assert.equal((await access(w, { uid: CURRENT, noteId: 'n-former' })).ok, true)
})

// ── signing ──
await test('signed link is read-only and ≤ 5 minutes', async () => {
  let opts
  const bucket = { file: () => ({ getSignedUrl: async o => { opts = o; return ['https://signed.example/x'] } }) }
  const now = 1_000_000
  const r = await signNotePhoto(bucket, 'p', now)
  assert.equal(opts.action, 'read'); assert.ok(opts.expires - now <= 5 * 60 * 1000)
  assert.ok(NOTE_PHOTO_SIGNED_URL_TTL_MS <= 5 * 60 * 1000); assert.equal(r.expiresInSeconds, 300)
})

// ── private creation ──
function fakeBucket({ saveError } = {}) {
  const calls = []
  return { calls, file: path => ({
    save: async (buf, opts) => { calls.push(['save', path, opts]); if (saveError) throw saveError },
    makePublic: async () => { calls.push(['makePublic', path]) },
    setMetadata: async () => { calls.push(['setMetadata', path]) },
    delete: async o => { calls.push(['delete', path, o]) },
  }) }
}
const fakeDb = (fail) => { const sets = []; return { sets, collection: n => ({ doc: id => ({ set: async d => { if (fail) throw new Error('db'); sets.push([n, id, d]) } }) }) } }

await test('upload: private ACL on the first (only) creation request, no-store metadata, no public grant', async () => {
  const bucket = fakeBucket(), db = fakeDb()
  const { photoRef } = await createPrivateNotePhoto({ bucket, db, uid: FORMER, dogId: DOG, buffer: Buffer.from('x'), mediaType: 'image/jpeg', ext: 'jpg' })
  assert.deepEqual(bucket.calls.map(c => c[0]), ['save'])
  const [, path, opts] = bucket.calls[0]
  assert.equal(opts.predefinedAcl, 'private'); assert.equal(opts.metadata.cacheControl, 'private, no-store')
  assert.ok(!('publicRead' in opts) && !JSON.stringify(opts).includes('firebaseStorageDownloadTokens'))
  assert.equal(path, `dogs/${FORMER}/${DOG}/notes/${photoRef}.jpg`)
  assert.deepEqual(db.sets[0].slice(0, 2), [UPLOADS_COLLECTION, photoRef])
  assert.equal(db.sets[0][2].uploaderUid, FORMER); assert.equal(db.sets[0][2].dogId, DOG)
})
await test('upload: ACL/storage failure fails closed — one attempt, no retry, no public grant, no binding record', async () => {
  const bucket = fakeBucket({ saveError: new Error('acl rejected') }), db = fakeDb()
  await assert.rejects(createPrivateNotePhoto({ bucket, db, uid: FORMER, dogId: DOG, buffer: Buffer.from('x'), mediaType: 'image/jpeg', ext: 'jpg' }))
  assert.equal(bucket.calls.length, 1); assert.equal(db.sets.length, 0)
})
await test('upload: binding-record failure removes the private object and rejects', async () => {
  const bucket = fakeBucket(), db = fakeDb(true)
  await assert.rejects(createPrivateNotePhoto({ bucket, db, uid: FORMER, dogId: DOG, buffer: Buffer.from('x'), mediaType: 'image/jpeg', ext: 'jpg' }))
  assert.deepEqual(bucket.calls.map(c => c[0]), ['save', 'delete'])
})

// ── static source guards (no leaks / public routes / caching) ──
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
await test('note upload branch: no makePublic/public URL/fileUrl; sets no-store', () => {
  const src = strip(read('api/upload.js'))
  const profileAt = src.indexOf('await createPrivateProfilePhoto(')
  const noteAt = src.indexOf("if (uploadType === 'note') {")
  assert.ok(noteAt > 0 && profileAt > noteAt)
  const note = src.slice(noteAt, profileAt)
  assert.ok(note.includes('createPrivateNotePhoto'))
  for (const bad of ['makePublic', 'storage.googleapis.com', 'fileUrl', 'download']) assert.ok(!note.includes(bad), bad)
  assert.ok(src.includes('NOTE_PHOTO_CACHE_CONTROL'))
  // Private profile writes remain independent of the Timeline.
  assert.ok(!src.includes('.makePublic(') && src.slice(profileAt).includes('profilePhotoVersion'))
})
await test('helper + signing route: no public grant, no logging of urls/paths, no-store header, POST+auth only', () => {
  const helper = strip(read('api/_lib/timeline-note-photo.js')), route = strip(read('api/get-note-photo-url.js'))
  assert.ok(!helper.includes('makePublic') && !helper.includes('publicRead') && !helper.includes('console.'))
  assert.ok(!route.includes('console.') && !/req\.(body|query)\??\.(path|filePath)/.test(route))
  assert.ok(route.includes("Cache-Control', NOTE_PHOTO_CACHE_CONTROL") && route.includes("req.method !== 'POST'") && route.includes('verifyIdToken'))
  assert.equal(NOTE_PHOTO_SIGNED_URL_TTL_MS, 300000)
})
await test('client never renders a legacy photoUrl or stores a URL for new notes', () => {
  const page = strip(read('src/pages/DogDetailPage.tsx'))
  assert.ok(!/src=\{e\.photoUrl\}/.test(page))
  assert.ok(!/addActivityNote\([^)]*photoUrl/.test(page + strip(read('src/pages/LittersPage.tsx'))))
  assert.ok(!strip(read('src/lib/db.ts')).includes('{ photoUrl }'))
})

if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
console.log('\nall passed')
