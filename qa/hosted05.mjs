// Local QA harness only. Not an application route. Its trusted caller owns
// sign-in, the review ledger, expiry/cleanup and the outbound firewall.
import { createServer } from 'node:http'
import { performance } from 'node:perf_hooks'
import { getAuth } from 'firebase-admin/auth'
import { historyResult } from '../api/_lib/history-result.js'

const demo = 'demo-sec97-closure'
const liveQA = 'idogs-igv1-qa-261201-a7f3'
const owners = ['sec97-owner', 'sec97-breeder']
const dogs = ['sec97-dog-o', 'sec97-dog-b']
const local = '127.0.0.1'
const windowMs = 12 * 60_000
let started = false

export function resolveTarget(project, env) {
  if (env.VERCEL || env.VERCEL_ENV || env.VERCEL_PROJECT_ID || env.IDOGS_MAIL_MODE !== 'disabled' ||
      env.FIREBASE_PROJECT_ID !== project || env.GCLOUD_PROJECT !== project ||
      Object.keys(env).some(k => /PRIVATE_KEY|CLIENT_EMAIL|APPLICATION_CREDENTIALS|RESEND|CLICKSEND|STRIPE|CRON_SECRET/.test(k))) return null
  if (project === demo && env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080' &&
      env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9099') return 'http://127.0.0.1:8080'
  if (project === liveQA && env.SEC97_WINDOW === 'HOSTED-QA-05' &&
      !Object.keys(env).some(k => /EMULATOR/.test(k))) return 'https://firestore.googleapis.com'
  return null
}

async function readRows(origin, project, uid, token, snapshot) {
  const collectionId = snapshot ? 'ownershipHistorySnapshots' : 'auditLogs'
  const fieldPath = snapshot ? 'fromOwnerId' : 'tenantId'
  const path = 'projects/' + project + '/databases/(default)/documents'
  const response = await fetch(origin + '/v1/' + path + ':runQuery', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId }], limit: 4,
      where: { fieldFilter: { field: { fieldPath }, op: 'EQUAL', value: { stringValue: uid } } },
    } }),
  })
  if (!response.ok) throw Error('Denied')
  const rows = await response.json()
  if (!Array.isArray(rows) || !rows.length || rows.length >= 4) throw Error('Bad count')
  if (rows.length === 1 && rows[0].readTime && !rows[0].document && !rows[0].error) return { docs: [] }
  return { docs: rows.map(row => {
    const { name, fields } = row.document
    const id = name.split('/').pop()
    const at = fields[snapshot ? 'transferredAt' : 'createdAt'].timestampValue
    const dogId = fields.dogId.stringValue
    if (row.error || name !== path + '/' + collectionId + '/' + id || !/^sec97-[a-z0-9-]{1,48}$/.test(id) ||
        fields[fieldPath].stringValue !== uid || !dogs.includes(dogId) || !Number.isFinite(Date.parse(at))) throw Error('Fixture mismatch')
    const data = snapshot ? { dogId, dog: { name: dogId }, fromOwnerId: uid, transferredAt: at }
      : { dogId, tenantId: uid, action: fields.action?.stringValue === 'dog_transferred' ? 'dog_transferred' : '', createdAt: at }
    return { id, data: () => data }
  }) }
}

export async function startWindow(app, deadline) {
  const project = app.options.projectId
  const origin = resolveTarget(project, process.env)
  const now = Date.now()
  if (started || !origin || !Number.isSafeInteger(deadline) || deadline <= now || deadline - now > windowMs)
    throw Error('Window unavailable')
  const auth = getAuth(app)
  const stop = performance.now() + deadline - now
  const valid = () => Date.now() < deadline && performance.now() < stop && resolveTarget(project, process.env) === origin
  started = true
  let attempts = 0, busy = false, session = null, address
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const reply = (status, data = { error: 'Unavailable' }) => {
      res.statusCode = status
      res.end(JSON.stringify(data))
    }
    if (!valid() || !session) return reply(503)
    if (req.method === 'GET' && req.headers.host === address && req.socket.remoteAddress === local &&
        !req.headers.authorization && !req.headers.cookie && !req.headers.origin &&
        ['none', 'same-origin'].includes(req.headers['sec-fetch-site'])) {
      if (req.url === '/') {
        res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        return res.end('<!doctype html><html lang="en"><title>iDogs QA</title><h1>Fixture history</h1><button>Read history</button><pre aria-live="polite"></pre><script src="/qa.js"></script></html>')
      }
      if (req.url === '/qa.js') {
        res.setHeader('Content-Type', 'text/javascript')
        return res.end(`document.querySelector('button').onclick = async () => {
          const out = document.querySelector('pre')
          out.textContent = 'Reading…'
          try {
            const r = await fetch('/history', { method:'POST', credentials:'omit', redirect:'error', headers:{'X-Sec97':'history'} })
            out.textContent = r.ok ? JSON.stringify(await r.json(), null, 2) : 'Unavailable'
          } catch { out.textContent = 'Unavailable' }
        }`)
      }
    }
    if (req.socket.remoteAddress !== local || req.headers.host !== address ||
        req.headers.origin !== 'http://' + address || req.headers['x-sec97'] !== 'history' ||
        req.headers.authorization || req.headers.cookie || req.headers['transfer-encoding'] ||
        Number(req.headers['content-length'] || 0) !== 0) return reply(403)
    if (req.method !== 'POST') return reply(405)
    const dogId = dogs.find(d => req.url === '/history/' + d)
    if (!dogId && req.url !== '/history') return reply(404)
    if (busy || attempts >= 12) return reply(429)
    busy = true
    attempts++
    const current = session
    const { uid, token } = current
    try {
      const check = async () => {
        if (current !== session || !valid()) throw Error('Expired')
        const claims = await auth.verifyIdToken(token, true)
        if (!valid() || current !== session || claims.uid !== uid || claims.sec97qa !== true ||
            claims.email_verified !== true || claims.aud !== project || claims.iss !== 'https://securetoken.google.com/' + project ||
            claims.firebase?.sign_in_provider !== 'password' || !Number.isInteger(claims.auth_time) ||
            claims.auth_time * 1000 + 900000 <= Date.now()) throw Error('Session denied')
      }
      await check()
      const snapshots = await readRows(origin, project, uid, token, true)
      await check()
      const ownAudit = await readRows(origin, project, uid, token, false)
      await check()
      const result = historyResult({ snapshots, ownAudit, uid, action: dogId ? 'detail' : 'list', dogId })
      return reply(result.status, result.body)
    } catch { return reply(503) }
    finally { busy = false }
  })
  server.requestTimeout = 5000
  server.headersTimeout = 5000
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, local, resolve) })
  address = local + ':' + server.address().port
  const shutdown = () => { session = null; server.close(); server.closeAllConnections() }
  const timer = setTimeout(shutdown, Math.max(1, deadline - Date.now()))
  timer.unref()
  return {
    address,
    bindFixture(uid, token) {
      session = null
      if (busy || !valid() || !owners.includes(uid) || typeof token !== 'string' || !token || token.length > 8192)
        throw Error('Invalid fixture')
      session = { uid, token }
    },
    usage: () => ({ attempts, reservedReads: attempts * 12 }),
    close() { clearTimeout(timer); shutdown() },
  }
}
