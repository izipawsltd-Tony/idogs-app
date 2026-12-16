import { beforeEach, afterEach, describe, expect, test, vi } from 'vitest'
// IGV1-G09 / G09A — QA-only synthetic grant check for /api/dog-profile-photo.
// Mocks only: no real Firebase, Storage, network or credentials. Covers the
// protected-owner and eligible signed-out Passport audiences, the exact-project
// fail-closed config, atomic admission (count 4 / 1 MiB, in-flight marking),
// operator closure of the same stable link while a request is in flight, the
// drain, the true 410 only after closed + drained, and zero bucket operations
// for HEAD and every denial.
const world = vi.hoisted(() => {
  const w = { dogs: [], docs: {}, objects: {}, storage: [], txns: 0, afterReserve: null, onDownload: null, failDownload: false, failTxnNumber: 0, clients: [], adminBuckets: 0 }
  // One fake bucket shared by the default (firebase-admin) mock and the QA-only
  // @google-cloud/storage mock, so every bucket operation is recorded either way.
  w.bucketFor = name => ({ name, file: (path, opts) => {
    w.storage.push(`file:${path}`)
    return {
      getMetadata: async () => { w.storage.push('getMetadata'); if (!w.objects[path]) throw new Error('not found'); return [w.objects[path]] },
      download: async () => {
        w.storage.push(`download:${opts?.generation}`)
        if (w.onDownload) await w.onDownload()
        if (w.failDownload) throw new Error('provider down')
        return [Buffer.alloc(Number(w.objects[path].size))]
      },
      getSignedUrl: async () => { w.storage.push('getSignedUrl'); return ['https://signed.example/x?sig=1'] },
    }
  } })
  return w
})

vi.mock('firebase-admin/app', () => ({ getApps: () => [{}], initializeApp: vi.fn(), cert: vi.fn() }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async () => ({ uid: 'owner', email: 'o@example.test', email_verified: true }) }) }))
vi.mock('firebase-admin/firestore', () => {
  const ref = key => ({
    _key: key,
    get: async () => ({ exists: !!world.docs[key], data: () => world.docs[key] }),
    collection: sub => ({ doc: id => ref(`${key}/${sub}/${id}`) }),
  })
  const query = filters => ({
    where: (field, op, value) => query([...filters, [field, value]]),
    limit: () => query(filters),
    get: async () => {
      const docs = world.dogs.filter(d => filters.every(([f, v]) => d.data[f] === v)).map(d => ({ id: d.id, data: () => d.data }))
      return { empty: docs.length === 0, docs }
    },
  })
  // Transactions run one at a time (the serial outcome real Firestore
  // guarantees by retrying contended transactions).
  let chain = Promise.resolve()
  const transact = async fn => {
    world.txns++
    if (world.failTxnNumber === world.txns) throw new Error('firestore unavailable')
    const writes = []
    const result = await fn({
      get: r => r.get(),
      update: (r, data) => writes.push(() => { world.docs[r._key] = { ...world.docs[r._key], ...data } }),
      set: (r, data) => writes.push(() => { world.docs[r._key] = data }),
    })
    writes.forEach(w => w())
    if (result?.ok && world.afterReserve) world.afterReserve()
    return result
  }
  return {
    getFirestore: () => ({
      collection: name => ({ ...query([]), doc: id => ref(`${name}/${id}`) }),
      runTransaction: fn => { const run = chain.then(() => transact(fn)); chain = run.catch(() => {}); return run },
    }),
  }
})
vi.mock('firebase-admin/storage', () => ({ getStorage: () => ({ bucket: name => { world.adminBuckets++; return world.bucketFor(name) } }) }))
// QA-only client (api/_lib/qa-storage-client.js): constructed options are recorded.
// Inject the fixture's client through the real adapter's existing loader seam.
// Concurrent requests still use the real handler, adapter, options and quota logic.
vi.mock('../api/_lib/qa-storage-client.js', async (importOriginal) => {
  const actual = await importOriginal()
  class FixtureStorage {
    constructor(options) { world.clients.push(options) }
    bucket(name) { return world.bucketFor(name) }
  }
  return {
    ...actual,
    createQaStorageBucket: (args) => actual.createQaStorageBucket({
      ...args,
      loadStorage: async () => ({ Storage: FixtureStorage }),
    }),
  }
})
vi.mock('../api/_lib/require-config.js', () => ({ requireStorageBucket: () => 'idogs-igv1-qa-261201-a7f3.firebasestorage.app', logConfigError: vi.fn() }))

