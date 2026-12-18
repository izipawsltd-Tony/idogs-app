// api/_lib/guide-subscribe.js — email list for the Breeder Check tab.
//
// Australian Spam Act 2003 requirements built in:
//  - consent: the visitor must tick an unticked box (express consent); the
//    exact wording, policy version and time are stored as evidence.
//  - double opt-in: the address only becomes 'confirmed' after the owner
//    clicks the link in the confirmation email.
//  - identify the sender and include a working unsubscribe link in every
//    email; unsubscribe takes effect immediately (well inside 5 working days).
//
// OWNER GATE: no email is sent unless GUIDE_EMAIL_ENABLED=1. Until Tony has
// approved the email wording, sign-ups are stored as 'pending' and nothing
// goes out. Turning it on is a deliberate env-var change.
//
// Pure core: store and mailer are injected so it can be tested without
// Firestore or Resend.

import { createHash, randomBytes } from 'crypto'
import { ApiError } from './http-helpers.js'

export const GUIDE_POLICY_VERSION = 'guide-marketing-v1-2026-12'
export const GUIDE_CONSENT_TEXT = 'Yes, email me iDogs tips on choosing a breeder, puppy care and training, and iDogs news. I can unsubscribe at any time.'
export const GUIDE_INTERESTS = ['breeder', 'training', 'health']
export const GUIDE_COLLECTION = 'guideSubscribers'
const SENDER_IDENTITY = 'iDogs, operated by iziPaws Pty Ltd (ABN 42 693 563 745), Adelaide, South Australia. Contact: hello@idogs.com.au'
const STATES = ['SA', 'NSW', 'VIC', 'QLD', 'WA', 'TAS', 'ACT', 'NT']

export const normaliseEmail = e => String(e || '').trim().toLowerCase()
export const isValidEmail = e => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)
export const subscriberId = email => createHash('sha256').update(email).digest('hex').slice(0, 32)
const hash = t => createHash('sha256').update(String(t)).digest('hex')
const newToken = () => randomBytes(24).toString('hex')
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function confirmLink(baseUrl, id, token) {
  return `${baseUrl}/api/guide-subscribe?action=confirm&id=${id}&token=${token}`
}
export function unsubscribeLink(baseUrl, id, token) {
  return `${baseUrl}/api/guide-subscribe?action=unsubscribe&id=${id}&token=${token}`
}

function footer(unsubUrl) {
  return `<hr style="border:none;border-top:1px solid #ddd;margin:24px 0"><p style="font-size:12px;color:#666">You are receiving this because you asked for it on idogs.com.au/breeder-check. <a href="${unsubUrl}">Unsubscribe</a> at any time.<br>${esc(SENDER_IDENTITY)}</p>`
}

// DRAFT email wording — needs Tony's approval before GUIDE_EMAIL_ENABLED=1.
export function confirmationEmail({ confirmUrl, unsubUrl }) {
  return {
    subject: 'Please confirm your email for iDogs puppy tips',
    html: `<p>Hi,</p><p>Thanks for asking for iDogs puppy-buying tips. Please confirm your email address so we can send them:</p><p><a href="${confirmUrl}" style="background:#085041;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">Confirm my email</a></p><p>If you didn’t ask for this, ignore this email and you won’t hear from us.</p>${footer(unsubUrl)}`,
  }
}

export function welcomeEmail({ unsubUrl, baseUrl }) {
  return {
    subject: 'Your puppy scam checklist from iDogs',
    html: `<p>Hi,</p><p>You’re subscribed. Here’s your checklist and the official breeder registers for each state:</p><p><a href="${baseUrl}/breeder-check#checklist">Open the puppy scam checklist</a> (you can print it from there).</p><ul><li>SA: Dogs and Cats Online breeder search</li><li>NSW: NSW Pet Registry Buyer Search</li><li>VIC: Pet Exchange Register</li><li>QLD: Queensland Dog Breeder Register</li></ul><p><a href="${baseUrl}/breeder-check">Check a breeder number</a></p><p>Once your puppy comes home, you can keep its microchip, vaccination and vet records in one place with iDogs, free for up to two dogs: <a href="${baseUrl}/signup?utm_source=idogs&amp;utm_medium=email&amp;utm_campaign=breeder-check-welcome">start free</a>.</p>${footer(unsubUrl)}`,
  }
}

export async function subscribe(body, { store, mailer, now = () => new Date(), emailEnabled = false, baseUrl }) {
  const email = normaliseEmail(body.email)
  if (!isValidEmail(email)) throw new ApiError(400, 'Please enter a valid email address.')
  if (body.consent !== true) throw new ApiError(400, 'Please tick the box to agree to receive emails.')
  const interests = Array.isArray(body.interests) ? body.interests.filter(i => GUIDE_INTERESTS.includes(i)) : []
  const state = STATES.includes(body.state) ? body.state : null
  const id = subscriberId(email)
  const existing = await store.get(id)
  if (existing?.status === 'confirmed') return { ok: true, status: 'confirmed', emailSent: false }

  const confirmToken = newToken()
  const unsubToken = existing?.unsubscribeToken || newToken()
  const at = now().toISOString()
  await store.set(id, {
    email,
    status: 'pending',
    interests,
    state,
    source: 'breeder_check_tab',
    confirmTokenHash: hash(confirmToken),
    unsubscribeToken: unsubToken,
    consent: {
      channel: 'email_marketing',
      choice: 'opt_in',
      source: 'breeder_check_form',
      checkboxDefault: false,
      policyVersion: GUIDE_POLICY_VERSION,
      consentText: GUIDE_CONSENT_TEXT,
      optedInAt: at,
      confirmedAt: null,
      revokedAt: null,
    },
    createdAt: existing?.createdAt || at,
    updatedAt: at,
  })

  let emailSent = false
  if (emailEnabled) {
    const msg = confirmationEmail({ confirmUrl: confirmLink(baseUrl, id, confirmToken), unsubUrl: unsubscribeLink(baseUrl, id, unsubToken) })
    await mailer({ to: email, ...msg, unsubscribeUrl: unsubscribeLink(baseUrl, id, unsubToken) })
    emailSent = true
  }
  return { ok: true, status: 'pending', emailSent }
}

export async function confirm({ id, token }, { store, mailer, now = () => new Date(), emailEnabled = false, baseUrl }) {
  const doc = id && token ? await store.get(String(id)) : null
  if (!doc || doc.status === 'unsubscribed') return 'invalid'
  if (doc.status === 'confirmed') return 'confirmed'
  if (doc.confirmTokenHash !== hash(token)) return 'invalid'
  const at = now().toISOString()
  await store.set(String(id), { ...doc, status: 'confirmed', confirmTokenHash: null, consent: { ...doc.consent, confirmedAt: at }, updatedAt: at })
  if (emailEnabled) {
    const unsubUrl = unsubscribeLink(baseUrl, id, doc.unsubscribeToken)
    await mailer({ to: doc.email, ...welcomeEmail({ unsubUrl, baseUrl }), unsubscribeUrl: unsubUrl })
  }
  return 'confirmed'
}

export async function unsubscribe({ id, token }, { store, now = () => new Date() }) {
  const doc = id && token ? await store.get(String(id)) : null
  if (!doc || doc.unsubscribeToken !== token) return 'invalid'
  if (doc.status === 'unsubscribed') return 'unsubscribed'
  const at = now().toISOString()
  await store.set(String(id), { ...doc, status: 'unsubscribed', consent: { ...doc.consent, choice: 'opt_out', revokedAt: at }, updatedAt: at })
  return 'unsubscribed'
}
