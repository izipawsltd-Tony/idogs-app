import { createHash } from 'node:crypto'
import { outboundDeliveryPolicy } from './outbound-delivery-policy.js'
import { checkCronAuth } from './cron-auth.js'
import { surveyAdmin } from './survey-access.js'
import { mailAllowed } from './resend-policy.js'
import { reminderKey } from './reminder-email.js'

export const TRANSFER_EMAIL_ACTION_URL = 'https://idogs.com.au/login'
export const TRANSFER_EMAIL_ACTION_LABEL = 'Access your dog →'
export const REMINDERS_ACTION_URL = 'https://idogs.com.au/app/reminders'

// Mirrors src/lib/transferEmailCopy.ts (api/ is plain JS).
export function buildTransferEmailMessage(p) {
  return `${p.breederName} has transferred ownership of ${p.dogName} (${p.breed}) to you.

Sign in to iDogs using this email address to access your dog's profile, health records, documents and digital passport.

New to iDogs? Create your free account using this same email address and your dog will appear automatically.`
}

export const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
))

const oneLine = (s, max) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)
const clip = (s, max) => String(s ?? '').slice(0, max)

export function renderEmailHtml({ to_name, messageHtml, action_url, action_label }) {
  return `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; color: #1A1917;">
            <div style="margin-bottom: 24px;">
              <span style="display: inline-block; background: #085041; color: white; font-size: 14px; font-weight: 600; padding: 6px 14px; border-radius: 20px;">🐾 iDogs</span>
            </div>
            <p style="font-size: 16px; color: #5C5A54; margin-bottom: 20px;">Hi ${escapeHtml(to_name) || 'there'},</p>
            <div style="font-size: 15px; line-height: 1.7; color: #1A1917; white-space: pre-line; margin-bottom: 24px;">${messageHtml}</div>
            ${action_url ? `<div style="margin-bottom: 32px;"><a href="${escapeHtml(action_url)}" style="display: inline-block; background: #085041; color: white; font-size: 14px; font-weight: 600; padding: 12px 24px; border-radius: 10px; text-decoration: none;">${escapeHtml(action_label || 'Open iDogs →')}</a></div>` : ''}
            <hr style="border: none; border-top: 1px solid #E2DFD8; margin: 24px 0;" />
            <p style="font-size: 12px; color: #9A9891;">iDogs · Every dog's story, forever · <a href="https://idogs.com.au" style="color: #085041;">idogs.com.au</a></p>
          </div>
        `
}


