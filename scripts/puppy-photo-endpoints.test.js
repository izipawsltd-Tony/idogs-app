import { vi, it, expect, beforeEach, afterEach } from 'vitest'
import upload from '../api/upload.js'
import view from '../api/get-note-photo-url.js'

const state = vi.hoisted(() => ({
  rows: {}, save: vi.fn(), sign: vi.fn(async () => ['https://demo.invalid/photo'])
}))
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async uid => ({ uid }) }) }))
vi.mock('../api/_lib/require-config.js', () => ({ requireStorageBucket: () => 'demo.invalid' }))
vi.mock('firebase-admin/storage', () => ({ getStorage: () => ({ bucket: () => ({
  file: () => ({ save: state.save, exists: async () => [true], getSignedUrl: state.sign })
}) }) }))
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => ({
  collection(name) {
    const rows = state.rows[name] ??= {}
    return {
      doc: id => ({
        get: async () => ({ exists: !!rows[id], data: () => rows[id] }),
        set: async value => { rows[id] = value }
      }),
      where: (field, op, ref) => ({ limit: n => ({
        get: async () => ({ docs: Object.keys(rows).filter(id => rows[id][field] === ref).slice(0,n).map(id => ({ id })) })
      }) })
    }
  }
}) }))
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const data = { dogId: 'puppy', privateNoteBase64: pixel }
afterEach(() => vi.unstubAllGlobals())
it('recovers only a canonical, still public legacy image without signing it', async () => {
  const bytes = Buffer.from(pixel, 'base64')
  const get = vi.fn().mockResolvedValueOnce(new Response(bytes, { headers: {
    'Content-Type': 'image/png', 'Content-Length': String(bytes.length)
  } })).mockResolvedValueOnce(new Response(null,{status:403}))
  vi.stubGlobal('fetch',get)
  const photoUrl = 'https://storage.googleapis.com/demo.invalid/dogs/owner/puppy/notes/1700000000000-abc123.png'
  const note = { dogId:'puppy', createdBy:'owner', photoUrl }
  state.rows.activityNotes = { one:note }
  const read = uid => post(view,{noteId:'one'},uid)
  expect((await read('former')).code).toBe(404)
  for (const url of [photoUrl+'?x',photoUrl.replace('/owner/','/other/'),photoUrl.replace('/puppy/','/dog/'),photoUrl.replace('demo.invalid','other.invalid'),photoUrl.replace('notes/','notes/../')]) {
    note.photoUrl = url
    expect((await read('owner')).code).toBe(404)
  }
  expect(get).not.toHaveBeenCalled()
  note.photoUrl = photoUrl
  expect(await read('owner')).toEqual({code:200,cache:'private, no-store',payload:{url:'data:image/png;base64,'+pixel}})
  expect(get).toHaveBeenCalledWith(photoUrl,expect.objectContaining({credentials:'omit',redirect:'error'}))
  expect((await read('owner')).code).toBe(404)
  expect(state.sign).not.toHaveBeenCalled()
})
function post(handler, body, uid = 'owner', query = { type: 'note' }) {
  const headers = uid ? { authorization: 'Bearer ' + uid } : {}
  const res = {
    setHeader(k,v) { this[k] = v },
    status(code) { this.code = code; return this },
    json(payload) { return { code: this.code, payload, cache: this['Cache-Control'] } }
  }
  return handler({ method: 'POST', body, headers, query }, res)
}
beforeEach(() => {
  vi.clearAllMocks()
  state.rows = { dogs: { puppy: { tenantId: 'former', currentOwnerId: 'owner' } } }
})
it('binds a private upload, signs only for the owner and denies a duplicated attachment', async () => {
  const result = await post(upload, data)
  expect(result).toEqual({ code: 200, cache: 'private, no-store', payload: { success: true, photoRef: expect.any(String) } })
  expect(state.save).toHaveBeenCalledWith(expect.any(Buffer), expect.objectContaining({ predefinedAcl: 'private' }))
  const note = { dogId: 'puppy', photoRef: result.payload.photoRef, createdBy: 'owner' }
  state.rows.activityNotes = { one: note }
  expect((await post(view, { noteId: 'one' }, 'former')).code).toBe(404)
  expect(await post(view, { noteId: 'one' })).toEqual({ code: 200, cache: 'private, no-store',
    payload: { url: 'https://demo.invalid/photo', expiresInSeconds: 300 } })
  state.rows.activityNotes.two = note
  expect((await post(view, { noteId: 'one' })).code).toBe(404)
  expect(state.sign).toHaveBeenCalledTimes(1)
})
it('rejects old clients, wrong destinations and invalid IDs before storage', async () => {
  expect((await post(upload, { dogId: 'puppy', base64: pixel })).code).toBe(426)
  expect((await post(upload, data, 'owner', {})).code).toBe(400)
  expect((await post(upload, { ...data, privateProfileBase64: pixel })).code).toBe(400)
  expect((await post(upload, { ...data, base64: pixel })).code).toBe(400)
  expect((await post(upload, { ...data, dogId: 'a/b/c' })).code).toBe(400)
  expect(state.save).not.toHaveBeenCalled()
})
it('denies signed-out and former owners before storage', async () => {
  expect((await post(upload, data, '')).code).toBe(401)
  expect((await post(upload, data, 'former')).code).toBe(403)
  expect(state.save).not.toHaveBeenCalled()
})
it('rejects unknown routes and fails closed on private ACL failure', async () => {
  expect((await post(upload, {dogId:'puppy',base64:pixel}, 'owner', {type:'typo'})).code).toBe(400)
  expect(state.save).not.toHaveBeenCalled()
  state.save.mockRejectedValueOnce(Object.assign(new Error('ACL unavailable'), {code:400}))
  expect((await post(upload, data)).code).toBe(500)
  expect(state.save).toHaveBeenCalledTimes(1)
  expect(state.sign).not.toHaveBeenCalled()
})
