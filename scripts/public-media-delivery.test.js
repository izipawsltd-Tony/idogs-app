import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, test, vi } from 'vitest'
// IGV1-PUBLIC-MEDIA-LOCAL-01 — synthetic, offline coverage (no emulator, no
// network): dog profile photos and published landing media are private by
// default and reach viewers only through server-mediated, re-authorized,
// short-lived, generation-pinned redirects.
const world = vi.hoisted(() => ({ dogs: [], docs: {}, objects: {}, signed: [], downloads: [], copies: [], deleted: [], queries: 0, gen: 100, failCopy: false }))

vi.mock('firebase-admin/app', () => ({ getApps: () => [{}], initializeApp: vi.fn(), cert: vi.fn() }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async () => ({ uid: 'buyer', email: 'b@example.test', email_verified: true }) }) }))
vi.mock('firebase-admin/firestore', () => {
  const query = filters => ({
    where: (field, op, value) => query([...filters, [field, value]]),
    limit: () => query(filters),
    get: async () => {
      world.queries++
      const docs = world.dogs.filter(d => filters.every(([f, v]) => d.data[f] === v)).map(d => ({ id: d.id, data: () => d.data }))
      return { empty: docs.length === 0, docs, forEach: fn => docs.forEach(fn) }
    },
  })
  return {
    FieldValue: { delete: () => '__delete__' },
    getFirestore: () => ({
      collection: name => ({
        ...query([]),
        doc: id => ({
          _key: `${name}/${id}`,
          get: async () => ({ exists: !!world.docs[`${name}/${id}`], data: () => world.docs[`${name}/${id}`] }),
          delete: async () => { delete world.docs[`${name}/${id}`] },
        }),
      }),
      batch: () => { const ops = []; return {
        set: (ref, data) => ops.push(() => { world.docs[ref._key] = data }),
        delete: ref => ops.push(() => { delete world.docs[ref._key] }),
        commit: async () => ops.forEach(f => f()),
      } },
    }),
  }
})
vi.mock('firebase-admin/storage', () => ({ getStorage: () => ({ bucket: name => ({ name, file: (path, opts) => ({
  path,
  exists: async () => [!!world.objects[path]],
  getMetadata: async () => { if (!world.objects[path]) throw new Error('not found'); return [world.objects[path]] },
  download: async () => { world.downloads.push({ path, generation: opts?.generation }); return [Buffer.alloc(Number(world.objects[path].size))] },
  getSignedUrl: async o => { world.signed.push({ path, generation: opts?.generation, ...o }); return [`https://signed.example/${path}?sig=1`] },
  copy: async (dest, o) => {
    if (world.failCopy) throw new Error('boom')
    world.copies.push({ from: path, to: dest.path, o })
    world.objects[dest.path] = { generation: String(++world.gen), contentType: world.objects[path].contentType, metadata: {} }
  },
  setMetadata: async m => { Object.assign(world.objects[path], { contentType: m.contentType, cacheControl: m.cacheControl, metadata: m.metadata }) },
  delete: async () => { world.deleted.push(path); delete world.objects[path] },
}) }) }) }))
vi.mock('../api/_lib/require-config.js', () => ({ requireStorageBucket: () => 'test-bucket', logConfigError: vi.fn() }))
vi.mock('../api/_lib/admin-access.js', () => ({ requireSuperAdmin: async () => ({ uid: 'admin' }) }))

import { __resetForTests } from '../api/_lib/rate-limit.js'
import profileHandler from '../api/dog-profile-photo.js'
import landingHandler from '../api/published-landing-media.js'
import manageHandler from '../api/manage-landing-media.js'
import claimHandler from '../api/claim-transferred-dogs.js'
import { dogProfilePhotoSrc, fetchOwnerProfilePhotoBlob } from '../src/lib/dogProfileMedia'

const P1 = 'dogs/u1/dog_1/profile/11111111-aaaa-bbbb-cccc-222222222222.jpg'
const P2 = 'dogs/u2/dog_2/profile/33333333-aaaa-bbbb-cccc-444444444444.png'
const profileMeta = (dogId, uploaderUid, over = {}) => ({ generation: '11', contentType: 'image/jpeg', size: '100', metadata: { idogsMedia: 'dog-profile', dogId, uploaderUid }, ...over })

