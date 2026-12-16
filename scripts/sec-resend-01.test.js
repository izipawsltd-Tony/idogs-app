import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reserve, createSendEmailHandler, REMINDERS_ACTION_URL, TRANSFER_EMAIL_ACTION_URL, TRANSFER_EMAIL_ACTION_LABEL } from '../api/_lib/send-email-handler.js'
import { SUPER_ADMIN_EMAILS } from '../api/_lib/admin-access.js'
import { buildTransferEmailMessage } from '../src/lib/transferEmailCopy'
import { readFileSync } from 'node:fs'
import { sendTransferEmail } from '../src/lib/email'

vi.mock('firebase/auth', () => ({
  getAuth: () => ({ currentUser: { getIdToken: async () => 'fixture' } }),
}))
vi.mock('../src/lib/outboundDeliveryPolicy', () => ({ assertClientDelivery: vi.fn() }))

const user = { uid: 'owner', email: 'owner@example.invalid', email_verified: true, name: 'Owner' }
const dog = { id:'dog', name:'<QA>', breed:'test', buyerEmail:'buyer@example.invalid',
  buyerName:'<Buyer>', previousOwnerId:user.uid, transferStatus:'pendingClaim',
  status:'transferred', transferredAt:'2026-12-15T00:00:00Z' }
const transfer = { kind:'transfer', dogId:dog.id }
const promo = { kind:'survey_promo', responseId:'response' }
const digest = { kind:'reminder_digest', date:'today', reminders:'<item>' }
const cron = { to_email:'cron@example.invalid', subject:'hello', message:'<p>reminder</p>' }
let deps
beforeEach(() => {
  for (const [key,value] of Object.entries({ VERCEL_ENV:'production', VERCEL_TARGET_ENV:'production',
    APP_URL:'https://idogs.com.au', FIREBASE_PROJECT_ID:'idogs-app',
    IDOGS_MAIL_MODE:'enabled', IDOGS_MAIL_FLOWS:'transfer,promo,cron,digest',
    RESEND_API_KEY:'re_test_fixture_only', CRON_SECRET:'fixture-only' })) vi.stubEnv(key,value)
  deps = {
    verifyIdToken:vi.fn().mockResolvedValue(user),
    getDog:vi.fn().mockResolvedValue(dog), findDogs:vi.fn().mockResolvedValue([dog]),
    getSurvey:vi.fn().mockResolvedValue({ name:'<Survey>', email:'survey@example.invalid', status:'pending' }),
    markSent:vi.fn(), reserve:vi.fn().mockResolvedValue(true),
    sendEmail:vi.fn().mockResolvedValue({ ok:true, id:'synthetic' }),
  }
})
afterEach(() => vi.unstubAllEnvs())

