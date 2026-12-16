import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { deliverScheduledEmail } from '../api/_lib/reminder-email.js'
import { saveSurvey, surveyDigest, legacySurveyClaims, SURVEY_INDEX_VERSION } from '../api/_lib/survey-delivery.js'

const email = 'owner@example.invalid'
beforeEach(() => {
  for (const [k,v] of Object.entries({
    VERCEL_ENV:'production', FIREBASE_PROJECT_ID:'idogs-app', APP_URL:'https://idogs.com.au',
    IDOGS_MAIL_MODE:'test', IDOGS_MAIL_FLOWS:'cron', IDOGS_MAIL_TEST_TO:email,
  })) vi.stubEnv(k,v)
})
afterEach(() => vi.unstubAllEnvs())

// Serial transactions model Firestore contention retries without repeating external effects.
function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  let tail = Promise.resolve(), counter = 0
  return {
    data,
    // saveSurvey returns DocumentReference.id. Transactions address the same
    // document by path even when two callers hold distinct references.
    collection: name => ({ doc: (id = String(++counter)) => ({ id, path: name + '/' + id }) }),
    runTransaction(fn) {
      const pending = tail.then(async () => {
        const work = new Map(data)
        const get = async ({path:key}) => ({exists:work.has(key), data:()=>work.get(key)})
        const out = await fn({
          get, getAll:(...keys)=>Promise.all(keys.map(get)),
          set:({path:key},val)=>work.set(key,val),
          create({path:key},val){ if(work.has(key)) throw Error('Conflict'); work.set(key,val) },
          update:({path:key},val)=>work.set(key,{...work.get(key),...val}),
          delete:ref=>work.delete(ref.path),
        })
        data.clear()
        for(const [key,val] of work) data.set(key,val)
        return out
      })
      tail = pending.catch(()=>{})
      return pending
    },
  }
}
const marker = {version:SURVEY_INDEX_VERSION,complete:true}
it('rejects historic mixed-case email before saving or confirming',async()=>{
  const db=memory({'_surveyIndex/legacy':marker})
  const claims=legacySurveyClaims([{id:'old',email:' Owner@EXAMPLE.Invalid '},{id:'second',email}])
  expect(claims.size).toBe(1)
  for(const [key,val] of claims) db.data.set('_surveyClaims/'+key,val)
  expect(await saveSurvey(db,{email})).toBeNull()
  expect(db.data.size).toBe(2)
  expect([...claims.keys()][0]).toBe(surveyDigest(email))
})
it('blocks missing, incomplete and stale indexes without writing',async()=>{
  for (const status of [undefined,{...marker,complete:false},{...marker,version:'v0'}]) {
    const db=memory(status?{'_surveyIndex/legacy':status}:{})
    await expect(saveSurvey(db,{email})).rejects.toThrow('index')
    expect(db.data.size).toBe(status?1:0)
  }
})
it('allows only one concurrent submission across casing variants',async()=>{
  const db=memory({'_surveyIndex/legacy':marker})
  const result=await Promise.all([saveSurvey(db,{email}),saveSurvey(db,{email:email.toUpperCase()})])
  expect(result.filter(Boolean)).toHaveLength(1)
  expect(result.filter(id => id === null)).toHaveLength(1)
  const [id] = result.filter(Boolean)
  expect(db.data.get('_surveyClaims/' + surveyDigest(email))).toEqual({ responseId:id })
  expect(db.data.get('surveyResponses/' + id)).toEqual({ email })
  expect(db.data.size).toBe(3)
})
for(const kind of ['vaccine','worming']) {
  const key=kind+'Records/record'
  const now=new Date('2026-12-16T01:00:00Z'), later=new Date('2026-12-17T01:00:00Z')
  const sent=()=>new Response(JSON.stringify({success:true,id:'ok'}))
  function setup(){
    const db=memory({[key]:{dogId:'dog',nextDue:'due'}})
    const fetchImpl=vi.fn(async()=>sent())
    const call=opts=>deliverScheduledEmail({db,enabled:true,url:'local',options:{body:JSON.stringify({to_email:email})},
      event:['tenant','dog',kind,'record','due'],now,frequency:'once',fetchImpl,...opts})
    return {db,fetchImpl,call}
  }
  it(kind+' leaves disabled and disallowed reminders unclaimed',async()=>{
    const {db,fetchImpl,call}=setup()
    expect(await call({enabled:false})).toBe(false)
    vi.stubEnv('IDOGS_MAIL_MODE','off')
    expect(await call()).toBe(false)
    expect(db.data.size).toBe(1)
    expect(db.data.get(key).lastReminderSentAt).toBeUndefined()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it(kind+' does not consume frequency for definite rejection',async()=>{
    const {db,fetchImpl,call}=setup()
    fetchImpl.mockResolvedValueOnce(new Response('{}',{status:403}))
    expect(await call()).toBe(false)
    expect(db.data.get(key).lastReminderSentAt).toBeUndefined()
    expect(await call({now:later})).toBe(true)
    expect(db.data.get(key).lastReminderSentAt).toBe(later.toISOString())
  })
  it(kind+' holds ambiguous attempts for review even on the next day',async()=>{
    for (const response of [null,new Response('{}',{status:500}),new Response('{"success":true}'),new Response('bad')]){
      const {db,fetchImpl,call}=setup()
      if(response) fetchImpl.mockResolvedValueOnce(response)
      else fetchImpl.mockRejectedValueOnce(new Error('timeout'))
      expect(await call()).toBe(false)
      expect(db.data.get(key).lastReminderSentAt).toBeUndefined()
      expect([...db.data.values()].some(x=>x.state==='unknown')).toBe(true)
      expect(await call({now:later,frequency:'daily'})).toBe(false)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    }
  })
  it(kind+' serializes claims and respects once and daily',async()=>{
    const {db,fetchImpl,call}=setup()
    expect((await Promise.all([call(),call()])).filter(Boolean)).toHaveLength(1)
    expect(db.data.get(key).lastReminderSentAt).toBe(now.toISOString())
    expect(await call({now:later})).toBe(false)
    expect(await call({now:new Date(now.getTime()+3600000),frequency:'daily'})).toBe(false)
    expect(await call({now:later,frequency:'daily'})).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
}