const code = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
const makeRes = () => ({ code: 200, headers: {}, body: undefined, ended: false,
  setHeader(k, v) { this.headers[k] = v }, status(c) { this.code = c; return this }, json(b) { this.body = b; return this }, end(b) { this.raw = b; this.ended = true; return this } })
const get = async (handler, query, method = 'GET') => { const res = makeRes(); await handler({ method, query, headers: {} }, res); return res }
const post = async (handler, body) => { const res = makeRes(); await handler({ method: 'POST', body, headers: { authorization: 'Bearer t' } }, res); return res }

beforeEach(() => {
  Object.assign(world, { dogs: [], docs: {}, objects: {}, signed: [], downloads: [], copies: [], deleted: [], queries: 0, gen: 100, failCopy: false })
  __resetForTests()
})

describe('QR Passport avatar (no login)', () => {
  beforeEach(() => {
    world.dogs = [
      { id: 'dog_1', data: { passportId: 'QR-RUBY', profilePhotoPath: P1 } },
      { id: 'dog_2', data: { passportId: 'QR-OTHER', profilePhotoPath: P2 } },
    ]
    world.objects[P1] = profileMeta('dog_1', 'u1')
    world.objects[P2] = profileMeta('dog_2', 'u2', { contentType: 'image/png', generation: '22' })
  })
  test('serves each passport ITS OWN puppy as same-origin bytes, pinned to generation, no redirect or signed URL, uncacheable', async () => {
    const a = await get(profileHandler, { passportId: 'QR-RUBY' })
    const b = await get(profileHandler, { passportId: 'QR-OTHER' })
    expect([a.code, b.code]).toEqual([200, 200])
    expect(a.headers.Location).toBeUndefined(); expect(b.headers.Location).toBeUndefined()
    expect(a.headers['Content-Type']).toBe('image/jpeg'); expect(b.headers['Content-Type']).toBe('image/png')
    expect(a.raw).toHaveLength(100)
    expect(world.downloads).toEqual([{ path: P1, generation: '11' }, { path: P2, generation: '22' }])
    expect(world.signed).toEqual([])
    expect(a.headers['Cache-Control']).toBe('private, no-store'); expect(a.headers['X-Content-Type-Options']).toBe('nosniff')
  })
  test('fails closed on oversize or size-mismatched objects and on a generation that differs from the recorded version', async () => {
    for (const over of [{ size: String(3 * 1024 * 1024 + 1) }, { size: '0' }, { size: 'abc' }, { size: undefined }]) {
      world.objects[P1] = profileMeta('dog_1', 'u1', over)
      expect((await get(profileHandler, { passportId: 'QR-RUBY' })).code).toBe(404)
    }
    world.objects[P1] = profileMeta('dog_1', 'u1')
    world.dogs[0].data.profilePhotoVersion = '12'
    expect((await get(profileHandler, { passportId: 'QR-RUBY' })).code).toBe(404)
    expect(world.downloads).toEqual([])
  })
  test('denies: unknown passport, no photo, cross-dog locator, non-profile path, and forged/mismatched object metadata', async () => {
    world.dogs.push({ id: 'dog_3', data: { passportId: 'QR-NONE' } })
    expect((await get(profileHandler, { passportId: 'QR-MISSING' })).code).toBe(404)
    expect((await get(profileHandler, { passportId: 'QR-NONE' })).code).toBe(404)
    world.dogs[0].data.profilePhotoPath = P2                              // another dog's object
    expect((await get(profileHandler, { passportId: 'QR-RUBY' })).code).toBe(404)
    for (const bad of ['dogs/u1/dog_1/notes/11111111-aaaa-bbbb-cccc-222222222222.jpg', 'dogs/u1/dog_1/profile.jpg', 'dogs/u1/dog_1/profile/../x.jpg', 'landing-media/hero/published/11111111-aaaa-bbbb-cccc-222222222222.jpg', '/dogs/u1/dog_1/profile/11111111-aaaa-bbbb-cccc-222222222222.jpg']) {
      world.dogs[0].data.profilePhotoPath = bad
      expect((await get(profileHandler, { passportId: 'QR-RUBY' })).code).toBe(404)
    }
    world.dogs[0].data.profilePhotoPath = P1
    for (const over of [{ metadata: {} }, { metadata: { idogsMedia: 'dog-profile', dogId: 'dog_9', uploaderUid: 'u1' } }, { metadata: { idogsMedia: 'dog-profile', dogId: 'dog_1', uploaderUid: 'u2' } }, { metadata: { idogsMedia: 'note', dogId: 'dog_1', uploaderUid: 'u1' } }, { contentType: 'image/png' }, { contentType: 'text/html' }, { generation: 'abc' }]) {
      world.objects[P1] = profileMeta('dog_1', 'u1', over)
      expect((await get(profileHandler, { passportId: 'QR-RUBY' })).code).toBe(404)
    }
    delete world.objects[P1]                                              // object deleted
    expect((await get(profileHandler, { passportId: 'QR-RUBY' })).code).toBe(404)
    expect(world.signed).toEqual([])
  })
  test('is keyed by passportId only: a dogId (or malformed id) never triggers a lookup', async () => {
    for (const q of [{ dogId: 'dog_1' }, {}, { passportId: ['QR-RUBY', 'QR-OTHER'] }, { passportId: 'a/b' }, { passportId: 'x'.repeat(129) }]) {
      expect((await get(profileHandler, q)).code).toBe(400)
    }
    expect(world.queries).toBe(0); expect(world.signed).toEqual([])
    expect((await get(profileHandler, { passportId: 'QR-RUBY' }, 'POST')).code).toBe(401)
    expect(world.queries).toBe(0); expect(world.signed).toEqual([])
  })
})

