import { beforeEach, afterEach, describe, expect, test, vi } from 'vitest'
// IGV1-G09B — the QA-only Storage client has automatic retry explicitly
// disabled. Mocks only: the @google-cloud/storage client is a recording fake, so
// these assertions prove the policy the APP supplies, the exactness of the QA
// identity/bucket selector, the creation ordering, and that the app makes one
// metadata / one download attempt per admitted request. They do NOT prove the
// real SDK honours the policy on its metadata and read-stream transports (the
// SDK source is not in this worktree) or anything about transport-level loops.
const world = vi.hoisted(() => ({
  dogs: [], docs: {}, objects: {}, ops: [], events: [], clients: [], adminBuckets: 0, failMetadata: false, failDownload: false,
}))

vi.mock('firebase-admin/app', () => ({ getApps: () => [{}], initializeApp: vi.fn(), cert: vi.fn() }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async () => ({ uid: 'owner', email: 'o@example.test', email_verified: true }) }) }))
vi.mock('firebase-admin/firestore', () => {
  const ref = key => ({ _key: key, get: async () => ({ exists: !!world.docs[key], data: () => world.docs[key] }), collection: sub => ({ doc: id => ref(`${key}/${sub}/${id}`) }) })
  const query = filters => ({
    where: (field, op, value) => query([...filters, [field, value]]),
    limit: () => query(filters),
    get: async () => {
      const docs = world.dogs.filter(d => filters.every(([f, v]) => d.data[f] === v)).map(d => ({ id: d.id, data: () => d.data }))
      return { empty: docs.length === 0, docs }
    },
  })
  return { getFirestore: () => ({
    collection: name => ({ ...query([]), doc: id => ref(`${name}/${id}`) }),
    runTransaction: async fn => {
      const writes = []
      const result = await fn({
        get: r => r.get(),
        update: (r, data) => writes.push(() => { world.docs[r._key] = { ...world.docs[r._key], ...data } }),
        set: (r, data) => writes.push(() => { world.docs[r._key] = data }),
      })
      writes.forEach(w => w())
      if (result?.ok) world.events.push('admitted')
      return result
    },
  }) }
})
const bucketFor = name => ({ name, file: (path, opts) => {
  world.ops.push(`file:${path}`)
  return {
    getMetadata: async () => { world.ops.push('getMetadata'); if (world.failMetadata) throw new Error('provider down'); return [world.objects[path]] },
    download: async () => { world.ops.push(`download:${opts?.generation}`); if (world.failDownload) throw new Error('provider down'); return [Buffer.alloc(Number(world.objects[path].size))] },
  }
} })
vi.mock('firebase-admin/storage', () => ({ getStorage: () => ({ bucket: name => { world.adminBuckets++; return bucketFor(name) } }) }))
vi.mock('@google-cloud/storage', () => ({ Storage: class {
  constructor(options) { world.clients.push(options); world.events.push('client-created') }
  bucket(name) { world.events.push(`bucket:${name}`); return bucketFor(name) }
} }))
vi.mock('../api/_lib/require-config.js', () => ({ requireStorageBucket: () => process.env.FIREBASE_STORAGE_BUCKET, logConfigError: vi.fn() }))

import { __resetForTests } from '../api/_lib/rate-limit.js'
import handler from '../api/dog-profile-photo.js'
import { QA_STORAGE_RETRY_OPTIONS, resolveQaStorageIdentity, createQaStorageBucket } from '../api/_lib/qa-storage-client.js'

const PROJECT = 'idogs-igv1-qa-261201-a7f3'
const BUCKET = `${PROJECT}.firebasestorage.app`
const GRANT = 'g09b-fixture-grant'
const GRANT_KEY = `qaSyntheticMediaGrants/${GRANT}`
const P = 'dogs/u1/dog_1/profile/11111111-aaaa-bbbb-cccc-222222222222.jpg'
const FAKE_KEY = 'FAKE-PLACEHOLDER-NOT-A-KEY'
const QA_ENV = {
  IGV1_QA_SYNTHETIC_GRANT: '1', FIREBASE_PROJECT_ID: PROJECT, IGV1_QA_FIREBASE_PROJECT_ID: PROJECT, FIREBASE_STORAGE_BUCKET: BUCKET,
  IGV1_QA_GRANT_ID: GRANT, FIREBASE_CLIENT_EMAIL: 'qa-fixture@example.invalid', FIREBASE_PRIVATE_KEY: FAKE_KEY,
}
const ENV_KEYS = Object.keys(QA_ENV)
const openGrant = () => ({ projectId: PROJECT, dogId: 'dog_1', status: 'active', expiresAt: Date.now() + 3_600_000 })
const RETRY_OFF = { autoRetry: false, maxRetries: 0 }

