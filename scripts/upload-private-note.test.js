import { beforeEach, expect, test, vi } from 'vitest'
// IGV1-PRIVATE-CONTAINMENT-01 — every provider and the image pipeline are
// mocked and record each call, so ordering/zero-call claims are checked at
// runtime rather than by reading api/upload.js's source text.
// IGV1-PUBLIC-MEDIA-LOCAL-01 — the profile branch is private too: no ACL
// grant, no persisted URL, fresh object per upload, previous private photo
// cleaned up, authorization re-checked inside the transaction.
const state = vi.hoisted(() => ({ calls: [], saved: [], updates: [], processed: [], dog: null, txDog: null, existing: {}, output: null }))
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}], initializeApp: vi.fn(), cert: vi.fn() }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => { state.calls.push('auth'); return { verifyIdToken: async token => { state.calls.push('verifyIdToken'); return { uid: token } } } } }))
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => { state.calls.push('firestore'); return { collection: name => ({ doc: id => ({
  _path: `${name}/${id}`,
  get: async () => { state.calls.push(`get ${name}/${id}`); return { exists: true, data: () => state.dog } },
  update: async () => { state.calls.push(`update ${name}/${id}`) },
}) }),
runTransaction: async fn => fn({
  get: async ref => { state.calls.push(`tx.get ${ref._path}`); return { exists: true, data: () => state.txDog || state.dog } },
  update: (ref, data) => { state.calls.push(`tx.update ${ref._path}`); state.updates.push(data) },
}) } } }))
vi.mock('firebase-admin/storage', () => ({ getStorage: () => { state.calls.push('storage'); return { bucket: name => ({ name, file: path => ({
  save: async (buffer, options) => { state.calls.push(`save ${path}`); state.saved.push({ path, buffer, options }) },
  makePublic: async () => { state.calls.push(`makePublic ${path}`) },
  getMetadata: async () => { state.calls.push(`getMetadata ${path}`); return [state.existing[path] || { generation: '1700000000000001' }] },
  delete: async () => { state.calls.push(`delete ${path}`) },
}) }) } } }))
vi.mock('../api/_lib/require-config.js', () => ({ requireStorageBucket: () => { state.calls.push('requireStorageBucket'); return 'test-bucket' }, logConfigError: vi.fn() }))
vi.mock('../api/_lib/image-pipeline.js', () => ({
  ImagePipelineError: class ImagePipelineError extends Error {},
  processImageForStorage: async raw => { state.calls.push('processImage'); state.processed.push(raw); return { buffer: state.output || Buffer.from('processed-jpeg'), mimeType: 'image/jpeg', extension: 'jpg' } },
}))
import handler from '../api/upload.js'
const body = { base64: Buffer.from('original-image').toString('base64'), mediaType: 'image/jpeg', dogId: 'dog' }
const request = async (query, token = 'owner') => {
  const res = { code: 200, status(c) { this.code = c; return this }, json(b) { this.body = b; return this } }
  await handler({ method: 'POST', query, headers: { authorization: `Bearer ${token}` }, body }, res); return res
}
beforeEach(() => {
  state.calls = []; state.saved = []; state.updates = []; state.processed = []; state.existing = {}; state.txDog = null; state.output = null
  state.dog = { tenantId: 'owner', currentOwnerId: 'owner', status: 'active', passportId: 'QR-RUBY' }
})
test('an ordinary old-client Timeline note upload is rejected with zero provider calls', async () => {
  const r = await request({ type: 'note' })
  expect(r.code).toBe(403)
  expect(r.body).toEqual({ error: 'Timeline photos are temporarily unavailable', reason: 'PRIVATE_NOTE_PHOTO_UNAVAILABLE' })
  expect(state.calls).toEqual([])
})
test('unrecognised upload types are rejected with zero provider calls, never defaulted to profile', async () => {
  for (const type of [['note', 'note'], 'Note', 'document', '']) {
    const r = await request({ type }); expect(r.code).toBe(400); expect(r.body.fileUrl).toBeUndefined()
  }
  expect(state.calls).toEqual([])
})
test.each([[{}], [{ type: 'profile' }]])('profile photo %j is stored PRIVATE, records only a path locator and generation', async query => {
  const r = await request(query)
  expect(r.code).toBe(200)
  expect(state.calls.some(c => c.startsWith('makePublic'))).toBe(false)
  expect(state.processed).toEqual([Buffer.from('original-image')])
  expect(state.saved).toHaveLength(1)
  const { path, buffer, options } = state.saved[0]
  expect(path).toMatch(/^dogs\/owner\/dog\/profile\/[0-9a-f-]{36}\.jpg$/)
  expect(buffer).toEqual(Buffer.from('processed-jpeg'))
  expect(options.predefinedAcl).toBe('private')
  expect(options.metadata).toMatchObject({ contentType: 'image/jpeg', metadata: { idogsMedia: 'dog-profile', dogId: 'dog', uploaderUid: 'owner' } })
  expect(state.updates).toHaveLength(1)
  expect(state.updates[0]).toMatchObject({ profilePhotoPath: path, profilePhotoVersion: '1700000000000001' })
  expect(state.updates[0].profilePhoto).toBeUndefined()
  expect(r.body).toEqual({ success: true, profilePhotoPath: path, profilePhotoVersion: '1700000000000001' })
  expect(JSON.stringify([r.body, state.updates])).not.toMatch(/https?:|storage\.googleapis|X-Goog|token=/i)
})
test('the PROCESSED profile output is capped at the same-origin reader limit (3 MiB, below Vercel\'s 4.5 MB): accepted at the cap, rejected above it before any Storage write', async () => {
  const cap = 3 * 1024 * 1024
  state.output = Buffer.alloc(cap)
  const ok = await request({})
  expect(ok.code).toBe(200); expect(state.saved).toHaveLength(1); expect(state.saved[0].buffer.length).toBe(cap)
  state.calls = []; state.saved = []; state.updates = []
  state.output = Buffer.alloc(cap + 1)
  const big = await request({})
  expect(big.code).toBe(400); expect(big.body.reason).toBe('FILE_TOO_LARGE')
  expect(state.saved).toEqual([]); expect(state.updates).toEqual([])
  expect(state.calls.some(c => /^(save|delete|makePublic|getMetadata|tx\.)/.test(c))).toBe(false)
})
test('each profile upload uses a fresh path (no fixed-path overwrite of a legacy public object)', async () => {
  await request({}); await request({})
  expect(state.saved[0].path).not.toBe(state.saved[1].path)
  expect(state.saved.some(s => /\/profile\.(jpg|png|webp)$/.test(s.path))).toBe(false)
})
test('replacing a photo deletes only the previous PRIVATE photo of this dog after it validates, never a legacy object', async () => {
  const prev = 'dogs/owner/dog/profile/11111111-aaaa-bbbb-cccc-222222222222.jpg'
  state.dog.profilePhotoPath = prev
  state.existing[prev] = { generation: '5', contentType: 'image/jpeg', metadata: { idogsMedia: 'dog-profile', dogId: 'dog', uploaderUid: 'owner' } }
  state.dog.profilePhoto = 'https://storage.googleapis.com/test-bucket/dogs/owner/dog/profile.jpg?t=1'
  expect((await request({})).code).toBe(200)
  expect(state.calls).toContain(`delete ${prev}`)
  expect(state.calls.some(c => c === 'delete dogs/owner/dog/profile.jpg')).toBe(false)
  expect(state.updates[0].profilePhoto).toBeUndefined() // legacy field left unchanged
})
test('a user-written locator that is not this dog\'s validated private photo is never deleted', async () => {
  for (const evil of ['dogs/owner/other-dog/profile/11111111-aaaa-bbbb-cccc-222222222222.jpg', 'dogs/owner/dog/notes/11111111-aaaa-bbbb-cccc-222222222222.jpg', '../x', 'dogs/owner/dog/profile/11111111-aaaa-bbbb-cccc-222222222222.jpg']) {
    state.calls = []; state.dog.profilePhotoPath = evil
    expect((await request({})).code).toBe(200)
    expect(state.calls.some(c => c.startsWith('delete '))).toBe(false)
  }
})
test('a former owner or restricted dog is denied before any write', async () => {
  expect((await request({}, 'someone-else')).code).toBe(403)
  expect(state.saved).toEqual([])
  state.dog.status = 'restricted'
  expect((await request({})).code).toBe(403)
  expect(state.saved).toEqual([])
})
test('a transfer that lands during the upload wins: 403, no dog write, and the new private object is discarded', async () => {
  state.txDog = { tenantId: 'owner', currentOwnerId: 'buyer', status: 'active' }
  const r = await request({})
  expect(r.code).toBe(403)
  expect(state.updates).toEqual([])
  expect(state.calls).toContain(`delete ${state.saved[0].path}`)
})
