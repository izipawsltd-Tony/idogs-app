import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}], initializeApp: vi.fn(), cert: vi.fn() }))
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => ({}) }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async () => ({ uid: 'u' }) }) }))
import { outboundDeliveryPolicy, assertOutboundDelivery } from '../api/_lib/outbound-delivery-policy.js'
import { sendClickSendSms } from '../api/_lib/clicksend-sms.js'
import emailHandler from '../api/send-email.js'
import smsHandler from '../api/send-sms.js'

const production = { VERCEL_ENV: 'production', FIREBASE_PROJECT_ID: 'idogs-app', APP_URL: 'https://idogs.com.au' }
const phone = '+61412345678'
const providerOk = { ok: true, json: async () => ({ id: 'synthetic-id', response_code: 'SUCCESS', data: { queued_count: 1, blocked_count: 0, messages: [{ message_id: 'm', status: 'SUCCESS' }] } }) }

function stubContext(env) {
  for (const key of ['VERCEL_ENV', 'VERCEL_TARGET_ENV', 'FIREBASE_PROJECT_ID', 'APP_URL']) vi.stubEnv(key, '')
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
  // vi.stubEnv('', ...) leaves empty strings; remove keys that must be truly absent.
  for (const key of ['VERCEL_ENV', 'VERCEL_TARGET_ENV', 'FIREBASE_PROJECT_ID', 'APP_URL']) if (!(key in env)) delete process.env[key]
  vi.stubEnv('CRON_SECRET', 'synthetic-cron'); vi.stubEnv('RESEND_API_KEY', 're_synthetic_test_only')
  vi.stubEnv('IDOGS_MAIL_MODE','test')
  vi.stubEnv('IDOGS_MAIL_TEST_TO','qa@example.invalid')
  vi.stubEnv('IDOGS_MAIL_FLOWS','cron')
  vi.stubEnv('SMS_SENDING_ENABLED', 'true'); vi.stubEnv('SMS_PROVIDER', 'clicksend'); vi.stubEnv('SMS_SENDER_ID', 'iDogs')
  vi.stubEnv('SMS_PROVIDER_ACCOUNT_VERIFIED', 'true'); vi.stubEnv('CLICKSEND_USERNAME', 'synthetic'); vi.stubEnv('CLICKSEND_API_KEY', 'synthetic-secret')
}
function call(handler, { method = 'POST', headers, body } = {}) {
  const out = {}; const res = { setHeader() {}, status: code => { out.status = code; return res }, json: value => { out.body = value; return out } }
  return handler({ method, headers, body }, res).then(() => out)
}
const emailRequest = { headers: { 'x-cron-secret': 'synthetic-cron' }, body: { to_email: 'qa@example.invalid', subject: 's', message: 'm' } }
const smsRequest = { headers: { 'x-cron-secret': 'synthetic-cron' }, body: { phone, message: 'QA' } }

beforeEach(() => { vi.stubGlobal('fetch', vi.fn().mockResolvedValue(providerOk)); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const denied = [
  ['QA/Preview target', { ...production, VERCEL_ENV: 'preview' }],
  ['development target', { ...production, VERCEL_ENV: 'development' }],
  ['missing target', { FIREBASE_PROJECT_ID: 'idogs-app', APP_URL: 'https://idogs.com.au' }],
  ['malformed target', { ...production, VERCEL_ENV: 'Production' }],
  ['disagreeing target env', { ...production, VERCEL_TARGET_ENV: 'preview' }],
  ['staging Firebase', { ...production, FIREBASE_PROJECT_ID: 'idogs-app-staging' }],
  ['missing Firebase', { VERCEL_ENV: 'production', APP_URL: 'https://idogs.com.au' }],
  ['staging origin', { ...production, APP_URL: 'https://idogs-app-staging.vercel.app' }],
  ['malformed origin', { ...production, APP_URL: 'https://idogs.com.au/ ' }],
  ['missing origin', { VERCEL_ENV: 'production', FIREBASE_PROJECT_ID: 'idogs-app' }],
]

describe('server outbound delivery policy', () => {
  it('allows only the trusted Production target, live Firebase project and confirmed origin', () => {
    expect(outboundDeliveryPolicy(production)).toEqual({ allowed: true, reason: 'PRODUCTION' })
    expect(outboundDeliveryPolicy({ ...production, VERCEL_TARGET_ENV: 'production' }).allowed).toBe(true)
    expect(() => assertOutboundDelivery(production)).not.toThrow()
  })
  it.each(denied)('denies %s', (_name, env) => {
    expect(outboundDeliveryPolicy(env).allowed).toBe(false); expect(() => assertOutboundDelivery(env)).toThrow()
  })
  it('ignores a QA flag, request-style inputs and non-object env', () => {
    expect(outboundDeliveryPolicy({ ...production, VERCEL_ENV: 'preview', IDOGS_QA: '0', NODE_ENV: 'production' }).allowed).toBe(false)
    expect(outboundDeliveryPolicy(null).allowed).toBe(false)
    expect(outboundDeliveryPolicy('production').allowed).toBe(false)
  })
})

describe('direct handlers make zero provider calls when denied', () => {
  it.each(denied)('send-email and send-sms deny %s', async (_name, env) => {
    stubContext(env)
    const email = await call(emailHandler, emailRequest), sms = await call(smsHandler, smsRequest)
    expect(email.status).toBe(503); expect(sms.status).toBe(503)
    expect(email.body.success).toBe(false); expect(fetch).not.toHaveBeenCalled()
  })
  it('the SMS transport itself refuses a denied context before the network', async () => {
    const f = vi.fn()
    for (const [, env] of denied) await expect(sendClickSendSms(phone, 'QA', { env: { ...env, CLICKSEND_USERNAME: 'x', CLICKSEND_API_KEY: 'y' }, fetchImpl: f })).rejects.toMatchObject({ ambiguous: false })
    expect(f).not.toHaveBeenCalled()
  })
})

describe('trusted Production preserves baseline delivery', () => {
  it('send-email posts to Resend from the verified sender', async () => {
    stubContext(production)
    const out = await call(emailHandler, emailRequest)
    expect(out.status).toBe(200); expect(fetch).toHaveBeenCalledTimes(1)
    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails'); expect(JSON.parse(options.body).from).toBe('iDogs <noreply@idogs.com.au>')
  })
  it('send-sms posts to ClickSend with the approved sender', async () => {
    stubContext(production)
    const out = await call(smsHandler, smsRequest)
    expect(out.status).toBe(200); expect(fetch).toHaveBeenCalledTimes(1)
    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe('https://rest.clicksend.com/v3/sms/send'); expect(JSON.parse(options.body).messages[0].from).toBe('iDogs')
  })
  it('authentication still runs first: unauthenticated callers get 401, not a policy answer', async () => {
    stubContext({ ...production, VERCEL_ENV: 'preview' })
    expect((await call(emailHandler, { headers: {}, body: emailRequest.body })).status).toBe(401)
    expect(fetch).not.toHaveBeenCalled()
  })
})
