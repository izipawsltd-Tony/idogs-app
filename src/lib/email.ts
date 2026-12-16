// src/lib/email.ts
// Sends email via Vercel serverless /api/send-email (Resend backend)

import { getAuth } from 'firebase/auth'
import { assertClientDelivery } from './outboundDeliveryPolicy'

async function sendEmail(params: Record<string, unknown>) {
  const currentUser = getAuth().currentUser
  if (!currentUser) {
    throw new Error('Must be signed in to send email')
  }
  assertClientDelivery()
  const idToken = await currentUser.getIdToken()

  const res = await fetch('/api/send-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify(params),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error || 'Failed to send email')
  }
  const result = await res.json()
  if (result?.success !== true || !result.id) throw new Error('Email not confirmed')
  return result
}

export async function sendTransferEmail(params: {
  dogId?: string
  buyerEmail: string
  buyerName: string
  dogName: string
  breed: string
  breederName: string
}) {
  return sendEmail(params.dogId
    ? { kind: 'transfer', dogId: params.dogId }
    : { kind: 'transfer', buyerEmail: params.buyerEmail.trim().toLowerCase(), dogName: params.dogName, breed: params.breed })
}

export async function sendReminderEmail(params: {
  ownerEmail: string
  ownerName: string
  date: string
  reminders: string
}) {
  return sendEmail({ kind: 'reminder_digest', date: params.date, reminders: params.reminders })
}

export async function sendSurveyPromo(responseId: string) {
  const result = await sendEmail({ kind: 'survey_promo', responseId })
  if (!result.promoCode) throw new Error('Promo not confirmed')
  return result
}
