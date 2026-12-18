// api/guide-subscribe.js — Breeder Check tab email list.
//   POST {email, consent:true, interests?, state?}  → store as pending (+ confirmation email when enabled)
//   GET  ?action=confirm&id&token                   → confirm (double opt-in), redirect to the tab
//   GET  ?action=unsubscribe&id&token               → unsubscribe, redirect to the tab
// Emails go out only when GUIDE_EMAIL_ENABLED=1 (owner gate). See api/_lib/guide-subscribe.js.
import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { ApiError, parseJsonBody, withApiErrorHandling } from './_lib/http-helpers.js'
import { checkRateLimit, getClientIp, hashClientKey } from './_lib/rate-limit.js'
import { GUIDE_COLLECTION, confirm, subscribe, unsubscribe } from './_lib/guide-subscribe.js'

function store() {
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    })
  }
  const col = getFirestore().collection(GUIDE_COLLECTION)
  return {
    get: async id => { const s = await col.doc(id).get(); return s.exists ? s.data() : null },
    set: (id, data) => col.doc(id).set(data),
  }
}

async function mailer({ to, subject, html, unsubscribeUrl }) {
  const key = process.env.RESEND_API_KEY
  if (!key) throw new Error('RESEND_API_KEY missing')
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      from: 'iDogs <noreply@idogs.com.au>',
      to,
      subject,
      html,
      headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    }),
  })
  if (!r.ok) throw new Error(`Resend ${r.status}`)
}

function baseUrl(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'idogs.com.au'
  return `https://${host}`
}

export default withApiErrorHandling('guide-subscribe', async (req, res) => {
  const deps = { store: store(), mailer, emailEnabled: process.env.GUIDE_EMAIL_ENABLED === '1', baseUrl: baseUrl(req) }
  const action = req.query?.action

  if (req.method === 'GET' && (action === 'confirm' || action === 'unsubscribe')) {
    const params = { id: req.query.id, token: req.query.token }
    const result = action === 'confirm' ? await confirm(params, deps) : await unsubscribe(params, deps)
    res.setHeader('Cache-Control', 'no-store')
    return res.redirect(302, `/breeder-check?email=${result}`)
  }
  // One-click unsubscribe from mail clients (RFC 8058) posts to the same link.
  if (req.method === 'POST' && action === 'unsubscribe') {
    await unsubscribe({ id: req.query.id, token: req.query.token }, deps)
    return res.status(200).json({ ok: true })
  }
  if (req.method !== 'POST') throw new ApiError(405, 'Method not allowed')

  const limit = checkRateLimit(`guide:${hashClientKey(getClientIp(req))}`, 60_000, 5)
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds))
    throw new ApiError(429, 'Too many requests. Please try again shortly.')
  }
  const result = await subscribe(parseJsonBody(req), deps)
  return res.status(200).json(result)
})
