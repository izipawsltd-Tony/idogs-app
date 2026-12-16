// Exclusive to an isolated Linux container. Never imported by a Vercel entry point.
import { networkInterfaces } from 'node:os'
import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { historyResult } from '../api/_lib/history-result.js'

export const project = 'demo-sec97-final'
export const users = Object.freeze(['sec97-owner', 'sec97-breeder'])
const expected = {
  GCLOUD_PROJECT: project, FIREBASE_PROJECT_ID: project, VITE_FIREBASE_PROJECT_ID: project,
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  IDOGS_MAIL_MODE: 'disabled', VITE_FIREBASE_EMULATOR: '1'
}
export function assertLocal(env = process.env) {
  if (process.platform !== 'linux' || process.getuid() !== 65534 ||
      Object.keys(networkInterfaces()).some(key => key !== 'lo') ||
      Object.entries(expected).some(([k,v]) => env[k] !== v) ||
      Object.keys(env).some(k => /^(VERCEL|GOOGLE_APPLICATION_CREDENTIALS|FIREBASE_(PRIVATE_KEY|CLIENT_EMAIL|CONFIG)|RESEND|CLICKSEND|STRIPE|SMS_|CRON_|AWS_|IDOGS_MAIL_(FLOWS|TEST_TO))/.test(k)))
    throw new Error('Requires isolated demo emulators')
}
export function openLocal() {
  assertLocal()
  const app = initializeApp({ projectId: project }, 'offline-qa')
  return { app, auth:getAuth(app), db:getFirestore(app) }
}

function safeRow(doc,field,uid) {
  const row=doc.data()
  if (row[field] !== uid) throw new Error('Scope')
  const snapshot=field==='fromOwnerId'
  const raw=snapshot ? row.transferredAt : row.createdAt
  const iso=raw?.toDate?.().toISOString() ?? raw
  if (typeof iso !== 'string' || !Number.isFinite(Date.parse(iso))) throw new Error('Time')
  const time=new Date(iso).toISOString()
  const data=snapshot
    ? {fromOwnerId:uid, dogId:row.dogId, dog:{name:row.dog?.name}, transferredAt:time}
    : {tenantId:uid, action:row.action, dogId:row.dogId, dogName:row.dogName, createdAt:time}
  if (snapshot || data.action==='dog_transferred') {
    if (typeof data.dogId!=='string' || !data.dogId ||
        typeof (snapshot ? data.dog.name : data.dogName)!=='string') throw new Error('Schema')
  }
  return {id:doc.id, data:()=>data}
}

export async function history({auth,db},bearer,body) {
  assertLocal()
  const reject=status=>({status,body:{error:'Unavailable'}})
  const token=typeof bearer==='string' && /^Bearer (\S+)$/.exec(bearer)?.[1]
  if (!token) return reject(401)
  if (!body || Array.isArray(body) || typeof body!=='object' ||
      Object.keys(body).some(k=>!['action','dogId'].includes(k))) return reject(400)
  const {action='list',dogId}=body
  if (!['list','detail'].includes(action) || (action==='detail' &&
      (typeof dogId!=='string' || !/^[a-z0-9-]{1,64}$/.test(dogId)))) return reject(400)
  let identity
  try { identity=await auth.verifyIdToken(token,true) }
  catch (error) {
    return reject(['auth/id-token-revoked','auth/user-disabled','auth/user-not-found',
      'auth/id-token-expired','auth/argument-error','auth/invalid-id-token'].includes(error.code)?401:503)
  }
  const {uid}=identity
  if (identity.aud!==project || identity.iss!=='https://securetoken.google.com/'+project ||
      identity.email_verified!==true || identity.sec97qa!==true || !users.includes(uid)) return reject(403)
  async function read(collection,field) {
    const result=await db.collection(collection).where(field,'==',uid).limit(21).get()
    if (result.size>20) throw new Error('Quota')
    return {docs:result.docs.map(doc=>safeRow(doc,field,uid))}
  }
  try {
    const snapshots=await read('ownershipHistorySnapshots','fromOwnerId')
    const ownAudit=await read('auditLogs','tenantId')
    return historyResult({snapshots,ownAudit,uid,action,dogId})
  } catch { return reject(503) }
}

// Only one URL. No generic forwarding, static hosting, provider or admin routes.
export function localHandler(context) {
  assertLocal()
  return async (req,res)=>{
    res.setHeader('Content-Type','application/json')
    res.setHeader('Cache-Control','no-store')
    function send(code,payload={error:'Unavailable'}) {
      res.writeHead(code)
      res.end(JSON.stringify(payload))
    }
    if (req.socket.remoteAddress!=='127.0.0.1' || req.url!=='/api/get-dog-history') return send(404)
    if (req.method!=='POST') return send(405)
    if (req.headers['content-type']!=='application/json') return send(415)
    try {
      let input=''
      req.setEncoding('utf8')
      for await (const part of req) {
        input+=part
        if (Buffer.byteLength(input)>2048) return send(413)
      }
      const result=await history(context,req.headers.authorization,JSON.parse(input))
      send(result.status,result.body)
    } catch (e) { send(e instanceof SyntaxError?400:503) }
  }
}
