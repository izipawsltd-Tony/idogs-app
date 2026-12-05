import { afterEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ process: vi.fn(), plan: vi.fn() }))
vi.mock('../api/_lib/account-deletion-operator.js', () => ({
  processDeletion: mocks.process, planDeletion: mocks.plan, markDeletionCompleted: vi.fn(),
}))
vi.mock('../api/super-admin/_auth.js', () => ({ verifySuperAdmin: vi.fn() }))
vi.mock('../api/_lib/account-deletion-inventory.js', () => ({ buildDeletionInventory: vi.fn() }))
import { makeAccountDeletionsHandler } from '../api/super-admin/account-deletions.js'
import { outboundDeliveryPolicy } from '../api/_lib/outbound-delivery-policy.js'

const production = { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production', FIREBASE_PROJECT_ID: 'idogs-app', APP_URL: 'https://www.idogs.com.au' }
function env(overrides) {
  for (const [key, value] of Object.entries({ ...production, STRIPE_SECRET_KEY: '', ...overrides })) vi.stubEnv(key, value)
}
async function request(body, verify = vi.fn().mockResolvedValue({ email: 'qa@example.invalid' })) {
  const deps = { verify, db: {}, auth: {}, bucket: vi.fn(), stripe: vi.fn(), sendEmail: vi.fn() }
  const res = { setHeader: vi.fn(), status: vi.fn(), json: vi.fn() }
  res.status.mockReturnValue(res)
  await makeAccountDeletionsHandler(deps)({ method: 'POST', body: { uid: 'synthetic', confirmation: 'DELETE synthetic', ...body } }, res)
  return { deps, res }
}
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

describe('release origin and admin deletion dispatch guard', () => {
  it('allows only exact www with the established Production signals', () => {
    expect(outboundDeliveryPolicy(production).allowed).toBe(true)
    expect(outboundDeliveryPolicy({ ...production, APP_URL: production.APP_URL + '/' }).allowed).toBe(false)
    expect(outboundDeliveryPolicy({ ...production, FIREBASE_PROJECT_ID: 'idogs-igv1-qa' }).allowed).toBe(false)
    expect(outboundDeliveryPolicy({ ...production, VERCEL_TARGET_ENV: 'preview' }).allowed).toBe(false)
  })
  it.each(['preview', undefined])('denies process before side-effect dependencies when environment is %s', async (platform) => {
    env({ VERCEL_ENV: platform })
    const { deps, res } = await request({ action: 'process' })
    expect(res.status).toHaveBeenCalledWith(503)
    expect(mocks.process).not.toHaveBeenCalled()
    expect(deps.bucket).not.toHaveBeenCalled()
    expect(deps.stripe).not.toHaveBeenCalled()
    expect(deps.sendEmail).not.toHaveBeenCalled()
  })
  it('preserves authorization, confirmation and the live Stripe Preview guard', async () => {
    env({})
    const unauth = await request({ action: 'process' }, vi.fn().mockResolvedValue(null))
    expect(unauth.res.status).not.toHaveBeenCalled()
    const incorrect = await request({ action: 'process', confirmation: 'wrong' })
    expect(incorrect.res.status).toHaveBeenCalledWith(400)
    env({ VERCEL_ENV: 'preview', STRIPE_SECRET_KEY: 'sk_live_synthetic' })
    const live = await request({ action: 'process' })
    expect(live.res.status).toHaveBeenCalledWith(409)
    expect(mocks.process).not.toHaveBeenCalled()
  })
  it('preserves read-only planning in QA', async () => {
    env({ VERCEL_ENV: 'preview' })
    mocks.plan.mockResolvedValue({ synthetic: true })
    const { res } = await request({ action: 'preview' })
    expect(res.status).toHaveBeenCalledWith(200)
    expect(mocks.plan).toHaveBeenCalledOnce()
    expect(mocks.process).not.toHaveBeenCalled()
  })
  it('preserves the authorized Production process dispatch with mocked dependencies', async () => {
    env({})
    mocks.process.mockResolvedValue({ synthetic: true })
    const { deps, res } = await request({ action: 'process' })
    expect(res.status).toHaveBeenCalledWith(200)
    expect(mocks.process).toHaveBeenCalledOnce()
    expect(mocks.process).toHaveBeenCalledWith(expect.objectContaining({ uid: 'synthetic', sendEmail: deps.sendEmail }))
  })
})
