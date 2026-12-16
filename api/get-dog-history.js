import { isolated, readKeyless } from './_lib/sec97-keyless.js'
// api/get-dog-history.js — immutable former-owner history snapshots
import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { historyResult } from './_lib/history-result.js'

if (!isolated() && !getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    }),
  })
}

const SNAPSHOT_COLLECTION = 'ownershipHistorySnapshots'

export default async function handler(req, res) {
  if (isolated()) return readKeyless(req, res)
  res.setHeader?.('Cache-Control', 'private, no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const authHeader = typeof req.headers?.authorization === 'string' ? req.headers.authorization : ''
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null
  if (!idToken) return res.status(401).json({ error: 'Missing Authorization header' })

  let uid
  try {
    uid = (await getAuth().verifyIdToken(idToken, true)).uid
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' })
  }

  const { action = 'list', dogId } = req.body || {}
  if (!['list', 'detail'].includes(action)) return res.status(400).json({ error: 'Invalid action' })
  if (action === 'detail' && (!dogId || typeof dogId !== 'string')) {
    return res.status(400).json({ error: 'dogId required' })
  }
  const db = getFirestore()

  try {
    // One owner-scoped query avoids requiring an undeployed composite
    // index, and never reads a current owner's dog or child collections.
    const snapshots = await db.collection(SNAPSHOT_COLLECTION).where('fromOwnerId', '==', uid).get()
    const ownAudit = await db.collection('auditLogs').where('tenantId', '==', uid).get()
    const result = historyResult({ snapshots, ownAudit, uid, action, dogId })
    return res.status(result.status).json(result.body)
  } catch (err) {
    console.error('get-dog-history failed')
    return res.status(500).json({ error: 'History load failed' })
  }
}
