import { createHash } from 'node:crypto'
import { mailAllowed, sendResend } from './resend-policy.js'

export function htmlValue(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

// Legacy rows used the original casing. An equality query on the new
// lowercase input cannot prove absence. Require a completed index built
// from a consistent snapshot while legacy writers are disabled.
export const SURVEY_INDEX_VERSION = 'trim-lower-sha256-v1'
export function surveyDigest(email) {
  if (typeof email !== 'string' || !email.trim()) throw new Error('Invalid survey address')
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
}

// Pure mapping only. No database scan or migration in the request path.
export function legacySurveyClaims(rows) {
  const claims = new Map()
  for (const { id, email } of rows) {
    if (!id) throw new Error('Missing survey ID')
    const digest = surveyDigest(email)
    if (!claims.has(digest)) claims.set(digest, { responseId: id })
  }
  return claims
}

// A deterministic claim and response are committed together. No re-send on duplicate POST.
export async function saveSurvey(db, row) {
  const responses = db.collection('surveyResponses')
  const ref = responses.doc()
  const digest = surveyDigest(row.email)
  const index = db.collection('_surveyIndex').doc('legacy')
  const claim = db.collection('_surveyClaims').doc(digest)
  return db.runTransaction(async tx => {
    if ((await tx.get(claim)).exists) return null
    const marker = await tx.get(index)
    if (!marker.exists || marker.data().version !== SURVEY_INDEX_VERSION || marker.data().complete !== true) {
      throw new Error('Survey index unavailable')
    }
    tx.create(claim, { responseId: ref.id })
    tx.create(ref, { ...row, email: row.email.trim().toLowerCase() })
    return ref.id
  })
}

export async function surveyDelivery(flow, id, payload, fetchImpl = fetch) {
  if (!mailAllowed(flow, payload.to)) return 'disabled'
  try {
    const response = await sendResend(flow, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
        'Idempotency-Key': flow + '/' + id,
      },
      body: JSON.stringify(payload),
    }, fetchImpl)
    const data = await response.json()
    return response.ok && !data?.error && typeof data?.id === 'string' && data.id.trim() ? 'accepted' : 'unconfirmed'
  } catch { return 'unconfirmed' }
}