const makeRes = () => ({ code: 200, headers: {}, body: undefined, raw: undefined,
  setHeader(k, v) { this.headers[k] = v }, status(c) { this.code = c; return this }, json(b) { this.body = b; return this }, end(b) { this.raw = b; return this } })
const passport = async () => { const res = makeRes(); await handler({ method: 'GET', query: { passportId: 'QR-RUBY' }, headers: {} }, res); return res }
const owner = async () => { const res = makeRes(); await handler({ method: 'POST', body: { dogId: 'dog_1' }, headers: { authorization: 'Bearer t' } }, res); return res }

beforeEach(() => {
  const dog = { passportId: 'QR-RUBY', tenantId: 'owner', currentOwnerId: 'owner', profilePhotoPath: P, profilePhotoVersion: '11' }
  Object.assign(world, { dogs: [{ id: 'dog_1', data: dog }], docs: { 'dogs/dog_1': dog, [GRANT_KEY]: openGrant() }, ops: [], events: [], clients: [], adminBuckets: 0, failMetadata: false, failDownload: false })
  world.objects = { [P]: { generation: '11', contentType: 'image/jpeg', size: '1000', metadata: { idogsMedia: 'dog-profile', dogId: 'dog_1', uploaderUid: 'u1' } } }
  Object.assign(process.env, QA_ENV)
  __resetForTests()
})
afterEach(() => { ENV_KEYS.forEach(k => { delete process.env[k] }) })

describe('policy and selector (pure)', () => {
  test('the supplied policy is exactly autoRetry:false, maxRetries:0 and is immutable', () => {
    expect(QA_STORAGE_RETRY_OPTIONS).toEqual(RETRY_OFF)
    expect(Object.isFrozen(QA_STORAGE_RETRY_OPTIONS)).toBe(true)
  })
  test('identity resolves only for the exact QA project + bucket + present runtime credentials', () => {
    expect(resolveQaStorageIdentity(QA_ENV)).toMatchObject({ projectId: PROJECT, bucketName: BUCKET })
    const bad = [
      {}, { IGV1_QA_SYNTHETIC_GRANT: undefined }, { IGV1_QA_SYNTHETIC_GRANT: 'true' },
      { FIREBASE_PROJECT_ID: 'idogs-app' }, { FIREBASE_PROJECT_ID: 'idogs-app-staging' }, { IGV1_QA_FIREBASE_PROJECT_ID: undefined },
      { FIREBASE_STORAGE_BUCKET: 'idogs-app.firebasestorage.app' }, { FIREBASE_STORAGE_BUCKET: `${PROJECT}.appspot.com` }, { FIREBASE_STORAGE_BUCKET: undefined },
      { IGV1_QA_GRANT_ID: undefined }, { FIREBASE_CLIENT_EMAIL: undefined }, { FIREBASE_CLIENT_EMAIL: '  ' },
      { FIREBASE_PRIVATE_KEY: undefined }, { FIREBASE_PRIVATE_KEY: '' },
    ]
    for (const over of bad) expect(resolveQaStorageIdentity(over === bad[0] ? {} : { ...QA_ENV, ...over })).toBeNull()
  })
  test('createQaStorageBucket builds ONE client with the retry-off policy, exact project/credentials, and the exact bucket', async () => {
    const created = []
    const loadStorage = async () => ({ Storage: class { constructor(o) { created.push(o) } bucket(name) { return { name } } } })
    const bucket = await createQaStorageBucket({ bucketName: BUCKET, env: QA_ENV, loadStorage })
    expect(bucket).toEqual({ name: BUCKET })
    expect(created).toEqual([{ projectId: PROJECT, credentials: { client_email: 'qa-fixture@example.invalid', private_key: FAKE_KEY }, retryOptions: RETRY_OFF }])
  })
  test('any identity or bucket mismatch throws before the SDK is even loaded (no fallback client)', async () => {
    const loadStorage = vi.fn(async () => { throw new Error('must not load') })
    for (const [bucketName, env] of [
      [`idogs-app.firebasestorage.app`, QA_ENV], [BUCKET, { ...QA_ENV, FIREBASE_PROJECT_ID: 'idogs-app' }], [BUCKET, { ...QA_ENV, FIREBASE_STORAGE_BUCKET: 'other-bucket-x' }],
      [BUCKET, { ...QA_ENV, FIREBASE_PRIVATE_KEY: undefined }], [BUCKET, {}], [undefined, QA_ENV],
    ]) {
      const err = await createQaStorageBucket({ bucketName, env, loadStorage }).catch(e => e)
      expect(err).toBeInstanceOf(Error); expect(err.message).toBe('QA_STORAGE_IDENTITY_INVALID')
      expect(err.message).not.toContain(FAKE_KEY)
    }
    expect(loadStorage).not.toHaveBeenCalled()
  })
})

