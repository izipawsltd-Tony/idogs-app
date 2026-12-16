import { isolated, unavailable } from './_lib/sec97-keyless.js'
// FAST-TRACK-03. Pause intake before reading a body or initializing Firebase.
import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getAuth } from 'firebase-admin/auth'
import { readSurvey } from './_lib/survey-access.js'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method === 'POST') {
    return res.status(503).json({ error: 'Survey temporarily unavailable', code: 'SURVEY_PAUSED' })
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  if (isolated()) return unavailable(res)
  try {
    if (!isolated() && !getApps().length) {
      initializeApp({
        credential: cert({
          projectId: process.env.FIREBASE_PROJECT_ID,
          clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
          privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
        }),
      })
    }
    return await readSurvey(req, res, token => getAuth().verifyIdToken(token, true),
      getFirestore().collection('surveyResponses'))
  } catch {
    return res.status(503).json({ error: 'Survey unavailable' })
  }
}
