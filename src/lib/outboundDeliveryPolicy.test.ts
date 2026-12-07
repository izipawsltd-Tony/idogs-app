import { afterEach, describe, expect, it, vi } from 'vitest'
const s = vi.hoisted(() => ({ link: vi.fn(), verify: vi.fn(), reset: vi.fn(), auth: { currentUser: null as { uid: string } | null } }))
vi.mock('firebase/auth', () => ({ sendSignInLinkToEmail: s.link, sendEmailVerification: s.verify, sendPasswordResetEmail: s.reset, isSignInWithEmailLink: () => false }))
vi.mock('./firebase', () => ({ auth: s.auth }))
import { assertClientDelivery, clientDeliveryPolicy, currentClientDeliveryPolicy, isDeliveryDenied } from './outboundDeliveryPolicy'
import { sendInitialVerification, verificationDelivery } from './signupVerification'
import { sendAddEmailLink } from './emailPasswordLink'
import type { User } from 'firebase/auth'

const production = { vercelEnv: 'production', firebaseProjectId: 'idogs-app', origin: 'https://idogs.com.au' }
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
function context(env: Record<string, string>, origin?: string) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
  if (origin) vi.stubGlobal('location', { origin })
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined })
}
const trusted = { VITE_VERCEL_ENV: 'production', VITE_FIREBASE_PROJECT_ID: 'idogs-app' }

describe('client delivery policy', () => {
  it('allows only the trusted Production target, live Firebase project and canonical origin', () => {
    expect(clientDeliveryPolicy(production)).toEqual({ allowed: true, reason: 'PRODUCTION' })
    expect(clientDeliveryPolicy({ ...production, vercelTargetEnv: 'production' }).allowed).toBe(true)
    for (const origin of ['https://www.idogs.com.au', 'https://idogs-app.vercel.app']) {
      expect(clientDeliveryPolicy({ ...production, origin }).allowed).toBe(true)
      expect(clientDeliveryPolicy({ ...production, origin, vercelEnv: 'preview' }).allowed).toBe(false)
    }
  })
  it.each([
    ['missing target marker', { ...production, vercelEnv: undefined }],
    ['preview target', { ...production, vercelEnv: 'preview' }],
    ['QA target', { ...production, vercelEnv: 'qa' }],
    ['malformed target', { ...production, vercelEnv: 'Production ' }],
    ['disagreeing target', { ...production, vercelTargetEnv: 'staging' }],
    ['staging Firebase', { ...production, firebaseProjectId: 'idogs-app-staging' }],
    ['missing Firebase', { ...production, firebaseProjectId: undefined }],
    ['Preview origin', { ...production, origin: 'https://idogs-app-staging.vercel.app' }],
    ['unverified alias', { ...production, origin: 'https://idogs-unverified.example.invalid' }],
    ['trailing slash', { ...production, origin: 'https://idogs.com.au/' }],
    ['missing origin', { ...production, origin: undefined }],
  ])('denies %s', (_name, input) => { expect(clientDeliveryPolicy(input).allowed).toBe(false) })

  it('does not treat Vite production mode or a QA flag as a Production signal', () => {
    context({ VITE_FIREBASE_PROJECT_ID: 'idogs-app', VITE_IDOGS_QA: '0', MODE: 'production', PROD: 'true' }, 'https://idogs.com.au')
    expect(currentClientDeliveryPolicy()).toEqual({ allowed: false, reason: 'DELIVERY_NOT_PRODUCTION_TARGET' })
  })
  it('reads the build-time marker, Firebase binding and live origin', () => {
    context(trusted, 'https://idogs.com.au'); expect(currentClientDeliveryPolicy().allowed).toBe(true)
    expect(() => assertClientDelivery()).not.toThrow()
  })
})

describe('local emulator exception (CI journey only)', () => {
  const emu = { emulatorFlag: '1', firebaseProjectId: 'demo-idogs-journey', hostname: '127.0.0.1' }
  it('allows a demo-* project on loopback with the emulator flag', () => {
    expect(clientDeliveryPolicy(emu)).toEqual({ allowed: true, reason: 'LOCAL_EMULATOR_NO_DELIVERY' })
    expect(clientDeliveryPolicy({ ...emu, hostname: 'localhost' }).allowed).toBe(true)
  })
  it.each([
    ['flag missing', { ...emu, emulatorFlag: undefined }],
    ['flag not exactly 1', { ...emu, emulatorFlag: 'true' }],
    ['real Production project', { ...emu, firebaseProjectId: 'idogs-app' }],
    ['staging project', { ...emu, firebaseProjectId: 'idogs-app-staging' }],
    ['QA project', { ...emu, firebaseProjectId: 'idogs-igv1-qa-261201-a7f3' }],
    ['demo prefix not at start', { ...emu, firebaseProjectId: 'x-demo-idogs' }],
    ['missing project', { ...emu, firebaseProjectId: undefined }],
    ['Preview host', { ...emu, hostname: 'idogs-app-staging.vercel.app' }],
    ['Production host', { ...emu, hostname: 'idogs.com.au' }],
    ['missing host', { ...emu, hostname: undefined }],
  ])('denies %s', (_name, input) => { expect(clientDeliveryPolicy(input).allowed).toBe(false) })
  it('reads the emulator flag, project and live hostname at runtime', () => {
    context({ VITE_FIREBASE_EMULATOR: '1', VITE_FIREBASE_PROJECT_ID: 'demo-idogs-journey' })
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:4174', hostname: '127.0.0.1' })
    expect(currentClientDeliveryPolicy()).toEqual({ allowed: true, reason: 'LOCAL_EMULATOR_NO_DELIVERY' })
    vi.stubGlobal('location', { origin: 'https://idogs-app-staging.vercel.app', hostname: 'idogs-app-staging.vercel.app' })
    expect(currentClientDeliveryPolicy().allowed).toBe(false)
  })
})

describe('client wrappers make zero Firebase delivery calls when denied', () => {
  const user = { uid: 'u1', email: 'qa@example.invalid', emailVerified: false } as User
  it('denies initial verification without claiming it was sent', async () => {
    context({ ...trusted, VITE_FIREBASE_PROJECT_ID: 'idogs-app-staging' }, 'https://idogs.com.au')
    await expect(sendInitialVerification(user)).resolves.toBeUndefined()
    expect(s.verify).not.toHaveBeenCalled()
  })
  it('denies the add-email link from a non-canonical origin with a typed error', async () => {
    context(trusted, 'https://qa.example.invalid')
    s.auth.currentUser = { uid: 'u1' }
    try {
      const err = await sendAddEmailLink({ uid: 'u1', email: null } as unknown as User, 'a@b.co', 'https://qa.example.invalid').catch(e => e)
      expect(isDeliveryDenied(err)).toBe(true); expect(s.link).not.toHaveBeenCalled()
    } finally { s.auth.currentUser = null }
  })
  it('allows the same calls in trusted Production', async () => {
    context(trusted, 'https://idogs.com.au')
    s.verify.mockResolvedValue(undefined)
    await sendInitialVerification(user)
    expect(s.verify).toHaveBeenCalledTimes(1); expect(verificationDelivery).toBeTypeOf('function')
  })
})
