// Trusted side only. No general URL, arbitrary Firebase request or token RPC.
import { openSync, writeSync, fsyncSync, closeSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { historyResult } from '../api/_lib/history-result.js'

const demo = 'demo-sec97-closure'
const igv = 'idogs-igv1-qa-261201-a7f3'
const users = ['sec97-owner', 'sec97-breeder']
const dogs = ['sec97-dog-o', 'sec97-dog-b']
const rules = '_sec97Sessions/'
const fail = () => { throw Error('QA request denied') }
const check = condition => { if (!condition) fail() }
const routes = Object.freeze({
  'list': {}, 'owner-detail': { dogId: dogs[0] }, 'breeder-detail': { dogId: dogs[1] }
})
export function checkTarget(e) {
  if (e.VERCEL || e.VERCEL_ENV || e.IDOGS_MAIL_MODE !== 'disabled' || !e.GCLOUD_PROJECT ||
      e.FIREBASE_PROJECT_ID !== e.GCLOUD_PROJECT ||
      Object.keys(e).some(k => /PRIVATE_KEY|CLIENT_EMAIL|APPLICATION_CREDENTIALS|RESEND|CLICKSEND|STRIPE|CRON_SECRET|HTTPS?_PROXY|TLS_REJECT_UNAUTHORIZED|NODE_EXTRA_CA_CERTS/i.test(k))) return false
  if (e.GCLOUD_PROJECT === demo)
    return e.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080' && e.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9099'
  return e.GCLOUD_PROJECT === igv && e.SEC97_WINDOW === 'QA-CLOSURE-06' &&
    !Object.keys(e).some(k => /EMULATOR/.test(k))
}

// Only the trusted parent owns this directory. Never remove or reopen an existing ledger.
function ledger() {
  const file = process.env.GCLOUD_PROJECT === demo
    ? fileURLToPath(new URL('./sec97-hosted-once.jsonl', import.meta.url))
    : 'C:/Users/Tom/AppData/Local/iDogs-V9-SEC-RESEND-01/QA-CLOSURE-06-hosted-once.jsonl'
  const fd = openSync(file, 'wx', 0o600)
  return {
    add(phase, payload = {}) {
      const line = JSON.stringify({ phase, time: Date.now(), ...payload }) + '\n'
      check(writeSync(fd, line) === Buffer.byteLength(line))
      fsyncSync(fd)
    },
    close() { closeSync(fd) },
  }
}

export async function withFixtures(operator, run) {
  const env = process.env
  const project = env.GCLOUD_PROJECT
  check(checkTarget(env) && operator.project === project && typeof run === 'function')
  const local = project === demo
  // Real access requires a separate, reviewed provisioning supervisor.
  check(local || (operator.scope === 'IGV1-ONLY' && await operator.preflight() === true))
  const mark = local ? randomBytes(12).toString('hex') : operator.mark
  check(typeof mark === 'string' && /^[0-9a-f]{24}$/.test(mark))
  const log = ledger()
  const started = performance.now()
  const end = Date.now() + 720000
  const valid = () => checkTarget(env) && env.GCLOUD_PROJECT === project &&
    performance.now() - started < 720000 && Date.now() < end
  const owned = new Map()
  const uncertain = new Set()
  const docs = new Map()
  const tokens = new Map()
  let reads = 0, writes = 0, deletes = 0, attempts = 0, busy = false, accepting = false
  let active = null, completed = false, clean = true
  function event(phase, details) {
    try { log.add(phase, details) } catch { clean = false }
  }
  function reserve(r, w, d) {
    check(reads + r <= 200 && writes + w <= 20 && deletes + d <= 20)
    reads += r; writes += w; deletes += d
    event('reserved', { reads, writes, deletes, attempts })
  }
  async function grantDoc(path, data) {
    check(valid() && clean)
    reserve(1, 1, 0)
    log.add('creating-doc', { path })
    uncertain.add(path)
    const version = await operator.createOnly(path, { ...data, sec97Run: mark })
    docs.set(path, version)
    uncertain.delete(path)
    log.add('created-doc', { path, version })
  }
  async function verify(uid) {
    check(valid() && clean)
    const c = await operator.verifyActive(tokens.get(uid))
    check(c.uid === uid && users.includes(uid) && c.sec97qa === true && c.sec97Run === mark &&
      c.email_verified === true && c.firebase?.sign_in_provider === 'password' &&
      c.iss === 'https://securetoken.google.com/' + project && c.aud === project &&
      Number.isInteger(c.auth_time) && c.auth_time * 1000 <= Date.now() + 5000 &&
      c.auth_time * 1000 + 900000 > Date.now() && valid())
    return c.auth_time
  }
  const query = async (uid, snapshot) => {
    const rows = await operator.query(tokens.get(uid), uid, snapshot, mark)
    check(rows.length < 4)
    return { docs: rows.map(({ id, data }) => {
      const field = snapshot ? 'fromOwnerId' : 'tenantId'
      const collection = snapshot ? 'ownershipHistorySnapshots/' : 'auditLogs/'
      check(docs.has(collection + id) && data.sec97Run === mark && data[field] === uid && dogs.includes(data.dogId))
      const date = data[snapshot ? 'transferredAt' : 'createdAt']
      check(typeof date === 'string' && Number.isFinite(Date.parse(date)))
      const cleanRow = snapshot ? { dog: { name: data.dogId }, fromOwnerId: uid, dogId: data.dogId, transferredAt: date }
        : { action: 'dog_transferred', tenantId: uid, dogId: data.dogId, createdAt: date }
      return { id, data: () => cleanRow }
    }) }
  }
  async function execute(uid, op) {
    await verify(uid)
    const snapshots = await query(uid, true)
    await verify(uid)
    const ownAudit = await query(uid, false)
    await verify(uid)
    const { dogId } = routes[op]
    return historyResult({ snapshots, ownAudit, uid, dogId, action: dogId ? 'detail' : 'list' })
  }
  async function request(uid, op) {
    if (!accepting || !valid() || busy || attempts >= 12 || !users.includes(uid) ||
        typeof op !== 'string' || !Object.hasOwn(routes, op)) return { status: 403 }
    attempts++
    busy = true
    try {
      reserve(12, 0, 0)
      active = execute(uid, op)
      const value = await active
      return accepting && valid() ? value : { status: 503 }
    } catch { return { status: 503 } }
    finally { busy = false; active = null }
  }
  async function remove(path) {
    if (!docs.has(path)) return
    reserve(1, 0, 1)
    await operator.deleteVersion(path, docs.get(path))
    check(await operator.missing(path))
    docs.delete(path)
    event('removed-doc', { path })
  }
  async function cleanup(fn) {
    try { await fn() } catch { clean = false }
  }
  try {
    log.add('started', { project, mark, end })
    for (const uid of users) {
      const email = uid + '-' + mark + '@example.invalid'
      const password = randomBytes(28).toString('hex')
      check(valid())
      log.add('creating-user', { uid })
      uncertain.add(uid)
      await operator.createUserOnly(uid, email, password)
      owned.set(uid, email)
      uncertain.delete(uid)
      log.add('created-user', { uid })
      await operator.claim(uid, mark)
      tokens.set(uid, await operator.signIn(email, password))
      const authTime = await verify(uid)
      await grantDoc(rules + uid, { active: true, authTime, revokedThrough: 0, expiresAt: new Date(end) })
    }
    for (const [id, uid, t] of [['first', users[0], 1], ['latest', users[0], 2], ['separate', users[1], 3]])
      await grantDoc('ownershipHistorySnapshots/sec97-' + id, { dogId: dogs[0], fromOwnerId: uid, transferredAt: new Date(t * 1000) })
    await grantDoc('auditLogs/sec97-transfer', { dogId: dogs[1], tenantId: users[1], action: 'dog_transferred', createdAt: new Date(4000) })
    accepting = true
    // Only the trusted controller selects a fixture. The client has no UID input.
    await run(Object.freeze(users.map(uid => op => request(uid, op))))
    check(attempts > 0 && !busy && valid())
    completed = true
  } finally {
    accepting = false
    if (active) await cleanup(() => active)
    for (const uid of owned.keys()) await cleanup(() => remove(rules + uid))
    for (const [uid, email] of owned) await cleanup(async () => {
      await operator.disableOwned(uid, email)
      event('disabled', { uid })
    })
    for (const [uid, token] of tokens) await cleanup(async () => {
      reserve(6, 0, 0)
      check(await operator.denied(token, uid, mark))
      event('old-token-denied', { uid })
    })
    tokens.clear()
    for (const path of [...docs.keys()]) if (!path.startsWith(rules)) await cleanup(() => remove(path))
    for (const [uid, email] of owned) await cleanup(async () => {
      await operator.deleteOwned(uid, email)
      owned.delete(uid)
      event('removed-user', { uid })
    })
    clean = clean && !docs.size && !owned.size && !uncertain.size
    event('finished', { completed, clean, attempts, reads, writes, deletes, unresolved: [...uncertain,...docs.keys(),...owned.keys()] })
    log.close()
    if (!clean) throw Error('QA cleanup incomplete')
  }
  return { attempts, reads, writes, deletes, clean }
}
