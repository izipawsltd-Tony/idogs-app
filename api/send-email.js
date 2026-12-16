import { isolated, unavailable } from './_lib/sec97-keyless.js'
import { sendResend } from './_lib/resend-policy.js'
import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { createSendEmailHandler, reserve } from './_lib/send-email-handler.js'

if (!isolated() && !getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  })
}

const db = isolated() ? null : getFirestore()
const dogData = snap => snap.exists ? { ...snap.data(), id: snap.id } : null

const send = createSendEmailHandler({
  verifyIdToken: token => getAuth().verifyIdToken(token, true),
  getDog: async id => dogData(await db.collection('dogs').doc(id).get()),
  findDogs: async (uid,email) => {
    const snap = await db.collection('dogs').where('previousOwnerId','==',uid)
      .where('buyerEmail','==',email).where('transferStatus','==','pendingClaim').limit(21).get()
    return snap.size > 20 ? [] : snap.docs.map(dogData)
  },
  getSurvey: async id => (await db.collection('surveyResponses').doc(id).get()).data(),
  markSent: (id,promoCode) => db.collection('surveyResponses').doc(id).update({ status: 'code_sent', promoCode }),
  reserve: (uid, recipient) => reserve(db, uid, recipient),
  sendEmail: async (payload,key,flow) => {
    const response = await sendResend(flow, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
        'Content-Type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: JSON.stringify({ ...payload, from: 'iDogs <noreply@idogs.com.au>' }),
    })
    const data = await response.json()
    return { ok: response.ok && !data.error, id: data.id }
  },
})

export default async function handler(req, res) {
  if (isolated()) return unavailable(res)
  return send(req, res)
}