import { __resetForTests } from '../api/_lib/rate-limit.js'
import handler from '../api/dog-profile-photo.js'
import { resolveQaGrantConfig, grantDenial, QA_PROJECT_ID, QA_RESERVE_BYTES, QA_MAX_TOTAL_BYTES } from '../api/_lib/qa-synthetic-grant.js'

const PROJECT = 'idogs-igv1-qa-261201-a7f3'
const GRANT = 'g09-fixture-grant'
const GRANT_KEY = `qaSyntheticMediaGrants/${GRANT}`
const P = 'dogs/u1/dog_1/profile/11111111-aaaa-bbbb-cccc-222222222222.jpg'
const KIB = 1024
const QA_ENV = {
  IGV1_QA_SYNTHETIC_GRANT: '1', FIREBASE_PROJECT_ID: PROJECT, IGV1_QA_FIREBASE_PROJECT_ID: PROJECT,
  FIREBASE_STORAGE_BUCKET: `${PROJECT}.firebasestorage.app`, IGV1_QA_GRANT_ID: GRANT,
  // Fake placeholders only (read by the QA storage client; never real credentials).
  FIREBASE_CLIENT_EMAIL: 'qa-fixture@example.invalid', FIREBASE_PRIVATE_KEY: 'FAKE-PLACEHOLDER-NOT-A-KEY',
}
const ENV_KEYS = Object.keys(QA_ENV)
const openGrant = () => ({ projectId: PROJECT, dogId: 'dog_1', status: 'active', expiresAt: Date.now() + 3_600_000 })

const makeRes = () => ({ code: 200, headers: {}, body: undefined, raw: undefined,
  setHeader(k, v) { this.headers[k] = v }, status(c) { this.code = c; return this }, json(b) { this.body = b; return this }, end(b) { this.raw = b; return this } })
const passport = async (method = 'GET') => { const res = makeRes(); await handler({ method, query: { passportId: 'QR-RUBY' }, headers: {} }, res); return res }
const owner = async () => { const res = makeRes(); await handler({ method: 'POST', body: { dogId: 'dog_1' }, headers: { authorization: 'Bearer t' } }, res); return res }
const grant = () => world.docs[GRANT_KEY]
const receipts = () => Object.keys(world.docs).filter(k => k.startsWith(`${GRANT_KEY}/receipts/`))
// Operator action, out of band: the app has no route that does this.
const operatorCloses = (over = { status: 'closed', closedAt: Date.now() }) => { world.docs[GRANT_KEY] = { ...grant(), ...over } }

beforeEach(() => {
  const dog = { passportId: 'QR-RUBY', tenantId: 'owner', currentOwnerId: 'owner', profilePhotoPath: P, profilePhotoVersion: '11' }
  Object.assign(world, { dogs: [{ id: 'dog_1', data: dog }], docs: { 'dogs/dog_1': dog }, storage: [], txns: 0, afterReserve: null, onDownload: null, failDownload: false, failTxnNumber: 0, clients: [], adminBuckets: 0 })
  world.objects = { [P]: { generation: '11', contentType: 'image/jpeg', size: String(200 * KIB), metadata: { idogsMedia: 'dog-profile', dogId: 'dog_1', uploaderUid: 'u1' } } }
  world.docs[GRANT_KEY] = openGrant()
  Object.assign(process.env, QA_ENV)
  __resetForTests()
})
afterEach(() => { ENV_KEYS.forEach(k => { delete process.env[k] }) })

const noStore = res => {
  expect(res.headers['Cache-Control']).toBe('private, no-store')
  expect(res.headers['CDN-Cache-Control']).toBe('no-store'); expect(res.headers['Vercel-CDN-Cache-Control']).toBe('no-store')
  expect(res.headers.Location).toBeUndefined()
}
const bucketOps = () => world.storage.length

