import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { createHash } from 'node:crypto'

// Everything the handler touches outside this repo is faked: Firestore reads
// come from `state`, Storage calls are counted in `calls`.
const h = vi.hoisted(() => {
  const state = {}
  const calls = { bucket: 0, file: 0, metadata: 0, streams: 0, streamArgs: [], fileOpts: [] }
  const db = {
    collection: name => ({
      where: (_field, _op, value) => ({
        limit: () => ({
          get: async () => {
            const hit = name === 'litterShowcases' && state.showcase && state.showcase.shareTokenHash === value
            return hit ? { empty: false, docs: [{ id: 'litter1', data: () => state.showcase }] } : { empty: true, docs: [] }
          },
        }),
      }),
      doc: id => ({
        get: async () => {
          const doc = name === 'users' ? state.user : name === 'litters' ? state.litter : name === 'dogs' ? state.dogs?.[id] : null
          return { exists: Boolean(doc), data: () => doc }
        },
      }),
    }),
  }
  const storage = {
    bucket: () => {
      calls.bucket++
      return {
        file: (path, opts) => {
          calls.file++; calls.fileOpts.push(opts)
          return {
            getMetadata: async () => {
              calls.metadata++
              if (state.metadataError) throw state.metadataError
              return [{ size: String(state.bytes.length), generation: state.generation ?? '1700000000000001' }]
            },
            createReadStream: ({ start, end }) => {
              calls.streams++; calls.streamArgs.push([start, end])
              if (state.makeStream) return state.makeStream(start, end)
              return Readable.from((function* () { for (let i = start; i <= end; i += 65536) yield state.bytes.subarray(i, Math.min(end + 1, i + 65536)) })())
            },
          }
        },
      }
    },
  }
  return { state, calls, db, storage }
})
vi.mock('firebase-admin/app', () => ({ initializeApp: () => {}, getApps: () => [{}], cert: () => ({}) }))
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => h.db }))
vi.mock('firebase-admin/storage', () => ({ getStorage: () => h.storage }))
vi.mock('../api/_lib/durable-rate-limit.js', () => ({ checkDurableRateLimit: async () => ({ allowed: true }) }))

const TOKEN = 'public-share-token'
const UUID = '0b8f3c2e-5d1a-4c7e-9a41-2f6d8e7b1c33'
const PHOTO_PATH = `dogs/tenant1/dog1/photos/${UUID}.jpg`
const VIDEO_PATH = `dogs/tenant1/dog1/videos/${UUID}.mp4`
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

let handler, deliveryLib, accessLib, shareLib, server, base

function freshState() {
  const bytes = Buffer.alloc(3 * 1024 * 1024 + 17)
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 255
  Object.keys(h.state).forEach(k => delete h.state[k])
  Object.assign(h.state, {
    bytes,
    showcase: {
      tenantId: 'tenant1', shareTokenHash: shareLib.hashShareToken(TOKEN), shareEnabled: true, enabled: true,
      puppies: { dog1: { visible: true, publishedPhotoIds: ['m1'], publishedVideoIds: ['v1'] } },
    },
    user: { role: 'breeder', plan: 'plus' },
    litter: { tenantId: 'tenant1', puppyIds: ['dog1'] },
    dogs: {
      dog1: {
        tenantId: 'tenant1', litterId: 'litter1',
        photos: [{ id: 'm1', path: PHOTO_PATH }], videos: [{ id: 'v1', path: VIDEO_PATH }],
      },
    },
  })
  h.calls.bucket = h.calls.file = h.calls.metadata = h.calls.streams = 0
  h.calls.streamArgs = []; h.calls.fileOpts = []
}
const storageCalls = () => h.calls.bucket + h.calls.file + h.calls.metadata + h.calls.streams
const url = (extra = {}) => {
  const q = new URLSearchParams({ token: TOKEN, puppyRef: accessLib.opaquePuppyRef('litter1', 'dog1'), mediaId: 'm1', kind: 'photo', ...extra })
  return `${base}/api/showcase-media?${q}`
}
const getMediaBytes = async response => Buffer.from(await response.arrayBuffer())

beforeAll(async () => {
  process.env.FIREBASE_PROJECT_ID = 'idogs-app-staging'
  process.env.FIREBASE_STORAGE_BUCKET = 'idogs-app-staging.firebasestorage.app'
  handler = (await import('../api/showcase-media.js')).default
  deliveryLib = await import('../api/_lib/showcase-media-delivery.js')
  accessLib = await import('../api/_lib/showcase-media-access.js')
  shareLib = await import('../api/_lib/showcase-share.js')
  server = createServer((req, res) => {
    res.status = code => { res.statusCode = code; return res }
    res.json = payload => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(payload)); return res }
    req.query = Object.fromEntries(new URL(req.url, 'http://x').searchParams)
    handler(req, res)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})
afterAll(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) })
beforeEach(() => freshState())
afterEach(() => vi.restoreAllMocks())