describe('route wiring', () => {
  test('QA success (both audiences): one retry-off client per admitted request, created only AFTER admission, default client never used', async () => {
    for (const who of [passport, owner]) {
      world.events = []; world.clients = []
      const res = await who()
      expect(res.code).toBe(200); expect(res.raw).toHaveLength(1000)
      expect(world.clients).toEqual([{ projectId: PROJECT, credentials: { client_email: 'qa-fixture@example.invalid', private_key: FAKE_KEY }, retryOptions: RETRY_OFF }])
      expect(world.events).toEqual(['admitted', 'client-created', `bucket:${BUCKET}`])
    }
    expect(world.adminBuckets).toBe(0)
    expect(world.ops.filter(o => o === 'getMetadata')).toHaveLength(2)
    expect(world.ops.filter(o => o.startsWith('download'))).toEqual(['download:11', 'download:11'])
  })
  test('no client is created and nothing is called for denied, closed, draining, drained, expired, quota or other-dog requests', async () => {
    const cases = [
      { status: 'closed' }, { status: 'closed', activeCount: 1 }, { expiresAt: Date.now() - 1 },
      { reservedCount: 4, reservedBytes: 1024 * 1024 }, { dogId: 'dog_other' },
    ]
    for (const over of cases) {
      world.docs[GRANT_KEY] = { ...openGrant(), ...over }
      for (const who of [passport, owner]) expect([404, 410, 429]).toContain((await who()).code)
    }
    expect(world.clients).toEqual([]); expect(world.adminBuckets).toBe(0); expect(world.ops).toEqual([])
  })
  test('a missing runtime credential fails closed (503) before admission: no quota spent, no client, no bucket call, no fallback', async () => {
    delete process.env.FIREBASE_PRIVATE_KEY
    for (const who of [passport, owner]) { const res = await who(); expect(res.code).toBe(503); expect(res.raw).toBeUndefined() }
    expect(world.clients).toEqual([]); expect(world.adminBuckets).toBe(0); expect(world.ops).toEqual([])
    expect(world.docs[GRANT_KEY].reservedCount).toBeUndefined()
  })
  test('metadata failure: exactly one metadata attempt, no download, no retry or second client, quota stays spent', async () => {
    world.failMetadata = true
    const res = await passport()
    expect(res.code).toBe(404); expect(res.raw).toBeUndefined()
    expect(world.ops.filter(o => o === 'getMetadata')).toHaveLength(1)
    expect(world.ops.some(o => o.startsWith('download'))).toBe(false)
    expect(world.clients).toHaveLength(1)
    expect(world.docs[GRANT_KEY]).toMatchObject({ reservedCount: 1, activeCount: 0, completedCount: 1 })
  })
  test('download failure: exactly one metadata and one download attempt, 500, no retry or second client, quota stays spent', async () => {
    world.failDownload = true
    const res = await owner()
    expect(res.code).toBe(500); expect(res.raw).toBeUndefined()
    expect(world.ops.filter(o => o === 'getMetadata')).toHaveLength(1)
    expect(world.ops.filter(o => o.startsWith('download'))).toHaveLength(1)
    expect(world.clients).toHaveLength(1)
    expect(world.docs[GRANT_KEY]).toMatchObject({ reservedCount: 1, reservedBytes: 256 * 1024, activeCount: 0, completedCount: 1 })
  })
  test('the credential never reaches responses, headers or receipts', async () => {
    const res = await passport(); const bad = await owner()
    const receipts = Object.keys(world.docs).filter(k => k.includes('/receipts/')).map(k => world.docs[k])
    expect(JSON.stringify([res.headers, res.body, bad.headers, bad.body, receipts])).not.toMatch(/FAKE-PLACEHOLDER|qa-fixture@|private_key|client_email/)
  })
  test('default/off path is unchanged: original firebase-admin client and options, no QA client, no grant access', async () => {
    delete process.env.IGV1_QA_SYNTHETIC_GRANT
    world.docs[GRANT_KEY] = { ...openGrant(), status: 'closed' }
    const res = await passport()
    expect(res.code).toBe(200); expect(res.raw).toHaveLength(1000)
    expect(world.adminBuckets).toBe(1); expect(world.clients).toEqual([]); expect(world.events).toEqual([])
    expect(world.docs[GRANT_KEY].reservedCount).toBeUndefined()
  })
})