describe('normal synthetic behavior', () => {
  test('protected owner and eligible signed-out Passport both get bounded same-origin bytes, no-store, pinned generation, opaque receipt', async () => {
    const a = await owner()
    const b = await passport()
    for (const res of [a, b]) {
      expect(res.code).toBe(200)
      expect(res.raw).toHaveLength(200 * KIB); expect(res.raw.length).toBeLessThanOrEqual(QA_RESERVE_BYTES)
      expect(res.headers['Content-Type']).toBe('image/jpeg')
      noStore(res)
      expect(res.headers['X-IDOGS-QA-Receipt']).toMatch(/^[0-9a-f-]{36}$/)
    }
    expect(a.headers['X-IDOGS-QA-Receipt']).not.toBe(b.headers['X-IDOGS-QA-Receipt'])
    expect(world.storage.filter(c => c.startsWith('download'))).toEqual(['download:11', 'download:11'])
    expect(world.storage).not.toContain('getSignedUrl')
    expect(grant()).toMatchObject({ reservedCount: 2, reservedBytes: 2 * QA_RESERVE_BYTES, activeCount: 0, completedCount: 2 })
    expect(receipts()).toHaveLength(2)
    receipts().forEach(k => expect(world.docs[k].state).toBe('completed'))
    const stored = JSON.stringify(receipts().map(k => world.docs[k]))
    expect(stored).not.toMatch(/dog_1|QR-RUBY|dogs\/|owner|u1|sig=/)
  })
  test('admission (open check, reservation and in-flight mark) is committed before the first Storage call', async () => {
    let seen = null
    world.afterReserve = () => { seen = { storageOps: bucketOps(), active: grant().activeCount, count: grant().reservedCount, receipt: receipts().map(k => world.docs[k].state) } }
    await passport()
    expect(seen).toEqual({ storageOps: 0, active: 1, count: 1, receipt: ['active'] })
  })
  test('count 4 / total 1 MiB are enforced atomically across both audiences; the 5th request makes zero bucket calls and changes nothing', async () => {
    expect(QA_MAX_TOTAL_BYTES).toBe(1024 * KIB)
    const codes = []
    for (const who of [owner, passport, owner, passport]) codes.push((await who()).code)
    expect(codes).toEqual([200, 200, 200, 200])
    expect(grant()).toMatchObject({ reservedCount: 4, reservedBytes: 1024 * KIB, activeCount: 0 })
    const calls = bucketOps()
    for (const who of [owner, passport]) {
      const res = await who()
      expect(res.code).toBe(429); expect(res.raw).toBeUndefined(); noStore(res)
    }
    expect(bucketOps()).toBe(calls)
    expect(grant()).toMatchObject({ reservedCount: 4, reservedBytes: 1024 * KIB, activeCount: 0 })
  })
  test('concurrent fresh requests cannot exceed the cap', async () => {
    const results = await Promise.all([owner(), passport(), owner(), passport(), owner(), passport()])
    expect(results.filter(r => r.code === 200)).toHaveLength(4)
    expect(world.clients).toHaveLength(4)
    expect(world.storage.filter(x => x === 'getMetadata')).toHaveLength(4)
    expect(world.storage.filter(x => x.startsWith('download:'))).toHaveLength(4)
    expect(grant()).toMatchObject({ reservedCount: 4, activeCount: 0, completedCount: 4 })
  })
})

