import { outboundDeliveryPolicy } from './outbound-delivery-policy.js'

export const mailFlows = Object.freeze([
  'transfer', 'promo', 'digest', 'cron', 'manual', 'finance', 'welcome',
  'survey-notify', 'survey-confirm', 'showcase-breeder', 'showcase-buyer',
  'password-reset', 'verification', 'deletion',
])

// One plain mailbox only. Never redirect an actual customer's mail to a tester.
export function mailbox(value) {
  return typeof value === 'string' && value.length <= 254 &&
    /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value) && !/\s/.test(value)
}

export function mailAllowed(flow, to, env = process.env) {
  if (!outboundDeliveryPolicy(env).allowed || !mailFlows.includes(flow)) return false
  const enabled = (env.IDOGS_MAIL_FLOWS || '').split(',')
  if (!enabled.includes(flow) || enabled.some(f => !mailFlows.includes(f))) return false
  const recipient = Array.isArray(to) && to.length === 1 ? to[0] : to
  if (!mailbox(recipient)) return false
  if (env.IDOGS_MAIL_MODE === 'enabled') return true
  return env.IDOGS_MAIL_MODE === 'test' && mailbox(env.IDOGS_MAIL_TEST_TO) &&
    recipient.toLowerCase() === env.IDOGS_MAIL_TEST_TO.toLowerCase()
}

// Final check on the serialized envelope, even when callers already checked early.
export async function sendResend(flow, options, fetchImpl = fetch, env = process.env) {
  const payload = JSON.parse(options.body)
  if (!mailAllowed(flow, payload.to, env) || 'cc' in payload || 'bcc' in payload ||
      !/^Bearer re_[A-Za-z0-9_-]{12,}$/.test(options.headers?.Authorization || '')) {
    throw new Error('Email unavailable')
  }
  return fetchImpl('https://api.resend.com/emails', {
    ...options, redirect: 'error', signal: options.signal ?? AbortSignal.timeout(15000),
  })
}
