import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mailAllowed, mailFlows, sendResend } from '../api/_lib/resend-policy.js'
import { acceptedReminder, reminderKey } from '../api/_lib/reminder-email.js'
import { htmlValue, saveSurvey, surveyDelivery } from '../api/_lib/survey-delivery.js'
import { readSurvey } from '../api/_lib/survey-access.js'
import { SUPER_ADMIN_EMAILS } from '../api/_lib/admin-access.js'
import { readFileSync } from 'node:fs'

const to = 'owner@example.invalid'
const env = { VERCEL_ENV: 'production', FIREBASE_PROJECT_ID: 'idogs-app', APP_URL: 'https://idogs.com.au',
  RESEND_API_KEY: 're_fixture_only_12345', IDOGS_MAIL_MODE: 'test', IDOGS_MAIL_TEST_TO: to,
  IDOGS_MAIL_FLOWS: mailFlows.join(',') }
const options = body => ({ headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY }, body: JSON.stringify(body) })
beforeEach(() => { for (const [k,v] of Object.entries(env)) vi.stubEnv(k,v) })
afterEach(() => vi.unstubAllEnvs())

for (const flow of mailFlows) it('gates ' + flow + ' at final transport', async () => {
  const send = vi.fn().mockResolvedValue({ ok: true })
  for (const body of [{ to: 'other@example.invalid' }, { to: [to,to] }, { to, bcc: to }, { to, cc: to }])
    await expect(sendResend(flow, options(body), send)).rejects.toThrow()
  for (const override of [{ IDOGS_MAIL_MODE: undefined }, { VERCEL_ENV: 'preview' },
    { IDOGS_MAIL_FLOWS: '' }, { IDOGS_MAIL_TEST_TO: '' }, { FIREBASE_PROJECT_ID: 'idogs-app-staging' }])
    expect(mailAllowed(flow, to, { ...env, ...override })).toBe(false)
  expect(send).not.toHaveBeenCalled()
  await sendResend(flow, options({to:[to]}), send)
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0][1].redirect).toBe('error')
})
it('routes active modules through the only transport and keeps Survey paused', () => {
  for (const name of ['_lib/showcase-notification','_lib/welcome-user','send-email','send-finance-document',
    'send-reminders','super-admin/_password-reset','super-admin/_verification-email','super-admin/account-deletions','survey']) {
    const src = readFileSync('api/' + name + '.js', 'utf8')
    expect(src).not.toContain('api.resend.com')
    if (name === 'survey') {
      expect(src).toContain("code: 'SURVEY_PAUSED'")
      expect(src).not.toMatch(/sendResend\(|surveyDelivery\(/)
      continue
    }
    expect(src).toMatch(/sendResend\(|surveyDelivery\(/)
  }
  const cron = readFileSync('api/send-reminders.js','utf8')
  expect(cron.match(/await acceptedReminder\(/g)).toHaveLength(2)
  expect(cron.match(/await deliverScheduledEmail\(/g)).toHaveLength(2)
  expect(cron).not.toMatch(/lastReminderSentAt\s*:/)
})
it('counts only accepted reminders and keeps the same event key on replay', async () => {
  const key = ['tenant','dog','vaccine','record','due','today']
  const send = vi.fn()
  for (const status of [400,429,500,200,200,200,200,200]) {
    const i = send.mock.calls.length
    const body = ['{}','{}','{}','bad','{}','{"success":true}','{"success":false,"id":"x"}','{"success":true,"id":"x"}'][i]
    send.mockResolvedValueOnce(new Response(body,{status}))
    expect(await acceptedReminder('local',options({to_email:to}),key,send)).toBe(i === 7)
  }
  send.mockRejectedValueOnce(new Error('timeout'))
  expect(await acceptedReminder('local',options({to_email:to}),key,send)).toBe(false)
  expect(send).toHaveBeenCalledTimes(9)
  expect(send.mock.calls.every(([,o]) => o.headers['x-reminder-key'] === reminderKey(key))).toBe(true)
  expect(reminderKey(key)).not.toBe(reminderKey([...key,'other']))
  expect(await acceptedReminder('local',options({to_email:'other@example.invalid'}),key,send)).toBe(false)
  expect(send).toHaveBeenCalledTimes(9)
})
const admin = { uid:'staff', email: SUPER_ADMIN_EMAILS[0], email_verified:true }
async function read(identity, docs = [], query = {}) {
  const res = {setHeader:vi.fn(),status(n){this.code=n;return this},json(data){this.body=data}}
  const collection = {orderBy:vi.fn().mockReturnThis(),limit:vi.fn().mockReturnThis(),get:async()=>({docs})}
  await readSurvey({headers:identity?{authorization:'Bearer fixture'}:{},query},res,async()=>identity,collection)
  return {res,collection}
}
it('denies unauthenticated, unverified and unrelated survey readers before data access',async()=>{
  for(const identity of [null,{...admin,email_verified:false},{...admin,email:to}]){
    const {res,collection}=await read(identity)
    expect(res.code).toBe(identity?403:401)
    expect(collection.orderBy).not.toHaveBeenCalled()
  }
  expect((await read(admin,[],{after:'bad/path'})).res.code).toBe(400)
})
it('projects fields and paginates admin results',async()=>{
  const docs=Array.from({length:51},(_,i)=>({id:String(i),data:()=>({name:'Demo',promoCode:'omit',other:'omit'})}))
  const {res,collection}=await read(admin,docs)
  expect(collection.limit).toHaveBeenCalledWith(51)
  expect(res.body.rows).toHaveLength(50)
  expect(res.body.next).toBe('49')
  expect(JSON.stringify(res.body)).not.toContain('omit')
  expect((await read(admin)).res.body).toEqual({rows:[],next:null})
})
it('claims a survey once and separates save from failed mail',async()=>{
  const tx={get:vi.fn().mockResolvedValueOnce({exists:false}).mockResolvedValueOnce({exists:true,data:()=>({version:'trim-lower-sha256-v1',complete:true})}).mockResolvedValueOnce({exists:true}),create:vi.fn()}
  const db={collection:()=>({doc:()=>({id:'row'}),where:()=>({limit:()=>({})})}),runTransaction:fn=>fn(tx)}
  expect(await saveSurvey(db,{email:to})).toBe('row')
  expect(await saveSurvey(db,{email:to})).toBeNull()
  expect(tx.create).toHaveBeenCalledTimes(2)
  expect(htmlValue('<x>&')).toBe('&lt;x&gt;&amp;')
  expect(await surveyDelivery('survey-confirm','row',{to},async()=>{throw Error()})).toBe('unconfirmed')
  expect(await surveyDelivery('survey-confirm','row',{to},async()=>new Response('{"id":"ok"}'))).toBe('accepted')
})