describe('operator closure of the same stable link', () => {
  test('close while one admitted request is in flight: new requests are rejected before any bucket op (404, not 410), the admitted one drains, then the same links return 410 with zero bucket reads', async () => {
    let releaseGate; const gate = new Promise(r => { releaseGate = r })
    let reached; const atDownload = new Promise(r => { reached = r })
    world.onDownload = async () => { reached(); await gate }
    const inflight = passport()
    await atDownload
    expect(grant()).toMatchObject({ reservedCount: 1, activeCount: 1 })           // persisted in-flight mark
    expect(receipts().map(k => world.docs[k].state)).toEqual(['active'])

    operatorCloses()                                                              // before natural expiry, spare quota (1 of 4)
    const opsWhileDraining = bucketOps()
    for (const who of [passport, owner, passport]) {
      const res = await who()
      expect(res.code).toBe(404)                                                  // draining is NOT a testable revoked/410 state
      expect(res.raw).toBeUndefined(); noStore(res)
    }
    expect(bucketOps()).toBe(opsWhileDraining)                                    // zero bucket ops for requests after close
    expect(grant()).toMatchObject({ reservedCount: 1, activeCount: 1 })

    releaseGate()
    const done = await inflight
    expect(done.code).toBe(200); expect(done.raw).toHaveLength(200 * KIB)         // admitted request was not cancelled
    expect(grant()).toMatchObject({ reservedCount: 1, reservedBytes: QA_RESERVE_BYTES, activeCount: 0, completedCount: 1 })   // no refund
    expect(receipts().map(k => world.docs[k].state)).toEqual(['completed'])

    const opsAfterDrain = bucketOps()
    world.onDownload = null
    for (const who of [passport, owner, passport]) {                              // same stable signed-out URL + protected route
      const res = await who()
      expect(res.code).toBe(410); expect(res.raw).toBeUndefined(); noStore(res)
    }
    expect(bucketOps()).toBe(opsAfterDrain)                                       // no metadata, no read after CLOSED + drained
    expect(grant()).toMatchObject({ reservedCount: 1, reservedBytes: QA_RESERVE_BYTES, activeCount: 0, completedCount: 1 })
    expect(grant().expiresAt).toBeGreaterThan(Date.now())                         // genuinely before natural expiry
  })
  test('closed with nothing in flight and spare quota answers 410 at once; any closure marker counts; object stays intact', async () => {
    expect((await passport()).code).toBe(200)
    const objectBefore = JSON.stringify(world.objects[P])
    const ops = bucketOps()
    for (const over of [{ status: 'closed' }, { status: 'revoked' }, { status: 'active', closedAt: 1 }, { status: 'active', revokedAt: 1 }, { status: 'active', revoked: true }]) {
      world.docs[GRANT_KEY] = { ...openGrant(), reservedCount: 1, reservedBytes: QA_RESERVE_BYTES, ...over }
      for (const who of [passport, owner]) expect((await who()).code).toBe(410)
    }
    expect(bucketOps()).toBe(ops)
    expect(JSON.stringify(world.objects[P])).toBe(objectBefore)
  })
  test('410 is only for the grant\'s own fixture: another dog gets a generic 404, never 410', async () => {
    operatorCloses()
    world.docs[GRANT_KEY] = { ...grant(), dogId: 'dog_other' }
    for (const who of [passport, owner]) expect((await who()).code).toBe(404)
    expect(bucketOps()).toBe(0)
  })
  test('a closed grant with an active request outstanding never reports 410 (stuck or in-flight stays draining)', async () => {
    world.docs[GRANT_KEY] = { ...openGrant(), status: 'closed', activeCount: 1 }
    for (const who of [passport, owner]) expect((await who()).code).toBe(404)
    expect(bucketOps()).toBe(0)
  })
  test('a failed release leaves the grant draining (fail closed), not wrongly drained, and the response is unaffected', async () => {
    world.failTxnNumber = 2                                                       // 1 = admission, 2 = release
    expect((await passport()).code).toBe(200)
    expect(grant()).toMatchObject({ reservedCount: 1, activeCount: 1 })
    operatorCloses()
    expect((await passport()).code).toBe(404)
    expect(bucketOps()).toBe(4)                                                   // only the first request's file+metadata+file+download
  })
  test('open-grant denials stay generic: expired, missing, inactive status → 404 with zero bucket ops', async () => {
    for (const mutate of [g => ({ ...g, expiresAt: Date.now() - 1 }), g => ({ ...g, expiresAt: undefined }), g => ({ ...g, status: 'pending' }), () => undefined]) {
      world.docs[GRANT_KEY] = mutate(openGrant())
      if (!world.docs[GRANT_KEY]) delete world.docs[GRANT_KEY]
      for (const who of [passport, owner]) expect((await who()).code).toBe(404)
    }
    expect(bucketOps()).toBe(0)
  })
  test('grant bound to the exact project and fixture: wrong/missing projectId or corrupt counters fail closed with 503 and zero bucket ops', async () => {
    for (const over of [{ projectId: 'idogs-app' }, { projectId: undefined }, { activeCount: -1 }, { activeCount: 'x' }, { reservedCount: 1.5 }]) {
      world.docs[GRANT_KEY] = { ...openGrant(), ...over }
      for (const who of [passport, owner]) { const res = await who(); expect(res.code).toBe(503); expect(res.raw).toBeUndefined(); noStore(res) }
    }
    expect(bucketOps()).toBe(0)
    expect(grantDenial({ ...openGrant() }, 'dog_1', Date.now())).toBeNull()
  })
})

describe('no refunds, no retries, strict fixture bound', () => {
  test('a provider failure after admission is not refunded and not retried, and is still released as drained', async () => {
    world.failDownload = true
    const res = await passport()
    expect(res.code).toBe(500); expect(res.raw).toBeUndefined(); noStore(res)
    expect(world.storage.filter(c => c.startsWith('download'))).toHaveLength(1)
    expect(world.storage.filter(c => c === 'getMetadata')).toHaveLength(1)
    expect(grant()).toMatchObject({ reservedCount: 1, reservedBytes: QA_RESERVE_BYTES, activeCount: 0, completedCount: 1 })
  })
  test('actual fixture must be <= 256 KiB from the pinned metadata: 256 KiB serves, one byte more is denied before download (reservation kept, released)', async () => {
    world.objects[P].size = String(QA_RESERVE_BYTES)
    expect((await passport()).code).toBe(200)
    world.objects[P].size = String(QA_RESERVE_BYTES + 1)
    world.storage = []
    const res = await passport()
    expect(res.code).toBe(404); expect(res.raw).toBeUndefined()
    expect(world.storage.some(c => c.startsWith('download'))).toBe(false)
    expect(grant()).toMatchObject({ reservedCount: 2, activeCount: 0, completedCount: 2 })
  })
  test('pinned generation or metadata drift is denied (generation differs from the recorded version, forged metadata)', async () => {
    world.objects[P].generation = '12'
    expect((await passport()).code).toBe(404)
    world.objects[P].generation = '11'
    world.objects[P].metadata = { idogsMedia: 'dog-profile', dogId: 'dog_9', uploaderUid: 'u1' }
    expect((await owner()).code).toBe(404)
    expect(world.storage.some(c => c.startsWith('download'))).toBe(false)
  })
})

