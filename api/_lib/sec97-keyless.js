// Dedicated IGV1 read-only path. Never exchange a user token for privileged access.
import { getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { historyResult } from './history-result.js'

const qa = 'idogs-igv1-qa-261201-a7f3'
const puppy = 'prj_tdEJqVvUD8jWOC25KcxEpedbP1Ac'
const demo = 'demo-sec97-closure'
const users = ['sec97-owner', 'sec97-breeder']
const dogs = ['sec97-dog-o', 'sec97-dog-b']
export function isolated(e = process.env) {
  return e.VERCEL_PROJECT_ID === puppy || e.FIREBASE_PROJECT_ID === qa ||
    e.VITE_FIREBASE_PROJECT_ID === qa || e.SEC97_KEYLESS !== undefined
}

export function context(e, host) {
  if (e.VERCEL_ENV !== 'preview' || e.VERCEL_TARGET_ENV !== 'preview' ||
      e.IDOGS_MAIL_MODE !== 'disabled' || e.FIREBASE_PROJECT_ID !== e.VITE_FIREBASE_PROJECT_ID ||
      (e.GCLOUD_PROJECT && e.GCLOUD_PROJECT !== e.FIREBASE_PROJECT_ID) ||
      Object.keys(e).some(k => /PRIVATE_KEY|CLIENT_EMAIL|APPLICATION_CREDENTIALS|RESEND_API_KEY|CLICKSEND|STRIPE_SECRET|CRON_SECRET/.test(k))) return null
  if (e.SEC97_KEYLESS === 'emulator' && !e.VERCEL && !e.VERCEL_PROJECT_ID && !e.VERCEL_URL &&
      e.FIREBASE_PROJECT_ID === demo && e.GCLOUD_PROJECT === demo &&
      e.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9099' && e.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080')
    return { projectId: demo, origin: 'http://127.0.0.1:8080' }
  if (e.SEC97_KEYLESS !== 'igv1' || e.VERCEL !== '1' || e.VERCEL_PROJECT_ID !== puppy ||
      e.FIREBASE_PROJECT_ID !== qa || !host || host !== e.VERCEL_URL ||
      (!/^idogs-puppy-journey-qa-[a-z0-9-]+\.vercel\.app$/.test(host) &&
       !/^idogs-puppy-journey-[a-z0-9]{9}-izipawsltd-tonys-projects\.vercel\.app$/.test(host)) ||
      Object.keys(e).some(k => /EMULATOR/.test(k))) return null
  return { projectId: qa, origin: 'https://firestore.googleapis.com' }
}

function verifier(projectId) {
  const name = 'sec97-' + projectId
  const app = getApps().find(a => a.name === name) || initializeApp({
    projectId, credential: { async getAccessToken() { throw new Error('No service credentials') } },
  }, name)
  return getAuth(app)
}

// Firestore validates the same Firebase token and enforces the fixture session
// cutoff in rules. No Admin Firestore client, writes, storage, or URL input.
async function records(ctx, token, uid, snapshot, run) {
  const name = snapshot ? 'ownershipHistorySnapshots' : 'auditLogs'
  const field = snapshot ? 'fromOwnerId' : 'tenantId'
  const prefix = 'projects/' + ctx.projectId + '/databases/(default)/documents'
  const result = await fetch(ctx.origin + '/v1/' + prefix + ':runQuery', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: name }], limit: 4,
      where: { compositeFilter: { op: 'AND', filters: [
        { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: uid } } },
        { fieldFilter: { field: { fieldPath: 'sec97Run' }, op: 'EQUAL', value: { stringValue: run } } },
      ] } },
    } }),
  })
  if (!result.ok) throw new Error('Read denied')
  const rows = await result.json()
  if (!Array.isArray(rows) || rows.length < 1) throw new Error('Missing query result')
  if (rows.length === 1 && !rows[0].document && rows[0].readTime && !rows[0].error) return { docs: [] }
  if (rows.length >= 4) throw new Error('Fixture limit')
  return { docs: rows.map(row => {
    const d = row.document
    const id = d.name.split('/').pop()
    const f = d.fields
    const dogId = f.dogId.stringValue
    const at = f[snapshot ? 'transferredAt' : 'createdAt'].timestampValue
    if (row.error || d.name !== prefix + '/' + name + '/' + id || !/^sec97-[a-z0-9-]{1,48}$/.test(id) ||
        f.sec97Run?.stringValue !== run || f[field].stringValue !== uid || !dogs.includes(dogId) || !Number.isFinite(Date.parse(at))) throw new Error('Invalid fixture')
    const data = snapshot
      ? { fromOwnerId: uid, dogId, dog: { name: dogId }, transferredAt: at }
      : { tenantId: uid, dogId, action: f.action?.stringValue === 'dog_transferred' ? 'dog_transferred' : '', createdAt: at }
    return { id, data: () => data }
  }) }
}

export async function readKeyless(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  const fail = n => res.status(n).json({ error: 'QA history unavailable' })
  const ctx = context(process.env, req.headers?.host)
  if (!ctx) return fail(503)
  if (req.method !== 'POST') return fail(405)
  const header = req.headers?.authorization
  const token = typeof header === 'string' && /^Bearer (\S{1,8192})$/.exec(header)?.[1]
  if (!token) return fail(401)
  const { action = 'list', dogId } = req.body || {}
  if (!['list','detail'].includes(action) || (action === 'detail' && !dogs.includes(dogId))) return fail(400)
  let claim
  try {
    // Session revocation is enforced on every data read by the dedicated rules.
    claim = await verifier(ctx.projectId).verifyIdToken(token)
  } catch { return fail(401) }
  const uid = claim.uid
  if (typeof claim.sec97Run !== 'string' || !claim.sec97Run.trim() || !users.includes(uid) || claim.sec97qa !== true || claim.email_verified !== true ||
      claim.aud !== ctx.projectId || claim.iss !== 'https://securetoken.google.com/' + ctx.projectId ||
      claim.firebase?.sign_in_provider !== 'password') return fail(403)
  try {
    const snapshots = await records(ctx, token, uid, true, claim.sec97Run)
    const ownAudit = await records(ctx, token, uid, false, claim.sec97Run)
    const result = historyResult({ snapshots, ownAudit, uid, action, dogId })
    return res.status(result.status).json(result.body)
  } catch { return fail(503) }
}

export function unavailable(res) {
  res.setHeader('Cache-Control', 'private, no-store')
  return res.status(503).json({ error: 'Unavailable in read-only QA', sent: false })
}
