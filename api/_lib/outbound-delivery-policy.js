// api/_lib/outbound-delivery-policy.js — ONE server policy deciding whether
// this deployment may hand a message to an external delivery provider
// (Resend email, ClickSend SMS, or an internal call that leads to either).
//
// A delivery is allowed only when ALL of these hold, each compared by exact
// string equality (no trimming, case-folding or URL normalisation, so a
// malformed value is denied rather than "repaired"):
//   1. VERCEL_ENV === 'production'      — set by the Vercel platform, never by
//                                         a request, header or body.
//   2. FIREBASE_PROJECT_ID === 'idogs-app' — the existing Production binding.
//   3. APP_URL is one of the confirmed Production origins.
// Everything else — Preview, development, local, QA, staging, unknown,
// missing or malformed — is denied. No QA flag, Vite mode, Host header or
// request value is read here, and no flag can enable delivery by itself.
//
// Deployment preconditions (not invented here; see the release report):
//   * Production must already carry APP_URL set to a value below.
//   * VERCEL_PROJECT_ID of the Production project is not recorded in the repo,
//     so it is not part of the check.
//
// Reasons are fixed codes; they never include the offending value.

export const PRODUCTION_FIREBASE_PROJECT_ID = 'idogs-app'
export const PRODUCTION_DELIVERY_ORIGINS = Object.freeze([
  'https://idogs.com.au',
  'https://www.idogs.com.au',
  'https://idogs-app.vercel.app',
])

export function outboundDeliveryPolicy(env = process.env) {
  if (!env || typeof env !== 'object') return { allowed: false, reason: 'DELIVERY_ENV_UNKNOWN' }
  if (env.VERCEL_ENV !== 'production') return { allowed: false, reason: 'DELIVERY_NOT_PRODUCTION_TARGET' }
  // Defence in depth: if the platform also reports a target, it must agree.
  if (env.VERCEL_TARGET_ENV !== undefined && env.VERCEL_TARGET_ENV !== 'production') {
    return { allowed: false, reason: 'DELIVERY_NOT_PRODUCTION_TARGET' }
  }
  if (env.FIREBASE_PROJECT_ID !== PRODUCTION_FIREBASE_PROJECT_ID) return { allowed: false, reason: 'DELIVERY_FIREBASE_MISMATCH' }
  if (typeof env.APP_URL !== 'string' || !PRODUCTION_DELIVERY_ORIGINS.includes(env.APP_URL)) {
    return { allowed: false, reason: 'DELIVERY_ORIGIN_UNCONFIRMED' }
  }
  return { allowed: true, reason: 'PRODUCTION' }
}

export class OutboundDeliveryDenied extends Error {
  constructor(reason) { super(reason); this.name = 'OutboundDeliveryDenied'; this.code = reason }
}

// Throws before any provider request when delivery is not permitted.
export function assertOutboundDelivery(env = process.env) {
  const policy = outboundDeliveryPolicy(env)
  if (!policy.allowed) throw new OutboundDeliveryDenied(policy.reason)
}

// Standard sanitized denial for HTTP handlers. Returns true when it responded.
export function denyOutboundDelivery(res, env = process.env) {
  const policy = outboundDeliveryPolicy(env)
  if (policy.allowed) return false
  console.error('outbound delivery denied', { code: policy.reason })
  res.status(503).json({ error: 'Message delivery is not available in this environment', sent: false, reason: policy.reason })
  return true
}
