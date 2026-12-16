import { createHash } from 'node:crypto'
import { mailAllowed } from './resend-policy.js'

export function reminderKey(event) {
  return 'cron/' + createHash('sha256').update(JSON.stringify(event)).digest('hex')
}

async function submitReminder(url, options, event, fetchImpl = fetch) {
  const { to_email } = JSON.parse(options.body)
  if (!mailAllowed('cron', to_email)) return 'rejected'
  try {
    const response = await fetchImpl(url, {
      ...options, redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { ...options.headers, 'x-reminder-key': reminderKey(event) },
    })
    if (!response.ok) {
      // Only explicit pre-delivery refusals can safely release a reservation.
      return [400, 401, 403, 405, 429].includes(response.status) ? 'rejected' : 'unknown'
    }
    const body = await response.json()
    return body?.success === true && !body.error && typeof body.id === 'string' && !!body.id.trim()
      ? 'accepted' : 'unknown'
  } catch {
    // An ambiguous submission must not trigger another send in this run.
    return 'unknown'
  }
}

export async function acceptedReminder(...args) {
  return (await submitReminder(...args)) === 'accepted'
}

// The server-only claim survives a timeout, crash or failed final write.
// Never put this lock in a client-editable medical record.
export async function deliverScheduledEmail({ db, url, options, event, now, frequency, enabled, fetchImpl }) {
  const [, dogId, kind, recordId, due] = event
  const collection = kind === 'vaccine' ? 'vaccineRecords' : kind === 'worming' ? 'wormingRecords' : null
  if (!collection || !enabled || !mailAllowed('cron', JSON.parse(options.body).to_email)) return false
  const record = db.collection(collection).doc(recordId)
  const claim = db.collection('_reminderEmailClaims').doc(reminderKey(event).slice(5))
  const at = now.toISOString()
  const day = at.slice(0, 10)
  const current = snap => snap.exists && snap.data().dogId === dogId && snap.data().nextDue === due
  const blocked = last => last && (frequency !== 'daily' || !(now - new Date(last) >= 20 * 3600000) ||
    String(last).slice(0, 10) === day)
  const reserved = await db.runTransaction(async tx => {
    const [source, existing] = await tx.getAll(record, claim)
    if (!current(source) || blocked(source.data().lastReminderSentAt)) return false
    if (existing.exists && (existing.data().state !== 'accepted' || blocked(existing.data().at))) return false
    tx.set(claim, { state: 'pending', at })
    return true
  })
  if (!reserved) return false

  const outcome = await submitReminder(url, options, [...event, day], fetchImpl)
  await db.runTransaction(async tx => {
    const [source, existing] = await tx.getAll(record, claim)
    if (!existing.exists || existing.data().state !== 'pending' || existing.data().at !== at) {
      throw new Error('Reminder reservation changed')
    }
    if (outcome === 'rejected') {
      tx.delete(claim)
      return
    }
    tx.set(claim, { state: outcome, at })
    if (outcome === 'accepted' && current(source)) {
      tx.update(record, { lastReminderSentAt: at })
    }
  })
  return outcome === 'accepted'
}