describe('owner / transfer claim avatar', () => {
  test('claim check returns the stable same-origin route (no signed URL) for the claimant; legacy-only dogs keep their stored URL', async () => {
    world.dogs = [
      { id: 'dog_1', data: { name: 'Ruby', breed: 'Poodle', buyerEmail: 'b@example.test', status: 'transferred', passportId: 'QR-RUBY', profilePhotoPath: P1, profilePhotoVersion: '11', profilePhoto: 'https://storage.googleapis.com/b/legacy.jpg' } },
      { id: 'dog_4', data: { name: 'Old', breed: 'Pug', buyerEmail: 'b@example.test', status: 'transferred', passportId: 'QR-OLD', profilePhoto: 'https://storage.googleapis.com/b/old.jpg' } },
    ]
    world.objects[P1] = profileMeta('dog_1', 'u1')
    const res = await post(claimHandler, { action: 'check' })
    expect(res.code).toBe(200)
    const byId = Object.fromEntries(res.body.dogs.map(d => [d.id, d.profilePhoto]))
    expect(byId.dog_1).toBe('/api/dog-profile-photo?passportId=QR-RUBY&v=11')
    expect(world.signed).toEqual([]); expect(world.downloads).toEqual([])
    expect(Object.fromEntries(res.body.dogs.map(d => [d.id, d.hasPrivatePhoto]))).toEqual({ dog_1: true, dog_4: false })
    expect(byId.dog_4).toBe('https://storage.googleapis.com/b/old.jpg')
    expect(res.headers['Cache-Control']).toBe('private, no-store')
    expect(JSON.stringify(res.body)).not.toMatch(/profilePhotoPath/)
  })
  test('claim check on a dog without a usable Passport ID exposes no private locator or URL (legacy URL or null)', async () => {
    world.dogs = [{ id: 'dog_1', data: { name: 'Ruby', breed: 'Poodle', buyerEmail: 'b@example.test', status: 'transferred', profilePhotoPath: P1 } }]
    world.objects[P1] = profileMeta('dog_1', 'u1')
    const res = await post(claimHandler, { action: 'check' })
    expect(res.body.dogs[0].profilePhoto).toBeNull()
    expect(res.body.dogs[0].hasPrivatePhoto).toBe(true)       // the app then fetches via the bearer dogId route
    expect(JSON.stringify(res.body)).not.toMatch(/dogs\/u1|sig=|X-Goog|signed\.example|profilePhotoPath/)
    // That bearer route re-derives the SAME entitlement (verified email, still 'transferred') with no Passport ID.
    world.docs['dogs/dog_1'] = { ...world.dogs[0].data }
    const photo = await post(profileHandler, { dogId: 'dog_1' })
    expect(photo.code).toBe(200); expect(photo.raw).toHaveLength(100); expect(photo.headers['Content-Type']).toBe('image/jpeg')
    expect(photo.headers['Cache-Control']).toBe('private, no-store'); expect(photo.headers.Location).toBeUndefined()
    for (const over of [{ buyerEmail: 'someone-else@example.test' }, { status: 'active' }, { buyerEmail: undefined }]) {
      world.docs['dogs/dog_1'] = { ...world.dogs[0].data, ...over }
      expect((await post(profileHandler, { dogId: 'dog_1' })).code).toBe(404)
    }
    expect(world.downloads).toHaveLength(1)
    world.dogs[0].data.buyerEmail = 'someone-else@example.test'
    expect((await post(claimHandler, { action: 'check' })).body.dogs).toEqual([])
  })
  test('the owner UI helper resolves the same route (and legacy fallback) from the dog document', () => {
    expect(dogProfilePhotoSrc({ passportId: 'QR-RUBY', profilePhotoPath: P1, profilePhotoVersion: '11' })).toBe('/api/dog-profile-photo?passportId=QR-RUBY&v=11')
    expect(dogProfilePhotoSrc({ passportId: 'QR-RUBY', profilePhotoPath: P1 })).toBe('/api/dog-profile-photo?passportId=QR-RUBY')
    expect(dogProfilePhotoSrc({ passportId: 'QR-OLD', profilePhoto: ' https://storage.googleapis.com/b/old.jpg ' })).toBe('https://storage.googleapis.com/b/old.jpg')
    expect(dogProfilePhotoSrc({ passportId: 'bad id!', profilePhotoPath: P1 })).toBe('')
    expect(dogProfilePhotoSrc(undefined)).toBe('')
  })
})