describe('parseShowcaseMediaPath', () => {
  const ok = { tenantId: 'tenant1', dogId: 'dog1', kind: 'photo' }
  it('accepts only this puppy\'s own generated media location', () => {
    expect(deliveryLib.parseShowcaseMediaPath(PHOTO_PATH, ok)).toEqual({ contentType: 'image/jpeg' })
    expect(deliveryLib.parseShowcaseMediaPath(VIDEO_PATH, { ...ok, kind: 'video' })).toEqual({ contentType: 'video/mp4' })
    for (const bad of [
      `dogs/tenant2/dog1/photos/${UUID}.jpg`, `dogs/tenant1/dog2/photos/${UUID}.jpg`, `dogs/tenant1/dog1/videos/${UUID}.jpg`,
      `dogs/tenant1/dog1/photos/${UUID}.gif`, `dogs/tenant1/dog1/photos/${UUID}.mp4`, `dogs/tenant1/dog1/photos/not-a-uuid.jpg`,
      `dogs/tenant1/dog1/profile/${UUID}.jpg`, `dogs/tenant1/dog1/photos/../${UUID}.jpg`, `documents/tenant1/dog1/photos/${UUID}.jpg`,
      `dogs/tenant1/dog1/photos/${UUID}.jpg/extra`, '', null, 42,
    ]) expect(deliveryLib.parseShowcaseMediaPath(bad, ok)).toBe(null)
  })
})

