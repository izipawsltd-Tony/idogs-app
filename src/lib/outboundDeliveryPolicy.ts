// Client counterpart of api/_lib/outbound-delivery-policy.js.
//
// Firebase Auth sends email links and SMS codes itself, so the browser is the
// only place those can be stopped. A send is allowed only when ALL hold, by
// exact comparison:
//   1. the build carries the trusted Vercel target marker VITE_VERCEL_ENV ===
//      'production' (and VITE_VERCEL_TARGET_ENV, if present, agrees);
//   2. the build is bound to the live Firebase project 'idogs-app';
//   3. the page is served from a confirmed canonical Production origin.
// Vite's generic production mode (import.meta.env.PROD / MODE) is NOT a
// signal, and no QA flag can enable delivery. Missing, malformed, Preview, QA
// or mismatched values are denied.
//
// External precondition: VITE_VERCEL_ENV exists only if the Production Vercel
// project exposes system environment variables to the build (Vercel setting
// "Automatically expose System Environment Variables", which prefixes
// VERCEL_ENV as VITE_VERCEL_ENV). This change does not alter that setting; if
// the marker is absent, client delivery is denied until it is confirmed.
// Exact branchless aliases verified on the live Production deployment via Vercel metadata.

export const PRODUCTION_FIREBASE_PROJECT_ID = 'idogs-app'
export const PRODUCTION_DELIVERY_ORIGINS: readonly string[] = ['https://idogs.com.au', 'https://www.idogs.com.au', 'https://idogs-app.vercel.app']

export const DELIVERY_DENIED_MESSAGE = 'Email and SMS delivery is not available in this environment, so nothing was sent.'

export type DeliveryPolicy = { allowed: boolean; reason: string }

export function clientDeliveryPolicy(input: { vercelEnv?: unknown; vercelTargetEnv?: unknown; firebaseProjectId?: unknown; origin?: unknown }): DeliveryPolicy {
  if (input.vercelEnv !== 'production') return { allowed: false, reason: 'DELIVERY_NOT_PRODUCTION_TARGET' }
  if (input.vercelTargetEnv !== undefined && input.vercelTargetEnv !== 'production') return { allowed: false, reason: 'DELIVERY_NOT_PRODUCTION_TARGET' }
  if (input.firebaseProjectId !== PRODUCTION_FIREBASE_PROJECT_ID) return { allowed: false, reason: 'DELIVERY_FIREBASE_MISMATCH' }
  if (typeof input.origin !== 'string' || !PRODUCTION_DELIVERY_ORIGINS.includes(input.origin)) return { allowed: false, reason: 'DELIVERY_ORIGIN_UNCONFIRMED' }
  return { allowed: true, reason: 'PRODUCTION' }
}

export function currentClientDeliveryPolicy(): DeliveryPolicy {
  const env = import.meta.env as Record<string, unknown>
  return clientDeliveryPolicy({
    vercelEnv: env.VITE_VERCEL_ENV,
    vercelTargetEnv: env.VITE_VERCEL_TARGET_ENV,
    firebaseProjectId: env.VITE_FIREBASE_PROJECT_ID,
    origin: typeof location === 'undefined' ? undefined : location.origin,
  })
}

export class DeliveryDeniedError extends Error {
  code: string
  constructor(reason: string) { super(DELIVERY_DENIED_MESSAGE); this.name = 'DeliveryDeniedError'; this.code = reason }
}

export function isDeliveryDenied(err: unknown): err is DeliveryDeniedError {
  return err instanceof DeliveryDeniedError || (err as { name?: string })?.name === 'DeliveryDeniedError'
}

/** Throws BEFORE any Firebase Auth email/SMS call or delivery API request. */
export function assertClientDelivery(): void {
  const policy = currentClientDeliveryPolicy()
  if (!policy.allowed) throw new DeliveryDeniedError(policy.reason)
}
