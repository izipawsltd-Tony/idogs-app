import { afterEach, expect, it, vi } from 'vitest'
import type { User } from 'firebase/auth'
import { assertClientDelivery, DeliveryDeniedError } from './outboundDeliveryPolicy'
import { assertAuthDelivery } from './nativeAuthDelivery'
import { sendInitialVerification } from './signupVerification'

const verify = vi.hoisted(() => vi.fn())
vi.mock('firebase/auth', () => ({ sendEmailVerification: verify }))

function setup(platform = 'ios', runtime = platform) {
  vi.stubEnv('PROD', true)
  vi.stubEnv('VITE_IDOGS_NATIVE_PLATFORM', platform)
  vi.stubEnv('VITE_IDOGS_NATIVE_MODE', 'production')
  vi.stubEnv('VITE_VERCEL_ENV', 'production')
  vi.stubEnv('VITE_VERCEL_TARGET_ENV', 'production')
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'idogs-app')
  vi.stubEnv('VITE_FIREBASE_EMULATOR', '0')
  const protocol = platform === 'ios' ? 'capacitor:' : 'https:'
  const location = { protocol, host: 'localhost', origin: protocol + '//localhost' }
  vi.stubGlobal('location', location)
  vi.stubGlobal('window', { location, Capacitor: { isNativePlatform: () => true, getPlatform: () => runtime } })
}
const user = { email: 'test@example.invalid', uid: 'u', emailVerified: false } as User
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); verify.mockReset() })
it.each(['ios', 'android'])('limits %s to Auth and an HTTPS callback', async platform => {
  setup(platform)
  expect(assertAuthDelivery()).toBe('https://idogs.com.au')
  expect(() => assertClientDelivery()).toThrow(DeliveryDeniedError)
  await sendInitialVerification(user)
  expect(verify).toHaveBeenCalledWith(user, { url: 'https://idogs.com.au/verify-email' })
  expect(verify).toHaveBeenCalledTimes(1)
})
it('accepts the native release build without Vercel web markers only for Auth', () => {
  setup('android')
  vi.stubEnv('VITE_VERCEL_ENV', undefined)
  vi.stubEnv('VITE_VERCEL_TARGET_ENV', undefined)
  expect(assertAuthDelivery()).toBe('https://idogs.com.au')
  expect(() => assertClientDelivery()).toThrow(DeliveryDeniedError)
  vi.stubEnv('PROD', false)
  expect(assertAuthDelivery).toThrow(DeliveryDeniedError)
})
it.each([
  ['VITE_IDOGS_QA','1'],
  ['VITE_IDOGS_NATIVE_MODE','qa'], ['VITE_IDOGS_NATIVE_MODE',''],
  ['VITE_VERCEL_ENV','preview'], ['VITE_VERCEL_ENV',''],
  ['VITE_VERCEL_TARGET_ENV','preview'], ['VITE_FIREBASE_PROJECT_ID','idogs-app-staging'],
  ['VITE_FIREBASE_EMULATOR','1'], ['VITE_IDOGS_NATIVE_PLATFORM','android']
])('denies conflicting %s=%s before Firebase', async (key, value) => {
  setup()
  vi.stubEnv(key, value)
  expect(assertAuthDelivery).toThrow(DeliveryDeniedError)
  await sendInitialVerification(user)
  expect(verify).not.toHaveBeenCalled()
})
it('denies web localhost even with native build flags', () => {
  setup('android')
  vi.stubGlobal('window', {})
  expect(assertAuthDelivery).toThrow(DeliveryDeniedError)
})
it('denies another host even with a matching bridge', () => {
  setup()
  vi.stubGlobal('location', { protocol: 'capacitor:', host: 'elsewhere.invalid', origin: 'null' })
  expect(assertAuthDelivery).toThrow(DeliveryDeniedError)
})
