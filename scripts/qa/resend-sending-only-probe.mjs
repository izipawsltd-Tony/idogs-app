import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
// One-shot probe for the rotated QA Resend key. Sends exactly one message to Resend's documented
// simulation sink (delivered@resend.dev, never a person), then proves the key is Sending-only:
// account reads (/domains, /emails/{id}) must be refused with restricted_api_key. Prints no secret.
const ensure=(v,code)=>{if(!v)throw Object.assign(new Error(code),{code})}
export async function probe({key,runId,fetchImpl=fetch}){
 ensure(/^re_[A-Za-z0-9_-]+$/.test(key||''),'QA_KEY_MISSING')
 ensure(/^\d+$/.test(String(runId||'')),'QA_RUN_ID_REQUIRED')
 const call=(path,body)=>fetchImpl(`https://api.resend.com${path}`,{method:body?'POST':'GET',redirect:'error',
  headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json',...(body?{'Idempotency-Key':`resend-sending-only-probe/${runId}`}:{})},
  ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)})
 const sent=await call('/emails',{from:'iDogs <noreply@idogs.com.au>',to:['delivered@resend.dev'],subject:'iDogs QA key rotation probe — test sink only',text:`Controlled QA run ${runId}: Resend simulation sink, not a customer email.`})
 ensure(sent.ok,`QA_SEND_HTTP_${sent.status}`)
 const id=(await sent.json()).id;ensure(/^[a-f0-9-]{36}$/.test(id||''),'QA_SEND_RESPONSE_INVALID')
 const refused=async path=>{const r=await call(path);const b=await r.json().catch(()=>({}));return r.status===401&&b?.name==='restricted_api_key'}
 const domainsRefused=await refused('/domains'),readRefused=await refused(`/emails/${id}`)
 ensure(domainsRefused&&readRefused,'QA_KEY_NOT_SENDING_ONLY')
 return {status:'sending_only_probe_pass',emailId:id,to:'delivered@resend.dev',sendingOnly:true,deliveryConfirmation:'resend-dashboard-required'}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 probe({key:process.env.IDOGS_DELETION_RESEND_QA_KEY,runId:process.env.GITHUB_RUN_ID})
  .then(r=>console.log(JSON.stringify(r)))
  .catch(e=>{console.log(JSON.stringify({status:'blocked',code:/^[A-Z0-9_]{1,60}$/.test(String(e.code||''))?e.code:'QA_PROBE_FAILED'}));process.exitCode=1})
}
