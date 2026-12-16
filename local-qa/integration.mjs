import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { writeSync } from 'node:fs'
import { deleteApp } from 'firebase-admin/app'
import { Timestamp } from 'firebase-admin/firestore'
import { assertLocal,openLocal,users,localHandler,history } from './backend.mjs'
import { reconcileDemo } from './survey.mjs'
import { saveSurvey } from '../api/_lib/survey-delivery.js'
import { mailFlows,sendResend } from '../api/_lib/resend-policy.js'
import { historyResult } from '../api/_lib/history-result.js'

const emit=event=>writeSync(1,JSON.stringify(event)+'\n')
let phase='admission',total=0,failures=0
function reason(e) {
  return String(e.code||e.name||'error').replace(/[^a-zA-Z0-9_/-]/g,'').slice(0,55)
}
async function check(name,fn) {
  total++
  try { await fn(); emit({name,pass:true}) }
  catch(e){ failures++;emit({name,pass:false,error:reason(e),line:e.stack?.match(/integration.mjs:(\d+)/)?.[1]}) }
}
async function main(){
  assertLocal()
  const [A,B]=users
  const context=openLocal()
  const {auth,db}=context
  const tokens=new Map()
  phase='auth-fixtures'
  for(const uid of users){
    const email=uid+'@example.invalid'
    const password='local-only-'+uid
    await auth.createUser({uid,email,password,emailVerified:true})
    await auth.setCustomUserClaims(uid,{sec97qa:true})
    const res=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-only',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})
    })
    const {idToken}=await res.json()
    assert.ok(res.ok && idToken)
    tokens.set(uid,'Bearer '+idToken)
  }
  phase='firestore-fixtures'
  const stamp=n=>Timestamp.fromDate(new Date('2026-12-0'+n+'T00:00:00Z'))
  const batch=db.batch()
  for(const [id,uid,dogId,n] of [['a-older',A,'shared',1],['a-new',A,'shared',2],
    ['b-new',B,'shared',4],['b-private',B,'only-b',5]]){
    batch.set(db.doc('ownershipHistorySnapshots/'+id),{fromOwnerId:uid,dogId,transferredAt:stamp(n),
      dog:{name:id,hidden:'omit-this'},toOwnerEmail:'omit-this',documents:['omit-this']})
  }
  for(const [id,uid,dogId] of [['a-audit',A,'shared'],['past',A,'legacy'],['b-audit',B,'only-b']])
    batch.set(db.doc('auditLogs/'+id),{tenantId:uid,dogId,action:'dog_transferred',dogName:id,createdAt:stamp(6),details:'omit-this'})
  batch.set(db.doc('surveyResponses/legacy-1'),{email:' First@example.invalid '})
  batch.set(db.doc('surveyResponses/legacy-2'),{email:'second@example.invalid'})
  await batch.commit()
  phase='http'
  const server=createServer(localHandler(context))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  async function call(uid,body={},expected=200,path='/api/get-dog-history') {
    const headers={'content-type':'application/json'}
    if(tokens.has(uid)) headers.authorization=tokens.get(uid)
    const res=await fetch(origin+path,{method:'POST',headers,body:JSON.stringify(body),redirect:'error'})
    const text=await res.text()
    assert.equal(res.status,expected)
    assert.equal(res.headers.get('cache-control'),'no-store')
    assert.ok(!text.includes('omit-this'))
    const obj=JSON.parse(text)
    if(expected!==200)assert.deepEqual(Object.keys(obj),['error'])
    return obj
  }
  const detail=dogId=>({action:'detail',dogId})
  await check('isolation/target',()=>assert.throws(()=>assertLocal({...process.env,FIREBASE_PROJECT_ID:'wrong'})))
  await check('isolation/credential',()=>assert.throws(()=>assertLocal({...process.env,FIREBASE_PRIVATE_KEY:'blocked'})))
  await check('isolation/hosted',()=>assert.throws(()=>assertLocal({...process.env,VERCEL:'1'})))
  await check('isolation/routes',async()=>{
    for(const name of ['send-email','survey','send-sms','send-reminders','transfer-dog','create-checkout','stripe-webhook','welcome-user'])
      await call(A,{},404,'/api/'+name)
  })
  await check('isolation/provider',async()=>{
    let attempts=0
    for(const flow of mailFlows) await assert.rejects(sendResend(flow,
      {body:JSON.stringify({to:'offline@example.invalid'})},async()=>{attempts++}),/Email unavailable/)
    assert.equal(attempts,0)
  })
  await check('history/no-session',()=>call(null,{},401))
  await check('history/untrusted-uid',()=>call(A,{uid:B},400))
  await check('history/action',()=>call(A,{action:'update'},400))
  await check('history/bound',()=>call(A,{action:'x'.repeat(2100)},413))
  await check('history/list',async()=>{
    const {dogs}=await call(A)
    assert.deepEqual(dogs.map(x=>x.historySnapshotId).sort(),['a-new','audit-past'])
    assert.ok(dogs.every(x=>x.historicalSnapshot && x.currentOwnerId==='__historical__'))
  })
  await check('history/owner',async()=>{
    const {snapshot}=await call(A,detail('shared'))
    assert.equal(snapshot.id,'a-new')
    assert.equal(snapshot.transferredAt,'2026-12-02T00:00:00.000Z')
  })
  await check('history/breeder',async()=>assert.equal((await call(B,detail('shared'))).snapshot.id,'b-new'))
  await check('history/private',()=>call(A,detail('only-b'),404))
  await check('history/absent',()=>call(A,detail('absent'),404))
  await check('history/audit',async()=>assert.equal((await call(A,detail('legacy'))).snapshot.historyAvailability,'audit_only'))
  await check('history/foreign-result',()=>assert.throws(()=>historyResult({uid:A,snapshots:{docs:[{data:()=>({fromOwnerId:B})}]},ownAudit:{docs:[]}}),/scope/))
  await check('history/quota',async()=>{
    const limitDb={collection:()=>({where:()=>({limit:()=>({get:async()=>({size:21,docs:[]})})})})}
    const result=await history({auth,db:limitDb},tokens.get(A),{})
    assert.deepEqual(result,{status:503,body:{error:'Unavailable'}})
  })
  await check('history/disabled-account',async()=>{
    await auth.updateUser(B,{disabled:true})
    await call(B,{},401)
  })
  phase='survey'
  const fresh={email:'fresh@example.invalid',status:'pending'}
  await check('survey/missing-marker',()=>assert.rejects(saveSurvey(db,fresh),/index unavailable/))
  await check('survey/dry',async()=>{
    assert.deepEqual(await reconcileDemo(db),{matched:0,missing:2})
    assert.equal((await db.collection('_surveyClaims').get()).size,0)
  })
  await check('survey/premature',()=>assert.rejects(reconcileDemo(db,'certify'),/Incomplete/))
  await check('survey/duplicate-fixture',async()=>{
    const ref=db.doc('surveyResponses/legacy-2')
    await ref.update({email:'FIRST@example.invalid'})
    try { await assert.rejects(reconcileDemo(db,'stage'),/Duplicate/) }
    finally { await ref.update({email:'second@example.invalid'}) }
  })
  await check('survey/reconcile',async()=>{
    assert.equal((await reconcileDemo(db,'stage')).missing,2)
    assert.equal((await reconcileDemo(db,'stage')).missing,0)
    assert.equal((await reconcileDemo(db,'certify')).matched,2)
    await assert.rejects(reconcileDemo(db,'certify'),/State/)
  })
  await check('survey/normalized',async()=>assert.equal(await saveSurvey(db,{email:'first@EXAMPLE.invalid'}),null))
  await check('survey/concurrent',async()=>{
    const ids=await Promise.all([saveSurvey(db,fresh),saveSurvey(db,{...fresh,email:' FRESH@example.invalid '})])
    assert.equal(ids.filter(Boolean).length,1)
    assert.equal(ids.filter(x=>x===null).length,1)
    for(const col of ['surveyResponses','_surveyClaims']) assert.equal((await db.collection(col).get()).size,3)
  })
  phase='shutdown'
  await new Promise(resolve=>server.close(resolve))
  await db.terminate()
  await deleteApp(context.app)
  emit({phase:'complete',total,failures})
  process.exit(failures?1:0)
}
main().catch(e=>{emit({phase,error:reason(e),line:e.stack?.match(/integration.mjs:(\d+)/)?.[1]});process.exit(2)})