const address = s => typeof s === 'string' && s.length <= 254 && /^[^\s<>,;:"\\@\x00-\x1f]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)
const docId = s => typeof s === 'string' && /^[\w-]{1,128}$/.test(s)
const hash = value => createHash('sha256').update(value).digest('hex')
const invalid = { status: 400 }
const denied = { status: 403 }
const missing = { status: 401 }
const PROMO_CODE = 'EARLYBREEDER3M'

// Legacy mobile builds send rendered text. Match their templates only as
// lookup hints. Never forward their HTML, subject, URLs or recipient.
async function resolve(req, deps) {
  const b = req.body
  if (!b || typeof b !== 'object' || Array.isArray(b)) return invalid
  if (req.headers?.['x-cron-secret'] !== undefined) {
    if (!process.env.CRON_SECRET?.trim() || req.headers.authorization || !checkCronAuth(req).authorized) return missing
    if (!address(b.to_email) || typeof b.message !== 'string' || !b.message.trim() ||
        b.message.length > 100000 || typeof b.subject !== 'string' || !b.subject.trim()) return invalid
    const key = req.headers['x-reminder-key'] ?? reminderKey([b.to_email, b.subject, b.message])
    if (typeof key !== 'string' || !/^cron\/[a-f0-9]{64}$/.test(key)) return invalid
    return { key, email: { to_email: b.to_email, to_name: oneLine(b.to_name,120),
      subject: oneLine(b.subject,200), messageHtml: b.message } }
  }
  const auth = req.headers?.authorization
  if (typeof auth !== 'string' || !/^Bearer \S+$/.test(auth)) return missing
  let user
  try { user = await deps.verifyIdToken(auth.slice(7)) } catch { return missing }
  if (!user?.uid) return missing
  const uid = user.uid
  const legacy = b.kind === undefined
  if (b.kind === 'survey_promo') {
    if (!surveyAdmin(user)) return denied
    if (!docId(b.responseId) || Object.keys(b).length !== 2) return invalid
    const survey = await deps.getSurvey(b.responseId)
    if (!survey || !['pending','approved'].includes(survey.status) || !address(survey.email)) return denied
    return { uid, surveyId: b.responseId, key: 'survey/' + b.responseId,
      email: { to_email: survey.email, to_name: oneLine(survey.name,120),
        subject: '🎁 Your 3-month free promo code for iDogs',
        messageHtml: promoHtml(survey), custom: true } }
  }
  const prefix = 'iDogs — Upcoming reminders for '
  const intro = 'You have upcoming reminders:\n\n'
  if (b.kind === 'reminder_digest' || (legacy && b.action_url === REMINDERS_ACTION_URL &&
      typeof b.subject === 'string' && b.subject.startsWith(prefix) &&
      typeof b.message === 'string' && b.message.startsWith(intro))) {
    if (!address(user.email) || user.email_verified !== true) return denied
    const date = legacy ? b.subject.slice(prefix.length) : b.date
    const reminders = legacy ? b.message.slice(intro.length) : b.reminders
    if (typeof date !== 'string' || !date.trim() || typeof reminders !== 'string' || !reminders.trim()) return invalid
    return { uid, email: { to_email: user.email, to_name: oneLine(user.name,120),
      subject: prefix + oneLine(date,40), messageHtml: escapeHtml(intro + clip(reminders,5000)),
      action_url: REMINDERS_ACTION_URL, action_label: 'Open iDogs →' } }
  }
  if (b.kind !== 'transfer' && !(legacy && b.action_url === TRANSFER_EMAIL_ACTION_URL &&
      b.action_label === TRANSFER_EMAIL_ACTION_LABEL && typeof b.message === 'string')) return denied
  const eligible = d => d && d.previousOwnerId === uid && d.transferStatus === 'pendingClaim' &&
    d.status === 'transferred' && address(d.buyerEmail) && d.transferredAt
  let dog
  if (!legacy && b.dogId !== undefined) {
    if (!docId(b.dogId)) return invalid
    dog = await deps.getDog(b.dogId)
  } else {
    const buyer = legacy ? b.to_email : b.buyerEmail
    if (!address(buyer)) return invalid
    const email = buyer.toLowerCase()
    const candidates = await deps.findDogs(uid, email)
    const matches = candidates.filter(d => eligible(d) && d.buyerEmail.toLowerCase() === email &&
      (legacy ? b.message.endsWith(buildTransferEmailMessage({ breederName: '', dogName: d.name, breed: d.breed }))
        : b.dogName === d.name && b.breed === d.breed))
    if (matches.length !== 1) return denied
    dog = matches[0]
  }
  if (!eligible(dog)) return denied
  const breederName = oneLine(user.name || 'Your breeder',120)
  const dogName = oneLine(dog.name || 'your dog',120)
  return { uid, key: 'transfer/' + hash(JSON.stringify([dog.id, dog.transferredAt, uid])),
    email: { to_email: dog.buyerEmail, to_name: oneLine(dog.buyerName,120),
      subject: oneLine(`${breederName} has transferred ${dogName} to you on iDogs`,200),
      messageHtml: escapeHtml(buildTransferEmailMessage({ breederName, dogName, breed: oneLine(dog.breed,120) })),
      action_url: TRANSFER_EMAIL_ACTION_URL, action_label: TRANSFER_EMAIL_ACTION_LABEL } }
}

// Use separate, hashed account and destination budgets. A failed transaction
// must never silently grant permission to send.
export async function reserve(db, uidHash, recipientHash) {
  const limits = db.collection('_emailLimits')
  const refs = [limits.doc('user-' + uidHash), limits.doc('to-' + recipientHash)]
  return db.runTransaction(async tx => {
    const now = Date.now()
    const snapshots = await tx.getAll(...refs)
    const counts = snapshots.map(s => {
      const recent = s.exists ? s.data().recent : []
      if (!Array.isArray(recent) || !recent.every(Number.isFinite)) throw new Error('Invalid quota record')
      return recent.filter(time => time > now - 60000)
    })
    if (counts[0].length >= 10 || counts[1].length >= 3) return false
    refs.forEach((ref,i) => tx.set(ref, { recent: [...counts[i], now], expiresAt: new Date(now + 120000) }))
    return true
  })
}

export function createSendEmailHandler(deps) {
  return async (req,res) => {
    const fail = status => res.status(status).json({ success: false, error: 'Email unavailable' })
    if (req.method !== 'POST') return fail(405)
    // Missing credentials must not disclose whether this target can send.
    // Leave credential verification and the delivery controls in place.
    const cron = req.headers?.['x-cron-secret']
    const bearer = req.headers?.authorization
    if (cron !== undefined) {
      if (bearer !== undefined || typeof cron !== 'string' ||
          !cron.trim() || !checkCronAuth(req).authorized) return fail(401)
    } else if (typeof bearer !== 'string' || !/^Bearer \S+$/.test(bearer)) return fail(401)
    if (!outboundDeliveryPolicy().allowed || !/^re_[A-Za-z0-9_-]{12,}$/.test(process.env.RESEND_API_KEY || '')) return fail(503)
    try {
      const { status, uid, email, key, surveyId } = await resolve(req, deps)
      if (status) return fail(status)
      const flow = !uid ? 'cron' : surveyId ? 'promo' : key ? 'transfer' : 'digest'
      if (!mailAllowed(flow, email.to_email)) return fail(503)
      if (uid && (await deps.reserve(hash(uid), hash(email.to_email.toLowerCase()))) !== true) return fail(429)
      const result = await deps.sendEmail({ to: [email.to_email], subject: email.subject,
        html: email.custom ? email.messageHtml : renderEmailHtml(email) }, key, flow)
      if (result?.ok !== true || typeof result.id !== 'string' || !result.id.trim()) return fail(502)
      if (surveyId) await deps.markSent(surveyId, PROMO_CODE)
      return res.status(200).json({ success: true, id: result.id, ...(surveyId ? { promoCode: PROMO_CODE } : {}) })
    } catch {
      return fail(503)
    }
  }
}

function promoHtml(response) {
  return `<div style="font-family:sans-serif;max-width:560px;margin:0 auto">
              <div style="background:#2E7D4E;padding:24px;border-radius:12px 12px 0 0;text-align:center">
                <span style="font-size:32px">🐾</span>
                <h1 style="color:#fff;font-size:22px;margin:8px 0 0">Your promo code is here!</h1>
              </div>
              <div style="background:#fff;padding:28px;border:1px solid #E2DFD8;border-top:none;border-radius:0 0 12px 12px">
                <p style="color:#5C5A54;font-size:15px;line-height:1.6">Hi ${escapeHtml(oneLine(response.name,120))},</p>
                <p style="color:#5C5A54;font-size:15px;line-height:1.6">
                  Thank you so much for your valuable feedback. Here is your <strong>3-month free promo code</strong>:
                </p>
                <div style="background:#F3F8F4;border:2px dashed #2E7D4E;border-radius:12px;padding:20px;text-align:center;margin:20px 0">
                  <div style="font-size:28px;font-weight:700;color:#2E7D4E;letter-spacing:0.1em">${PROMO_CODE}</div>
                  <div style="font-size:13px;color:#5C5A54;margin-top:6px">3 months free on any paid plan · Expires Dec 31, 2026</div>
                </div>
                <p style="color:#5C5A54;font-size:14px;line-height:1.6">
                  <strong>How to use:</strong><br/>
                  1. <a href="https://idogs.com.au/signup" style="color:#2E7D4E">Create your free account</a> (or log in)<br/>
                  2. Go to Billing → choose a plan<br/>
                  3. Enter code <strong>${PROMO_CODE}</strong> at checkout
                </p>
                <p style="color:#5C5A54;font-size:14px;line-height:1.6">
                  I would also love to have a 20-minute call to learn more about your breeding workflow.
                  Would you be open to that? Simply reply to this email and we will find a time.
                </p>
                <p style="color:#9A9891;font-size:13px;margin-top:24px">
                  Tony Ngo<br/>
                  Founder, iDogs · iziPaws Pty Ltd<br/>
                  info@izipaws.com.au
                </p>
              </div>
            </div>`
}
