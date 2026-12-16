import { assertClientDelivery, DeliveryDeniedError, PRODUCTION_FIREBASE_PROJECT_ID } from './outboundDeliveryPolicy'

type Bridge = { isNativePlatform?: () => boolean; getPlatform?: () => string }

// Firebase Auth only. Keep mail, cron and general API policy unchanged.
// Runtime checks prevent accidental routing. They do not attest a signed app.
export function assertAuthDelivery(): string {
  const env = import.meta.env
  const bridge = typeof window === 'undefined' ? undefined : (window as Window & { Capacitor?: Bridge }).Capacitor
  const native = bridge?.isNativePlatform?.() === true
  const platform = env.VITE_IDOGS_NATIVE_PLATFORM
  if (!native && !platform && !env.VITE_IDOGS_NATIVE_MODE) {
    assertClientDelivery()
    return location.origin
  }
  const ios = platform === 'ios'
  if (!native || (platform !== 'android' && !ios) || bridge?.getPlatform?.() !== platform ||
      // Mobile CI exports the native target and Firebase binding, not Vercel web flags.
      env.PROD !== true || env.VITE_IDOGS_NATIVE_MODE !== 'production' ||
      (env.VITE_IDOGS_QA !== undefined && env.VITE_IDOGS_QA !== '0') ||
      (env.VITE_VERCEL_ENV !== undefined && env.VITE_VERCEL_ENV !== 'production') ||
      (env.VITE_VERCEL_TARGET_ENV !== undefined && env.VITE_VERCEL_TARGET_ENV !== 'production') ||
      env.VITE_FIREBASE_PROJECT_ID !== PRODUCTION_FIREBASE_PROJECT_ID ||
      (env.VITE_FIREBASE_EMULATOR !== undefined && env.VITE_FIREBASE_EMULATOR !== '0') ||
      typeof location === 'undefined' || location.host !== 'localhost' ||
      location.protocol !== (ios ? 'capacitor:' : 'https:') ||
      (ios ? !['capacitor://localhost','null'].includes(location.origin) : location.origin !== 'https://localhost')) {
    throw new DeliveryDeniedError('NATIVE_AUTH_CONTEXT_UNCONFIRMED')
  }
  return 'https://idogs.com.au'
}