describe('owner display without a Passport ID (authenticated grant)', () => {
  beforeEach(() => { world.objects[P1] = profileMeta('dog_1', 'u1') })
  const seed = over => { world.docs['dogs/dog_1'] = { name: 'Ruby', profilePhotoPath: P1, ...over } }
  test('current owner and breeder of record get pinned same-origin bytes, no-store, no Passport ID needed; nothing is persisted', async () => {
    for (const who of [{ currentOwnerId: 'buyer', tenantId: 'breeder' }, { tenantId: 'buyer' }]) {
      seed(who)
      const res = await post(profileHandler, { dogId: 'dog_1' })
      expect(res.code).toBe(200); expect(res.raw).toHaveLength(100); expect(res.body).toBeUndefined()
      expect(res.headers['Content-Type']).toBe('image/jpeg')
      expect(res.headers['Cache-Control']).toBe('private, no-store')
      expect(res.headers['CDN-Cache-Control']).toBe('no-store'); expect(res.headers['Vercel-CDN-Cache-Control']).toBe('no-store')
    }
    expect(world.downloads[0]).toEqual({ path: P1, generation: '11' })
    expect(world.signed).toEqual([])
    expect(JSON.stringify(world.docs)).not.toMatch(/sig=|X-Goog|signed\.example/)
  })
  test('transfer claimant (verified email, still transferred) is allowed; others, other dogs and ownership moves are denied without leaking a link', async () => {
    seed({ currentOwnerId: 'breeder', tenantId: 'breeder', status: 'transferred', buyerEmail: 'b@example.test' })
    expect((await post(profileHandler, { dogId: 'dog_1' })).code).toBe(200)
    seed({ currentOwnerId: 'breeder', tenantId: 'breeder', status: 'active', buyerEmail: 'b@example.test' })   // claim no longer pending
    world.signed = []
    const denied = await post(profileHandler, { dogId: 'dog_1' })
    expect(denied.code).toBe(404); expect(JSON.stringify(denied.body)).not.toMatch(/https?:|sig=/)
    seed({ currentOwnerId: 'other', tenantId: 'other' })
    expect((await post(profileHandler, { dogId: 'dog_1' })).code).toBe(404)
    expect((await post(profileHandler, { dogId: 'missing' })).code).toBe(404)
    expect((await post(profileHandler, { dogId: '../x' })).code).toBe(400)
    expect(world.signed).toEqual([]); expect(world.downloads).toHaveLength(1)
  })
  test('owner grant still requires object metadata + generation to match, and a bearer token', async () => {
    seed({ currentOwnerId: 'buyer' })
    for (const over of [{ metadata: { idogsMedia: 'dog-profile', dogId: 'dog_9', uploaderUid: 'u1' } }, { contentType: 'image/png' }, { generation: 'abc' }]) {
      world.objects[P1] = profileMeta('dog_1', 'u1', over)
      expect((await post(profileHandler, { dogId: 'dog_1' })).code).toBe(404)
    }
    delete world.objects[P1]
    expect((await post(profileHandler, { dogId: 'dog_1' })).code).toBe(404)
    const res = makeRes(); await profileHandler({ method: 'POST', body: { dogId: 'dog_1' }, headers: {} }, res)
    expect(res.code).toBe(401); expect(world.signed).toEqual([])
  })
})