describe('live published media', () => {
  it('streams the exact bytes same-origin with no redirect, no signed URL and no-store', async () => {
    const response = await fetch(url(), { redirect: 'manual' })
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBe(null)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-length')).toBe(String(h.state.bytes.length))
    expect(sha256(await getMediaBytes(response))).toBe(sha256(h.state.bytes))
    expect(h.calls.fileOpts.at(-1)).toEqual({ generation: '1700000000000001' })
  })
  it('serves video with the video content type', async () => {
    const response = await fetch(url({ mediaId: 'v1', kind: 'video' }))
    expect(response.status).toBe(200); expect(response.headers.get('content-type')).toBe('video/mp4')
    expect((await getMediaBytes(response)).length).toBe(h.state.bytes.length)
  })
  it('answers HEAD from metadata only: no body and no read stream', async () => {
    const response = await fetch(url(), { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe(String(h.state.bytes.length))
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect((await response.arrayBuffer()).byteLength).toBe(0)
    expect(h.calls.metadata).toBe(1); expect(h.calls.streams).toBe(0)
  })
  it('answers Range with a valid 206 slice and only opens that slice', async () => {
    const total = h.state.bytes.length
    for (const [range, start, end] of [['bytes=0-1', 0, 1], [`bytes=${total - 100}-`, total - 100, total - 1], ['bytes=-123', total - 123, total - 1]]) {
      const response = await fetch(url({ mediaId: 'v1', kind: 'video' }), { headers: { Range: range } })
      expect(response.status).toBe(206)
      expect(response.headers.get('content-range')).toBe(`bytes ${start}-${end}/${total}`)
      expect(response.headers.get('content-length')).toBe(String(end - start + 1))
      expect(sha256(await getMediaBytes(response))).toBe(sha256(h.state.bytes.subarray(start, end + 1)))
      expect(h.calls.streamArgs.at(-1)).toEqual([start, end])
    }
  })
  it('returns 416 for unsatisfiable or multiple ranges without opening a stream', async () => {
    const total = h.state.bytes.length
    for (const range of ['bytes=9-3', `bytes=${total}-`, 'bytes=0-1,3-4', 'bytes=-0']) {
      const response = await fetch(url(), { headers: { Range: range } })
      expect(response.status).toBe(416); expect(response.headers.get('content-range')).toBe(`bytes */${total}`)
    }
    expect(h.calls.streams).toBe(0)
  })
  it('refuses methods other than GET and HEAD without Firestore or Storage access', async () => {
    const response = await fetch(url(), { method: 'POST' })
    expect(response.status).toBe(405); expect(response.headers.get('allow')).toBe('GET, HEAD'); expect(storageCalls()).toBe(0)
  })
})

describe('cut-off: GET, HEAD and Range are all denied with zero media and zero Storage calls', () => {
  const closers = {
    'share closed (disabled)': () => { h.state.showcase.enabled = false },
    'share paused': () => { h.state.showcase.shareEnabled = false },
    'share expired': () => { h.state.showcase.shareExpiresAt = new Date(Date.now() - 60_000).toISOString() },
    'share token rotated': () => { h.state.showcase.shareTokenHash = shareLib.hashShareToken('rotated') },
    'puppy hidden': () => { h.state.showcase.puppies.dog1.visible = false },
    'item unpublished': () => { h.state.showcase.puppies.dog1.publishedPhotoIds = [] },
    'tenant downgraded': () => { h.state.user = { role: 'breeder', plan: 'free' } },
    'litter moved to another tenant': () => { h.state.litter.tenantId = 'tenant2' },
    'puppy moved to another tenant': () => { h.state.dogs.dog1.tenantId = 'tenant2' },
    'media removed from the puppy': () => { h.state.dogs.dog1.photos = [] },
  }
  for (const [name, close] of Object.entries(closers)) {
    it(name, async () => {
      expect((await fetch(url())).status).toBe(200) // was live a moment ago
      h.calls.bucket = h.calls.file = h.calls.metadata = h.calls.streams = 0
      close()
      for (const init of [{}, { method: 'HEAD' }, { headers: { Range: 'bytes=0-1' } }]) {
        const response = await fetch(url(), init)
        expect(response.status).toBe(404)
        expect(response.headers.get('location')).toBe(null)
        expect(response.headers.get('cache-control')).toBe('private, no-store')
        expect((await getMediaBytes(response)).length).toBeLessThan(64)
      }
      expect(storageCalls()).toBe(0)
    })
  }
})

describe('never streams from arbitrary object paths', () => {
  for (const [name, path] of [
    ['another tenant\'s object', `dogs/tenant2/dog1/photos/${UUID}.jpg`],
    ['another dog\'s object', `dogs/tenant1/dog2/photos/${UUID}.jpg`],
    ['a document or profile object', `documents/tenant1/dog1/${UUID}.jpg`],
    ['a path-traversal locator', `dogs/tenant1/dog1/photos/../../../tenant2/${UUID}.jpg`],
    ['a non-media extension', `dogs/tenant1/dog1/photos/${UUID}.html`],
  ]) {
    it(`404s ${name} before any Storage call`, async () => {
      h.state.dogs.dog1.photos = [{ id: 'm1', path }]
      const response = await fetch(url())
      expect(response.status).toBe(404); expect(storageCalls()).toBe(0)
    })
  }
})

describe('size ceiling and provider failures', () => {
  it('serves an object at exactly the 20 MiB ceiling and refuses one byte more', async () => {
    h.state.bytes = { length: 20 * 1024 * 1024 }
    expect((await fetch(url(), { method: 'HEAD' })).headers.get('content-length')).toBe(String(20 * 1024 * 1024))
    h.state.bytes = { length: 20 * 1024 * 1024 + 1 }
    h.calls.streams = 0
    for (const init of [{ method: 'HEAD' }, {}, { headers: { Range: 'bytes=0-1' } }]) expect((await fetch(url(), init)).status).toBe(404)
    expect(h.calls.streams).toBe(0)
  })
  it('fails closed on empty objects or a missing generation', async () => {
    h.state.bytes = Buffer.alloc(0)
    expect((await fetch(url())).status).toBe(404)
    h.state.bytes = Buffer.alloc(10); h.state.generation = 'abc'
    expect((await fetch(url())).status).toBe(404); expect(h.calls.streams).toBe(0)
  })
  it('answers a vanished object with the generic 404', async () => {
    h.state.metadataError = Object.assign(new Error('No such object'), { code: 404 })
    const response = await fetch(url())
    expect(response.status).toBe(404); expect(await response.json()).toEqual({ error: 'Not found' })
  })
  it('answers a provider failure with a sanitized 500 and logs no object locator or raw error', async () => {
    const logged = []
    vi.spyOn(console, 'error').mockImplementation((...args) => logged.push(JSON.stringify(args)))
    h.state.metadataError = Object.assign(new Error(`boom for ${PHOTO_PATH} ya29.secret-token`), { code: 503 })
    const response = await fetch(url())
    expect(response.status).toBe(500); expect(await response.json()).toEqual({ error: 'Internal error' })
    expect(logged.length).toBeGreaterThan(0)
    const output = logged.join('\n')
    expect(output).not.toContain(PHOTO_PATH); expect(output).not.toContain('tenant1'); expect(output).not.toContain('ya29'); expect(output).not.toContain(TOKEN)
  })
  it('destroys the Storage stream when the player disconnects mid-response', async () => {
    let produced = 0, closed = false, destroyedByUs = false
    h.state.makeStream = () => {
      const stream = new Readable({
        read() { produced++; setTimeout(() => this.push(Buffer.alloc(65536, 1)), 5) },
        destroy(err, cb) { destroyedByUs = true; cb(err) },
      })
      stream.once('close', () => { closed = true })
      return stream
    }
    h.state.bytes = Buffer.alloc(20 * 1024 * 1024)
    const controller = new AbortController()
    const response = await fetch(url(), { signal: controller.signal })
    const reader = response.body.getReader()
    await reader.read()
    controller.abort()
    await reader.cancel().catch(() => {})
    for (let i = 0; i < 100 && !closed; i++) await new Promise(r => setTimeout(r, 20))
    expect(closed).toBe(true); expect(destroyedByUs).toBe(true)
    const settled = produced
    await new Promise(r => setTimeout(r, 100))
    expect(produced).toBeLessThanOrEqual(settled + 1) // no unbounded read-ahead after disconnect
  })
})