async function run(body, headers={authorization:'Bearer fixture'},method='POST') {
  const res = { status(code){ this.code=code; return this }, json(data){ this.data=data } }
  await createSendEmailHandler(deps)({ method,headers,body },res)
  return res
}
it('rejects untrusted mail and invalid auth without transport', async () => {
  expect((await run(transfer,{},'GET')).code).toBe(405)
  expect((await run(transfer,{})).code).toBe(401)
  expect((await run(cron)).code).toBe(403)
  deps.verifyIdToken.mockRejectedValue(new Error('invalid'))
  expect((await run(transfer)).code).toBe(401)
  expect(deps.sendEmail).not.toHaveBeenCalled()
})
it('fails closed on staging, missing credential and limiter faults', async () => {
  vi.stubEnv('VERCEL_ENV','preview')
  expect((await run(transfer)).code).toBe(503)
  vi.stubEnv('VERCEL_ENV','production')
  vi.stubEnv('RESEND_API_KEY',' ')
  expect((await run(transfer)).code).toBe(503)
  expect(deps.getDog).not.toHaveBeenCalled()
  vi.stubEnv('RESEND_API_KEY','re_test_fixture_only')
  deps.reserve.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('offline'))
  expect((await run(transfer)).code).toBe(429)
  expect((await run(transfer)).code).toBe(503)
  expect(deps.sendEmail).not.toHaveBeenCalled()
})
it('binds transfers to a unique pending record and escapes server data', async () => {
  expect((await run({...transfer,dogId:'a/b'})).code).toBe(400)
  for(const change of [{previousOwnerId:'other'},{transferStatus:'claimed'},{buyerEmail:'a@example.invalid,b@example.invalid'}]){
    deps.getDog.mockResolvedValueOnce({...dog,...change})
    expect((await run(transfer)).code).toBe(403)
  }
  expect(deps.sendEmail).not.toHaveBeenCalled()
  expect((await run({...transfer,...cron,action_url:'https://other.invalid'})).code).toBe(200)
  const [mail,key]=deps.sendEmail.mock.calls[0]
  expect(mail.to).toEqual([dog.buyerEmail])
  expect(mail.html).toContain('&lt;QA&gt;')
  expect(mail.html).not.toContain('other.invalid')
  expect(key).toMatch(/^transfer\//)
})
it('recognizes legacy native copy and callers without dogId but rejects ambiguity',async()=>{
  const old = {to_email:dog.buyerEmail,action_url:TRANSFER_EMAIL_ACTION_URL,action_label:TRANSFER_EMAIL_ACTION_LABEL,
    message:buildTransferEmailMessage({breederName:'Owner',dogName:dog.name,breed:dog.breed})}
  expect((await run(old)).code).toBe(200)
  expect((await run({kind:'transfer',dogName:dog.name,breed:dog.breed,buyerEmail:dog.buyerEmail})).code).toBe(200)
  expect((await run({...old,to_email:cron.to_email})).code).toBe(403)
  deps.findDogs.mockResolvedValue([dog,dog])
  expect((await run(old)).code).toBe(403)
  expect(deps.sendEmail).toHaveBeenCalledTimes(2)
})
it('both transfer pages pass the same record ID to the notification as to the ownership update', () => {
  for (const [page, expected] of [['DogDetailPage', 'dogId'], ['LittersPage', 'transferPuppy.id']]) {
    const source = readFileSync('src/pages/' + page + '.tsx', 'utf8')
    const update = source.match(/await\s+transferDogOwnership\(\s*([\w.]+)\s*,/)
    const notify = source.match(/await\s+sendTransferEmail\(\s*\{([^}]+)\}/)
    expect(update?.[1]).toBe(expected)
    expect(notify?.index).toBeGreaterThan(update.index)
    const field = notify[1].match(/(?:^|,)\s*dogId(?:\s*:\s*([\w.]+))?\s*,/)
    expect(field).not.toBeNull()
    expect(field[1] ?? 'dogId').toBe(update[1])
  }
})

it('selects each pending transfer by ID despite identical buyer, name and breed', async () => {
  const twins = [dog, { ...dog, id: 'sibling', buyerName: 'Second recipient' }]
  deps.findDogs.mockResolvedValue(twins)
  deps.getDog.mockImplementation(async id => twins.find(d => d.id === id))
  const transport = vi.fn(async (url, options) => {
    expect(url).toBe('/api/send-email')
    const result = await run(JSON.parse(options.body))
    return { ok: result.code === 200, json: async () => result.data }
  })
  vi.stubGlobal('fetch', transport)
  try {
    for (const record of twins) {
      await sendTransferEmail({ dogId: record.id, buyerEmail: dog.buyerEmail, dogName: dog.name,
        breed: dog.breed, buyerName: 'Ignored', breederName: 'Ignored' })
      expect(JSON.parse(transport.mock.calls.at(-1)[1].body)).toEqual({ kind: 'transfer', dogId: record.id })
      expect(deps.getDog).toHaveBeenLastCalledWith(record.id)
    }
    expect(deps.findDogs).not.toHaveBeenCalled()
    const [first, second] = deps.sendEmail.mock.calls
    expect(first[1]).not.toBe(second[1])
    expect(second[0].html).toContain('Second recipient')
    expect(second[0].to).toEqual([dog.buyerEmail])
    deps.getDog.mockResolvedValueOnce({ ...dog, previousOwnerId: 'other' })
    expect((await run(transfer)).code).toBe(403)
    expect((await run({ kind: 'transfer', buyerEmail: dog.buyerEmail, dogName: dog.name, breed: dog.breed })).code).toBe(403)
    expect(deps.sendEmail).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('delivers current and legacy digests only to verified self',async()=>{
  expect((await run({...digest,to_email:cron.to_email})).code).toBe(200)
  expect((await run({...cron,action_url:REMINDERS_ACTION_URL,subject:'iDogs — Upcoming reminders for today',
    message:'You have upcoming reminders:\n\n<item>'})).code).toBe(200)
  for(const [mail] of deps.sendEmail.mock.calls){
    expect(mail.to).toEqual([user.email])
    expect(mail.html).toContain('&lt;item&gt;')
  }
  deps.verifyIdToken.mockResolvedValue({...user,email_verified:false})
  expect((await run(digest)).code).toBe(403)
  expect(deps.sendEmail).toHaveBeenCalledTimes(2)
})
it('keeps trusted reminders separate from user mail',async()=>{
  const headers={'x-cron-secret':'fixture-only'}
  expect((await run(cron,{'x-cron-secret':'wrong'})).code).toBe(401)
  expect((await run(cron,headers)).code).toBe(200)
  vi.stubEnv('CRON_SECRET','')
  expect((await run(cron,headers)).code).toBe(401)
  expect(deps.sendEmail).toHaveBeenCalledTimes(1)
  expect(deps.sendEmail.mock.calls[0][0].html).toContain(cron.message)
})
it('allows only the verified survey administrator and a response ID',async()=>{
  expect((await run(promo)).code).toBe(403)
  const admin={...user,email:SUPER_ADMIN_EMAILS[0]}
  deps.verifyIdToken.mockResolvedValueOnce({...admin,email_verified:false}).mockResolvedValue(admin)
  expect((await run(promo)).code).toBe(403)
  expect((await run({...promo,to:cron.to_email})).code).toBe(400)
  expect(deps.getSurvey).not.toHaveBeenCalled()
  deps.getSurvey.mockResolvedValueOnce({status:'code_sent',email:user.email})
  expect((await run(promo)).code).toBe(403)
  expect(deps.sendEmail).not.toHaveBeenCalled()
  const result=await run(promo)
  expect(result.code).toBe(200)
  expect(deps.markSent).toHaveBeenCalledWith(promo.responseId,'EARLYBREEDER3M')
  const [mail,key]=deps.sendEmail.mock.calls[0]
  expect(mail.to).toEqual(['survey@example.invalid'])
  expect(mail.html).toContain('&lt;Survey&gt;')
  expect(key).toBe('survey/response')
})
it('never marks failed promo deliveries sent or exposes upstream errors',async()=>{
  deps.verifyIdToken.mockResolvedValue({...user,email:SUPER_ADMIN_EMAILS[0]})
  deps.sendEmail.mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:true}).mockRejectedValueOnce(new Error('private'))
  for(const code of [502,502,503]){
    const result=await run(promo)
    expect(result.code).toBe(code)
    expect(result.data.success).toBe(false)
    expect(JSON.stringify(result.data)).not.toContain('private')
  }
  expect(deps.markSent).not.toHaveBeenCalled()
  deps.markSent.mockRejectedValueOnce(new Error('offline'))
  expect((await run(promo)).data.success).toBe(false)
})

it('enforces independent rolling account and destination budgets transactionally', async () => {
  const store = new Map()
  const tx = {
    getAll: async (...keys) => keys.map(k => ({ exists:store.has(k), data:()=>store.get(k) })),
    set: (key,entry) => store.set(key,entry),
  }
  const db = { collection:()=>({doc:id=>id}), runTransaction:fn=>fn(tx) }
  for (let i=0;i<3;i++) expect(await reserve(db,'u'+i,'shared')).toBe(true)
  expect(await reserve(db,'other','shared')).toBe(false)
  for (let i=0;i<10;i++) expect(await reserve(db,'same','r'+i)).toBe(true)
  expect(await reserve(db,'same','new')).toBe(false)
  store.set('user-same',{recent:[Date.now()-61000]})
  expect(await reserve(db,'same','new')).toBe(true)
  store.set('user-same',{recent:[null]})
  await expect(reserve(db,'same','new')).rejects.toThrow()
  deps.reserve.mockResolvedValue({allowed:false})
  expect((await run(transfer)).code).toBe(429)
  expect(deps.sendEmail).not.toHaveBeenCalled()
})

// Exercise the real route guards with synthetic identities and no provider access.
import resetHandler from '../api/super-admin/users/[uid]/password-reset.js'
import verifyHandler from '../api/super-admin/users/[uid]/verification-email.js'

const adminMocks = vi.hoisted(() => ({
  verify: vi.fn(),
  read: vi.fn(),
  reserve: vi.fn(),
  deliver: vi.fn(),
}))
vi.mock('../api/super-admin/_auth.js', () => ({ verifySuperAdmin: adminMocks.verify }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ getUser: adminMocks.read }) }))
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {},
  getFirestore: () => ({
    collection: () => ({ doc: () => ({ id: 'audit', get: async () => ({ exists: false }) }) }),
  }),
}))
vi.mock('../api/super-admin/_password-reset.js', () => ({
  PasswordResetError: class extends Error {},
  safeRequestId: () => 'fixture',
  supportsPasswordSignIn: () => true,
  validatePasswordResetPayload: () => ({ reason: 'fixture' }),
  reservePasswordResetAttempt: adminMocks.reserve,
  performPasswordResetDelivery: adminMocks.deliver,
  writePasswordResetAudit: vi.fn(),
}))
vi.mock('../api/super-admin/_verification-email.js', () => ({
  VerificationEmailError: class extends Error {},
  safeRequestId: () => 'fixture',
  validateVerificationEmailPayload: () => ({ reason: 'fixture' }),
  reserveVerificationAttempt: adminMocks.reserve,
  performVerificationDelivery: adminMocks.deliver,
  buildVerificationAudit: vi.fn(),
  recordRejectedAttempt: vi.fn(),
}))