describe('cache semantics and eligibility', () => {
  test('profile bytes and landing redirects are no-store incl. CDN override; the landing object cache is short and private', async () => {
    world.dogs = [{ id: 'dog_1', data: { passportId: 'QR-RUBY', profilePhotoPath: P1 } }]
    world.objects[P1] = profileMeta('dog_1', 'u1')
    const a = await get(profileHandler, { passportId: 'QR-RUBY' })
    expect(a.headers['Cache-Control']).toBe('private, no-store')
    expect(a.headers['CDN-Cache-Control']).toBe('no-store'); expect(a.headers['Vercel-CDN-Cache-Control']).toBe('no-store')
    world.docs['landingMediaDrafts/hero'] = { slotId: 'hero', kind: 'image', path: 'landing-media/hero/drafts/d1.jpg', contentType: 'image/jpeg', filename: 'a.jpg', sizeBytes: 10 }
    world.objects['landing-media/hero/drafts/d1.jpg'] = { generation: '1', contentType: 'image/jpeg', metadata: {} }
    await post(manageHandler, { action: 'publish', slotId: 'hero' })
    const l = await get(landingHandler, { slotId: 'hero' })
    expect(l.headers['Cache-Control']).toBe('private, no-store'); expect(l.headers['CDN-Cache-Control']).toBe('no-store')
    world.signed.forEach(s => expect(s.expires - Date.now()).toBeLessThanOrEqual(120_000))
    expect(code('api/_lib/public-media-delivery.js')).toMatch(/OBJECT_CACHE_CONTROL = 'private, max-age=60'/)
  })
  test('every fresh request re-checks eligibility: bytes only while the Passport still resolves', async () => {
    world.dogs = [{ id: 'dog_1', data: { passportId: 'QR-RUBY', profilePhotoPath: P1 } }]
    world.objects[P1] = profileMeta('dog_1', 'u1')
    expect((await get(profileHandler, { passportId: 'QR-RUBY' })).code).toBe(200)
    expect((await get(profileHandler, { passportId: 'QR-RUBY' })).code).toBe(200)   // rechecked each time
    expect(world.downloads).toHaveLength(2)
    world.dogs = []                                                                  // Passport no longer resolvable
    expect((await get(profileHandler, { passportId: 'QR-RUBY' })).code).toBe(404)
    expect(world.downloads).toHaveLength(2)
  })
  test('the public photo route and api/passport.js share one resolver', () => {
    expect(code('api/passport.js')).toMatch(/resolvePublicPassportDog/)
    expect(code('api/dog-profile-photo.js')).toMatch(/resolvePublicPassportDog/)
  })
})