describe('HEAD and ineligible requests', () => {
  test('HEAD returns zero media bytes, no Firestore transaction and no bucket calls, regardless of quota or closure', async () => {
    for (const over of [{ reservedCount: 0 }, { reservedCount: 4, reservedBytes: 4 * QA_RESERVE_BYTES }, { status: 'closed' }]) {
      world.docs[GRANT_KEY] = { ...openGrant(), ...over }
      const res = await passport('HEAD')
      expect(res.code).toBe(405); expect(res.raw).toBeUndefined(); expect(res.body).toBeUndefined(); noStore(res)
    }
    expect(bucketOps()).toBe(0); expect(world.txns).toBe(0)
  })
  test('an ineligible Passport or non-owner never admits, reserves or touches the bucket', async () => {
    const res = makeRes(); await handler({ method: 'GET', query: { passportId: 'QR-MISSING' }, headers: {} }, res)
    expect(res.code).toBe(404)
    world.docs['dogs/dog_1'] = { ...world.docs['dogs/dog_1'], tenantId: 'x', currentOwnerId: 'x' }
    expect((await owner()).code).toBe(404)
    expect(bucketOps()).toBe(0); expect(world.txns).toBe(0)
    expect(grant().reservedCount).toBeUndefined()
  })
})

describe('configuration fails closed', () => {
  test('exact approved QA project required: bad flag, wrong/missing project, wrong bucket or bad grant id serve nothing', async () => {
    expect(QA_PROJECT_ID).toBe(PROJECT)
    const bad = [
      { IGV1_QA_SYNTHETIC_GRANT: 'true' }, { IGV1_QA_SYNTHETIC_GRANT: '0' },
      { FIREBASE_PROJECT_ID: 'idogs-app' }, { FIREBASE_PROJECT_ID: 'idogs-app-staging' }, { FIREBASE_PROJECT_ID: `${PROJECT}-x` },
      { IGV1_QA_FIREBASE_PROJECT_ID: 'idogs-app' }, { IGV1_QA_FIREBASE_PROJECT_ID: undefined },
      { FIREBASE_STORAGE_BUCKET: 'idogs-app.firebasestorage.app' }, { FIREBASE_STORAGE_BUCKET: undefined },
      { IGV1_QA_GRANT_ID: undefined }, { IGV1_QA_GRANT_ID: '../x' }, { IGV1_QA_GRANT_ID: 'short' },
    ]
    for (const over of bad) {
      expect(resolveQaGrantConfig({ ...QA_ENV, ...over }).mode).toBe('invalid')
      for (const [k, v] of Object.entries(over)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
      for (const who of [passport, owner]) {
        const res = await who()
        expect(res.code).toBe(503); expect(res.raw).toBeUndefined(); noStore(res)
      }
      Object.assign(process.env, QA_ENV)
    }
    expect(bucketOps()).toBe(0); expect(world.txns).toBe(0)
    expect(grant().reservedCount).toBeUndefined()
  })
  test('flag unset: mode off — the grant is never read, admitted or released and ordinary delivery is unchanged (even if a grant doc is closed)', async () => {
    expect(resolveQaGrantConfig({}).mode).toBe('off')
    expect(resolveQaGrantConfig({ IGV1_QA_SYNTHETIC_GRANT: '' }).mode).toBe('off')
    delete process.env.IGV1_QA_SYNTHETIC_GRANT
    world.docs[GRANT_KEY] = { ...openGrant(), status: 'closed' }
    const res = await passport()
    expect(res.code).toBe(200); expect(res.headers['X-IDOGS-QA-Receipt']).toBeUndefined()
    expect(world.txns).toBe(0)
  })
})
