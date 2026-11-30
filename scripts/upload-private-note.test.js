import { beforeEach, expect, test, vi } from 'vitest'
// IGV1-PRIVATE-CONTAINMENT-01 — every provider and the image pipeline are
// mocked and record each call, so ordering/zero-call claims are checked at
// runtime rather than by reading api/upload.js's source text.
const state = vi.hoisted(() => ({ calls: [], saved: [], updates: [], processed: [] }))
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}], initializeApp: vi.fn(), cert: vi.fn() }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => { state.calls.push('auth'); return { verifyIdToken: async token => { state.calls.push('verifyIdToken'); return { uid: token } } } } }))
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => { state.calls.push('firestore'); return { collection: name => ({ doc: id => ({
  get: async () => { state.calls.push(`get ${name}/${id}`); return { exists: true, data: () => ({ currentOwnerId: 'owner', status: 'active' }) } },
  update: async data => { state.calls.push(`update ${name}/${id}`); state.updates.push(data) },
}) }) } } }))
vi.mock('firebase-admin/storage', () => ({ getStorage: () => { state.calls.push('storage'); return { bucket: name => ({ name, file: path => ({
  save: async (buffer, options) => { state.calls.push(`save ${path}`); state.saved.push({ path, buffer, options }) },
  makePublic: async () => { state.calls.push(`makePublic ${path}`) },
}) }) } } }))
vi.mock('../api/_lib/require-config.js', () => ({ requireStorageBucket: () => { state.calls.push('requireStorageBucket'); return 'test-bucket' }, logConfigError: vi.fn() }))
vi.mock('../api/_lib/image-pipeline.js', () => ({
  ImagePipelineError: class ImagePipelineError extends Error {},
  processImageForStorage: async raw => { state.calls.push('processImage'); state.processed.push(raw); return { buffer: Buffer.from('processed-jpeg'), mimeType: 'image/jpeg', extension: 'jpg' } },
}))
import handler from '../api/upload.js'
const body = { base64: Buffer.from('original-image').toString('base64'), mediaType: 'image/jpeg', dogId: 'dog' }
const request = async query => {
  const res = { code: 200, status(c) { this.code = c; return this }, json(b) { this.body = b; return this } }
  await handler({ method: 'POST', query, headers: { authorization: 'Bearer owner' }, body }, res); return res
}
beforeEach(() => { state.calls = []; state.saved = []; state.updates = []; state.processed = [] })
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
test.each([[{}], [{ type: 'profile' }]])('profile photo %j still stores the processed image publicly and updates the dog', async query => {
  const r = await request(query)
  expect(r.code).toBe(200)
  expect(state.calls).toEqual(['requireStorageBucket', 'auth', 'verifyIdToken', 'firestore', 'get dogs/dog', 'storage', 'processImage', 'save dogs/owner/dog/profile.jpg', 'makePublic dogs/owner/dog/profile.jpg', 'update dogs/dog'])
  expect(state.processed).toEqual([Buffer.from('original-image')])
  expect(state.saved).toEqual([{ path: 'dogs/owner/dog/profile.jpg', buffer: Buffer.from('processed-jpeg'), options: { metadata: { contentType: 'image/jpeg' } } }])
  expect(state.updates).toHaveLength(1)
  expect(state.updates[0].profilePhoto).toMatch(/^https:\/\/storage\.googleapis\.com\/test-bucket\/dogs\/owner\/dog\/profile\.jpg\?t=\d+$/)
  expect(state.updates[0].updatedAt).toBeInstanceOf(Date)
  expect(r.body).toEqual({ success: true, fileUrl: state.updates[0].profilePhoto })
})