describe('landing media: publish / replace / unpublish', () => {
  const draftPath = 'landing-media/hero/drafts/d1.jpg'
  const seedDraft = () => {
    world.docs['landingMediaDrafts/hero'] = { slotId: 'hero', kind: 'image', path: draftPath, contentType: 'image/jpeg', filename: 'a.jpg', sizeBytes: 10 }
    world.objects[draftPath] = { generation: '1', contentType: 'image/jpeg', metadata: {} }
  }
  test('publish copies PRIVATE (no public ACL), persists no signed/googleapis URL, and serving works only after publication', async () => {
    seedDraft()
    expect((await get(landingHandler, { slotId: 'hero' })).code).toBe(404)   // draft is never served
    const res = await post(manageHandler, { action: 'publish', slotId: 'hero' })
    expect(res.code).toBe(200)
    const rec = world.docs['landingMediaPublished/hero']
    expect(rec.path).toMatch(/^landing-media\/hero\/published\/[0-9a-f-]{36}\.jpg$/)
    expect(rec).toMatchObject({ delivery: 'private-signed', url: `/api/published-landing-media?slotId=hero&v=${rec.generation}` })
    expect(JSON.stringify(rec)).not.toMatch(/googleapis|sig=|X-Goog|token=/)
    expect(world.copies[0].o).toMatchObject({ predefinedAcl: 'private' })
    expect(world.objects[rec.path].metadata).toEqual({ idogsMedia: 'landing-published', slotId: 'hero' })
    expect(world.docs['landingMediaDrafts/hero']).toBeUndefined()
    const served = await get(landingHandler, { slotId: 'hero' })
    expect(served.code).toBe(302); expect(served.headers.Location).toContain(rec.path)
    expect(world.signed[0]).toMatchObject({ path: rec.path, generation: rec.generation, responseType: 'image/jpeg' })
  })
  test('replace swaps the served object and removes the previous one only after commit; legacy public records are still replaceable', async () => {
    world.docs['landingMediaPublished/hero'] = { slotId: 'hero', kind: 'image', url: 'https://storage.googleapis.com/test-bucket/landing-media/hero/published/old.jpg', path: 'landing-media/hero/published/old.jpg', contentType: 'image/jpeg' }
    world.objects['landing-media/hero/published/old.jpg'] = { generation: '9', contentType: 'image/jpeg', metadata: {} }
    expect((await get(landingHandler, { slotId: 'hero' })).code).toBe(404)   // legacy record is not served by the private route
    seedDraft()
    expect((await post(manageHandler, { action: 'publish', slotId: 'hero' })).code).toBe(200)
    expect(world.deleted).toContain('landing-media/hero/published/old.jpg')
    expect(world.docs['landingMediaPublished/hero'].path).not.toContain('old.jpg')
    expect((await get(landingHandler, { slotId: 'hero' })).code).toBe(302)
  })
  test('a failed copy/pin leaves the live published media untouched and removes the half-made private copy', async () => {
    seedDraft()
    await post(manageHandler, { action: 'publish', slotId: 'hero' })
    const before = { ...world.docs['landingMediaPublished/hero'] }
    seedDraft(); world.failCopy = true; world.deleted = []
    expect((await post(manageHandler, { action: 'publish', slotId: 'hero' })).code).toBe(500)
    expect(world.docs['landingMediaPublished/hero']).toEqual(before)
    expect(world.deleted).not.toContain(before.path)
    expect((await get(landingHandler, { slotId: 'hero' })).code).toBe(302)
  })
  test('unpublish stops serving on the very next request', async () => {
    seedDraft()
    await post(manageHandler, { action: 'publish', slotId: 'hero' })
    expect((await post(manageHandler, { action: 'remove', slotId: 'hero' })).code).toBe(200)
    expect((await get(landingHandler, { slotId: 'hero' })).code).toBe(404)
  })
  test('denies draft paths, other-slot paths, forged/mismatched metadata and generation drift; only fixed slots are accepted', async () => {
    seedDraft()
    await post(manageHandler, { action: 'publish', slotId: 'hero' })
    const rec = world.docs['landingMediaPublished/hero']
    const obj = world.objects[rec.path]
    world.signed = []
    for (const path of [draftPath, rec.path.replace('/hero/', '/dog-profile/'), 'dogs/u1/dog_1/profile/11111111-aaaa-bbbb-cccc-222222222222.jpg', '../x']) {
      world.docs['landingMediaPublished/hero'] = { ...rec, path }
      world.objects[path] = world.objects[path] || { ...obj }
      expect((await get(landingHandler, { slotId: 'hero' })).code).toBe(404)
    }
    world.docs['landingMediaPublished/hero'] = rec
    for (const over of [{ generation: '999' }, { contentType: 'image/png' }, { metadata: {} }, { metadata: { idogsMedia: 'landing-published', slotId: 'puppy-showcase' } }]) {
      world.objects[rec.path] = { ...obj, ...over }
      expect((await get(landingHandler, { slotId: 'hero' })).code).toBe(404)
    }
    for (const slotId of ['../hero', 'hero-fake', undefined, ['hero']]) expect((await get(landingHandler, { slotId })).code).toBe(404)
    expect(world.signed).toEqual([])
  })
})

