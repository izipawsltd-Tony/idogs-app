// Operator-only transport. The browser does not receive Firebase configuration.
import { getAuth } from 'firebase-admin/auth'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { checkTarget } from './closure06.mjs'

const demo = 'demo-sec97-closure'
const allowed = new Set(['_sec97Sessions/sec97-owner','_sec97Sessions/sec97-breeder',
  'ownershipHistorySnapshots/sec97-first','ownershipHistorySnapshots/sec97-latest',
  'ownershipHistorySnapshots/sec97-separate','auditLogs/sec97-transfer'])
const requireTrue = c => { if (!c) throw Error('Invalid QA transport') }
const user = u => u === 'sec97-owner' || u === 'sec97-breeder'
const address = (uid, email) => user(uid) && email.startsWith(uid + '-') && /^[a-f0-9]{24}@example\.invalid$/.test(email.slice(uid.length + 1))

function toField(value) {
  if (value instanceof Date) return { timestampValue: value.toISOString() }
  if (typeof value === 'string') return { stringValue: value }
  if (typeof value === 'boolean') return { booleanValue: value }
  requireTrue(Number.isSafeInteger(value))
  return { integerValue: String(value) }
}
export function operatorFor(app, webKey, preflight, runMark) {
  const project = app.options.projectId
  const local = project === demo
  const guard = () => requireTrue(checkTarget(process.env) && project === process.env.GCLOUD_PROJECT)
  guard()
  const auth = getAuth(app)
  const authBase = local ? 'http://127.0.0.1:9099/identitytoolkit.googleapis.com' : 'https://identitytoolkit.googleapis.com'
  const db = local ? 'http://127.0.0.1:8080' : 'https://firestore.googleapis.com'
  const root = 'projects/' + project + '/databases/(default)/documents'
  const base = db + '/v1/' + root
  const token = async () => local ? 'owner' : (await app.options.credential.getAccessToken()).access_token
  const send = async (url, bearer, data) => {
    guard()
    const headers = { 'Content-Type': 'application/json' }
    if (bearer) headers.Authorization = 'Bearer ' + bearer
    const result = await fetch(url, { method: data ? 'POST' : 'GET', headers,
      body: data ? JSON.stringify(data) : undefined, redirect: 'error', signal: AbortSignal.timeout(6000) })
    return result
  }
  async function commit(write) {
    const result = await send(base + ':commit', await token(), { writes: [write] })
    requireTrue(result.ok)
    const json = await result.json()
    requireTrue(json.writeResults?.length === 1)
    return json.writeResults[0]
  }
  async function owned(uid, email) {
    guard()
    requireTrue(address(uid,email))
    const record = await auth.getUser(uid)
    requireTrue(record.uid === uid && record.email === email)
    return record
  }
  async function query(bearer, uid, snapshot, mark) {
    requireTrue(user(uid) && bearer && bearer !== 'owner' && /^[a-f0-9]{24}$/.test(mark))
    const collectionId = snapshot ? 'ownershipHistorySnapshots' : 'auditLogs'
    const fieldPath = snapshot ? 'fromOwnerId' : 'tenantId'
    return send(base + ':runQuery', bearer, { structuredQuery: {
      from: [{collectionId}], limit: 4, where: { compositeFilter: { op:'AND', filters:[
        { fieldFilter: {field:{fieldPath},op:'EQUAL',value:{stringValue:uid}} },
        { fieldFilter: {field:{fieldPath:'sec97Run'},op:'EQUAL',value:{stringValue:mark}} },
      ] } }
    } })
  }
  async function verifyCloud() {
    if (local || process.platform !== 'win32' || typeof preflight !== 'function') return false
    const evidence = await preflight()
    const cwd = fileURLToPath(new URL('../',import.meta.url))
    const git = (...args) => execFileSync('git',['--no-optional-locks',...args],{cwd,encoding:'utf8',windowsHide:true}).trim()
    const [sha,tree] = git('rev-parse','HEAD','HEAD^{tree}').split(/\s+/)
    // A privileged supervisor must verify isolation outside this Node process.
    if (!evidence || evidence.project !== project || evidence.ticket !== 'QA-CLOSURE-06' ||
        evidence.sha !== sha || evidence.tree !== tree || git('status','--porcelain') ||
        evidence.appBindingVerified !== true || evidence.rollbackReady !== true ||
        ![evidence.remainingReads,evidence.remainingWrites,evidence.remainingDeletes,evidence.remainingUsers].every(Number.isSafeInteger) ||
        evidence.egressVerified !== true || evidence.exclusive !== true ||
        evidence.qaApproved !== true || !Number.isFinite(evidence.checkedAt) ||
        Math.abs(Date.now()-evidence.checkedAt)>60000 || !(evidence.remainingReads>=200) ||
        !(evidence.remainingWrites>=20) || !(evidence.remainingDeletes>=20) ||
        !(evidence.remainingUsers>=2)) return false
    const metadata = async url => {
      const r = await send(url,await token())
      requireTrue(r.ok)
      return r.json()
    }
    const billing=await metadata('https://cloudbilling.googleapis.com/v1/projects/'+project+'/billingInfo')
    requireTrue(billing.projectId===project && billing.billingEnabled===false)
    const database=await metadata('https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)')
    requireTrue(database.freeTier===true && database.type==='FIRESTORE_NATIVE')
    const endpoint='https://firebaserules.googleapis.com/v1/'
    const release=await metadata(endpoint+'projects/'+project+'/releases/cloud.firestore')
    requireTrue(release.rulesetName===evidence.ruleset &&
      /^projects\/(idogs-igv1-qa-261201-a7f3|838123798473)\/rulesets\/[a-zA-Z0-9-]+$/.test(release.rulesetName))
    const current=await metadata(endpoint+release.rulesetName)
    requireTrue(current.source.files.length===1 && current.source.files[0].content===
      readFileSync(new URL('./sec97-keyless.rules',import.meta.url),'utf8')+'\n// sec97 '+runMark+'\n')
    return true
  }
  return Object.freeze({
    project, mark:runMark, scope: local ? 'demo' : 'IGV1-ONLY', preflight:verifyCloud,
    async createUserOnly(uid,email,password) {
      guard()
      requireTrue(address(uid,email))
      try {
        const record = await auth.createUser({ uid,email,password,emailVerified:true })
        requireTrue(record.uid === uid && record.email === email)
      } catch (e) {
        if (e.code === 'auth/uid-already-exists' || e.code === 'auth/email-already-exists') throw Error('Fixture collision')
        await owned(uid,email)
      }
    },
    async claim(uid,mark) {
      await owned(uid,uid+'-'+mark+'@example.invalid')
      await auth.setCustomUserClaims(uid,{ sec97qa:true,sec97Run:mark })
    },
    async signIn(email,password) {
      requireTrue(['sec97-owner','sec97-breeder'].some(uid=>address(uid,email)) && /^[a-f0-9]{56}$/.test(password))
      requireTrue((local && webKey === 'demo-only') || (!local && /^[A-Za-z0-9_-]{20,80}$/.test(webKey)))
      const r = await send(authBase + '/v1/accounts:signInWithPassword?key=' + encodeURIComponent(webKey), null,
        { email,password,returnSecureToken:true })
      requireTrue(r.ok)
      const value = await r.json()
      requireTrue(user(value.localId) && address(value.localId,email) && !!value.idToken)
      return value.idToken
    },
    async verifyActive(id) { guard(); return auth.verifyIdToken(id, true) },
    async createOnly(path, data) {
      requireTrue(allowed.has(path))
      const fields = Object.fromEntries(Object.entries(data).map(([k,v])=>[k,toField(v)]))
      try {
        const result = await commit({update:{ name:root+'/'+path, fields },currentDocument:{exists:false}})
        requireTrue(!!result.updateTime)
        return result.updateTime
      } catch {
        // A lost acknowledgement must never trigger a second write.
        const res = await send(base+'/'+path+'?mask.fieldPaths=sec97Run',await token())
        requireTrue(res.ok)
        const doc = await res.json()
        requireTrue(doc.name===root+'/'+path && doc.updateTime && data.sec97Run &&
          doc.fields?.sec97Run?.stringValue===data.sec97Run)
        return doc.updateTime
      }
    },
    async deleteVersion(path, updateTime) {
      requireTrue(allowed.has(path) && typeof updateTime === 'string' && updateTime.length > 0)
      await commit({ delete:root+'/'+path, currentDocument:{updateTime} })
    },
    async missing(path) {
      requireTrue(allowed.has(path))
      const r = await send(base+'/'+path+'?mask.fieldPaths=sec97Run',await token())
      return r.status === 404 && (await r.json()).error?.status === 'NOT_FOUND'
    },
    async query(id, uid, snapshot, mark) {
      const res = await query(id,uid,snapshot,mark)
      requireTrue(res.ok)
      const rows = await res.json()
      requireTrue(Array.isArray(rows) && rows.length > 0 && rows.length < 4)
      if (rows.length === 1 && rows[0].readTime && !rows[0].document && !rows[0].error) return []
      return rows.map(row => {
        const doc = row.document
        const path = doc.name.slice(root.length+1)
        requireTrue(!row.error && doc.name === root+'/'+path && allowed.has(path) &&
          path.startsWith(snapshot ? 'ownershipHistorySnapshots/' : 'auditLogs/'))
        const data = {}
        for (const key of ['sec97Run','fromOwnerId','tenantId','dogId','action','transferredAt','createdAt']){
          const f = doc.fields[key]
          if (f) data[key] = f.stringValue ?? f.timestampValue
        }
        if (!snapshot) requireTrue(data.action === 'dog_transferred')
        return { id:path.split('/')[1], data }
      })
    },
    async disableOwned(uid,email) {
      await owned(uid,email)
      const r = await auth.updateUser(uid,{ disabled:true })
      requireTrue(r.disabled === true)
    },
    async denied(id,uid,mark) {
      const r = await query(id,uid,true,mark)
      return r.status === 403 && (await r.json()).error?.status === 'PERMISSION_DENIED'
    },
    async deleteOwned(uid,email) {
      const r = await owned(uid,email)
      requireTrue(r.disabled === true)
      await auth.deleteUser(uid)
      try { await auth.getUser(uid); throw Error('User still present') }
      catch (err) { requireTrue(err.code === 'auth/user-not-found') }
    },
  })
}
