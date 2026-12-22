import {test} from 'node:test'
import assert from 'node:assert/strict'
import {probe} from './qa/resend-sending-only-probe.mjs'
const ID='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const fake=(readName)=>{const calls=[];return {calls,fetchImpl:async(url,o)=>{calls.push({url,o});if(o.method==='POST')return {ok:true,status:200,json:async()=>({id:ID})};return {ok:false,status:401,json:async()=>({name:readName})}}}}
test('one send to the simulation sink and both reads refused => sending-only pass',async()=>{const f=fake('restricted_api_key')
 const r=await probe({key:'re_fixture',runId:'123',fetchImpl:f.fetchImpl})
 assert.deepEqual(r,{status:'sending_only_probe_pass',emailId:ID,to:'delivered@resend.dev',sendingOnly:true,deliveryConfirmation:'resend-dashboard-required'})
 assert.equal(f.calls.filter(c=>c.o.method==='POST').length,1);assert.deepEqual(JSON.parse(f.calls[0].o.body).to,['delivered@resend.dev'])
 assert.equal(f.calls[0].o.headers['Idempotency-Key'],'resend-sending-only-probe/123');assert.ok(!JSON.stringify(r).includes('re_fixture'))})
test('a key that can read (full access) is rejected',async()=>{const f={fetchImpl:async(u,o)=>o.method==='POST'?{ok:true,status:200,json:async()=>({id:ID})}:{ok:true,status:200,json:async()=>({data:[]})}}
 await assert.rejects(probe({key:'re_fixture',runId:'1',fetchImpl:f.fetchImpl}),/QA_KEY_NOT_SENDING_ONLY/)})
test('missing key or run id sends nothing',async()=>{const f=fake('restricted_api_key')
 await assert.rejects(probe({key:'',runId:'1',fetchImpl:f.fetchImpl}),/QA_KEY_MISSING/);await assert.rejects(probe({key:'re_x',runId:'',fetchImpl:f.fetchImpl}),/QA_RUN_ID_REQUIRED/);assert.equal(f.calls.length,0)})
test('send refused => blocked, no read attempted',async()=>{let n=0;await assert.rejects(probe({key:'re_x',runId:'1',fetchImpl:async()=>{n++;return {ok:false,status:403,json:async()=>({})}}}),/QA_SEND_HTTP_403/);assert.equal(n,1)})