describe('no-store on every outcome (request entry)', () => {
  const noStore = res => {
    expect(res.headers['Cache-Control']).toBe('private, no-store')
    expect(res.headers['CDN-Cache-Control']).toBe('no-store'); expect(res.headers['Vercel-CDN-Cache-Control']).toBe('no-store')
  }
  test('profile photo: 405, 400, 401, 404 and 200 (owner and Passport) are all no-store; never a Location header', async () => {
    world.dogs = [{ id: 'dog_1', data: { passportId: 'QR-RUBY', profilePhotoPath: P1 } }]
    world.objects[P1] = profileMeta('dog_1', 'u1')
    world.docs['dogs/dog_1'] = { currentOwnerId: 'buyer', profilePhotoPath: P1 }
    const noAuth = makeRes(); await profileHandler({ method: 'POST', body: { dogId: 'dog_1' }, headers: {} }, noAuth)
    const results = [
      await get(profileHandler, {}, 'DELETE'), await get(profileHandler, {}), noAuth,
      await post(profileHandler, { dogId: '../x' }), await get(profileHandler, { passportId: 'QR-MISSING' }),
      await post(profileHandler, { dogId: 'dog_1' }), await get(profileHandler, { passportId: 'QR-RUBY' }),
    ]
    expect(results.map(r => r.code)).toEqual([405, 400, 401, 400, 404, 200, 200])
    results.forEach(noStore)
    results.forEach(r => expect(r.headers.Location).toBeUndefined())
  })
  test('landing media: 405, 404 and 302 are all no-store', async () => {
    world.docs['landingMediaDrafts/hero'] = { slotId: 'hero', kind: 'image', path: 'landing-media/hero/drafts/d1.jpg', contentType: 'image/jpeg', filename: 'a.jpg', sizeBytes: 10 }
    world.objects['landing-media/hero/drafts/d1.jpg'] = { generation: '1', contentType: 'image/jpeg', metadata: {} }
    await post(manageHandler, { action: 'publish', slotId: 'hero' })
    const results = [await get(landingHandler, { slotId: 'hero' }, 'POST'), await get(landingHandler, { slotId: 'nope' }), await get(landingHandler, { slotId: 'hero' })]
    expect(results.map(r => r.code)).toEqual([405, 404, 302])
    results.forEach(noStore)
  })
  test('both handlers apply the no-store headers before the first early return', () => {
    for (const f of ['api/dog-profile-photo.js', 'api/published-landing-media.js']) {
      const src = code(f)
      const entry = src.slice(src.indexOf('export default async function handler'))
      expect(entry.indexOf('applyDeliveryHeaders(res, REDIRECT_CACHE_CONTROL)')).toBeGreaterThan(-1)
      expect(entry.indexOf('applyDeliveryHeaders(res, REDIRECT_CACHE_CONTROL)')).toBeLessThan(entry.indexOf('return res.status'))
    }
  })
})