for (const [name, handler] of [['password reset', resetHandler], ['email verification', verifyHandler]]) {
  it(name + ' rejects unsafe origins before lookup or reservation and preserves the production login URL', async () => {
    vi.clearAllMocks()
    adminMocks.verify.mockResolvedValue({ uid: 'admin' })
    adminMocks.read.mockResolvedValue({ email: 'target@example.invalid', emailVerified: false })
    adminMocks.reserve.mockResolvedValue({ allowed: true })
    async function post() {
      const res = { status(code) { this.code = code; return this }, json(data) { this.data = data } }
      await handler({ method: 'POST', query: { uid: 'target' }, headers: { host: 'ignored.invalid' }, body: {} }, res)
      return res
    }
    for (const [project, url] of [
      ['idogs-app', undefined],
      ['idogs-app', ''],
      ['idogs-app', 'https://other.invalid'],
      ['idogs-app', 'https://idogs.com.au/path'],
      ['idogs-app-staging', 'https://idogs.com.au'],
      ['idogs-app', 'https://idogs-app-staging.vercel.app'],
      ['idogs-app-staging', 'https://idogs-app-staging.vercel.app'],
    ]) {
      vi.stubEnv('FIREBASE_PROJECT_ID', project)
      vi.stubEnv('APP_URL', url)
      const blocked = await post()
      expect(blocked.code).toBe(503)
      expect(blocked.data.sent).toBe(false)
      if (url) expect(JSON.stringify(blocked.data)).not.toContain(url)
    }
    expect(adminMocks.read).not.toHaveBeenCalled()
    expect(adminMocks.reserve).not.toHaveBeenCalled()
    expect(adminMocks.deliver).not.toHaveBeenCalled()
    vi.stubEnv('FIREBASE_PROJECT_ID', 'idogs-app')
    vi.stubEnv('APP_URL', 'https://idogs.com.au')
    adminMocks.verify.mockResolvedValueOnce(null)
    await post()
    expect(adminMocks.read).not.toHaveBeenCalled()
    expect((await post()).code).toBe(200)
    expect(adminMocks.reserve).toHaveBeenCalledTimes(1)
    expect(adminMocks.deliver).toHaveBeenCalledTimes(1)
    expect(adminMocks.deliver).toHaveBeenCalledWith(expect.objectContaining({ continueUrl: 'https://idogs.com.au/login' }))
  })
}