describe('owner UI uses the authenticated dogId grant, not the Passport route', () => {
  test('hook is gated on a signed-in user + private photo (not on passportId), keyed per uid, with stale-result isolation, blob URL cleanup and no retry loop', () => {
    const src = code('src/lib/dogProfileMedia.ts')
    expect(src).toMatch(/needsGrant = Boolean\(dogId && dog\?\.profilePhotoPath && user\)/)
    expect(src).not.toMatch(/needsGrant[^\n]*passportRoute/)
    expect(src).toMatch(/const key = `\$\{uid \?\? ''\}:/)
    expect(src).toMatch(/result\.key === key/)
    expect(src).toMatch(/if \(!live\) return/)
    expect(src).toMatch(/URL\.createObjectURL\(blob\)/)
    expect(src).toMatch(/URL\.revokeObjectURL\(objectUrl\)/)
    expect(src).not.toMatch(/grants|GRANT_REUSE|new Map|sessionStorage|localStorage|caches\./)   // no Blob reuse anywhere
    expect(src).toMatch(/useClaimantProfilePhotoSrc/)
    expect(src).not.toMatch(/setInterval|setTimeout/)
  })
  test('each owner fetch is fresh (never reused across calls, users or remounts), bearer + dogId only, bounded image blobs only', async () => {
    const calls = []
    const reply = (type, size, ok = true) => ({ ok, blob: async () => new Blob([new Uint8Array(size)], { type }) })
    let next = reply('image/jpeg', 10)
    vi.stubGlobal('fetch', async (url, init) => { calls.push({ url, init }); return next })
    try {
      const a = await fetchOwnerProfilePhotoBlob(async () => 'tok-a', 'dog_1')
      const b = await fetchOwnerProfilePhotoBlob(async () => 'tok-a', 'dog_1')
      const c = await fetchOwnerProfilePhotoBlob(async () => 'tok-b', 'dog_1')
      expect(calls).toHaveLength(3)                                   // no cache, even for same user + dog
      expect(a).not.toBe(b); expect(b).not.toBe(c)
      expect(calls.map(x => x.init.headers.Authorization)).toEqual(['Bearer tok-a', 'Bearer tok-a', 'Bearer tok-b'])
      expect(calls[0]).toMatchObject({ url: '/api/dog-profile-photo', init: { method: 'POST', body: JSON.stringify({ dogId: 'dog_1' }) } })
      for (const bad of [reply('text/html', 10), reply('image/jpeg', 0), reply('image/jpeg', 3 * 1024 * 1024 + 1), reply('image/jpeg', 10, false)]) {
        next = bad
        expect(await fetchOwnerProfilePhotoBlob(async () => 't', 'dog_1')).toBeNull()
      }
      expect(await fetchOwnerProfilePhotoBlob(async () => { throw new Error('no token') }, 'dog_1')).toBeNull()
    } finally { vi.unstubAllGlobals() }
  })
  test('the hook is bound to one identity: a changed user fails the token fetch, and the blob URL is revoked on cleanup and key change', () => {
    const src = code('src/lib/dogProfileMedia.ts')
    expect(src).toMatch(/current\.uid !== uid\) throw new Error\('identity changed'\)/)
    expect(src).toMatch(/URL\.revokeObjectURL\(objectUrl\)/)
    expect(src).toMatch(/\[enabled, uid, dogId, version, key\]/)
  })
  test('the Claim Dogs page shows the verified claimant thumbnail through the scoped hook, not a raw URL', () => {
    const page = code('src/pages/ClaimDogPage.tsx')
    expect(page).toMatch(/useClaimantProfilePhotoSrc\(dog, user\)/)
    expect(page).not.toMatch(/url\(\$\{dog\.profilePhoto\}\)/)
  })
})

describe('boundaries', () => {
  test('no public ACL is granted anywhere in the profile or landing publish flows, and no handler persists a signed URL', () => {
    for (const f of ['api/upload.js', 'api/manage-landing-media.js', 'api/dog-profile-photo.js', 'api/published-landing-media.js', 'api/_lib/public-media-delivery.js']) {
      expect(code(f)).not.toMatch(/makePublic|allUsers|publicStorageUrl|predefinedAcl:\s*'publicRead'/)
    }
    expect(code('api/upload.js')).not.toMatch(/storage\.googleapis|fileUrl/)
  })
  test('Showcase (public) never exposes the automatic profile photo, only curated published ids', () => {
    const showcase = code('api/showcase-public.js') + code('api/showcase-media.js')
    expect(showcase).not.toMatch(/profilePhoto/)
    expect(code('api/showcase-public.js')).toMatch(/publishedPhotoIds/)
  })
  test('Timeline requires private writes and no Showcase media path is reused for profile photos', () => {
    const upload = code('api/upload.js')
    expect(upload).toContain('await createPrivateNotePhoto(')
    expect(upload).toContain('res.status(426)')
    expect(upload).not.toMatch(/makePublic|publicRead/)
    expect(code('src/components/ui/PhotoUpload.tsx')).toContain('JSON.stringify({ privateProfileBase64: base64, mediaType, dogId })')
    const signup = code('src/hooks/useAuth.tsx').split('async function signup(')[1]
    expect(signup).toMatch(/assertClientDelivery\(\)\s+const .*await createUserWithEmailAndPassword/)
    expect(code('api/_lib/public-media-delivery.js')).not.toMatch(/showcase|puppies\/|litters\//i)
  })
  test('only the two intended mutation points create objects; delivery endpoints never write or sign arbitrary client paths', () => {
    for (const f of ['api/dog-profile-photo.js', 'api/published-landing-media.js']) {
      const src = code(f)
      expect(src).not.toMatch(/req\.(body|query)\??\.(path|bucket|generation|url)|\.save\(|\.delete\(|\.copy\(|\.set\(|\.update\(/)
    }
  })
  test('legacy client record compatibility: landingMedia.ts keeps legacy URLs and rebuilds the route only for private-delivery records', () => {
    const src = code('src/lib/landingMedia.ts')
    expect(src).toMatch(/data\.delivery === 'private-signed'/)
    expect(src).toMatch(/return data\s*\n/)
  })
})
