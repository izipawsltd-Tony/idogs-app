import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {initializeApp,deleteApp,SDK_VERSION} from 'firebase-admin/app'
import {checkTarget} from './closure06.mjs'
import {operatorFor} from './operator06.mjs'
import {isolatedRun} from './pipe06.mjs'
import {network,project,must,AuthAgent} from './net07.mjs'
import {journal,records,precheck,supervise,reconcile,restore} from './control07.mjs'

const dir='C:/Users/Tom/AppData/Local/iDogs-V9-SEC-RESEND-01/'
const prior=dir+'QA-CLOSURE-06-hosted-once.jsonl'
const outer=dir+'HOSTED-SUPERVISOR-07-once.jsonl'
export function gate(e){
  must(e?.project===project&&e.ticket==='QA-CLOSURE-06'&&e.qaApproved===true&&e.exclusive===true&&
    e.rollbackReady===true&&e.egressVerified===true&&e.appBindingVerified===true&&
    Number.isSafeInteger(e.checkedAt)&&Date.now()>=e.checkedAt&&Date.now()-e.checkedAt<60000&&
    [e.remainingReads,e.remainingWrites,e.remainingDeletes,e.remainingUsers].every((v,i)=>
      Number.isSafeInteger(v)&&v>=[200,20,20,2][i]))
}
// No CLI live switch. Only an external verifier can supply the admission callback.
export async function host(token,verifier){
  must(SDK_VERSION==='14.0.0'&&process.platform==='win32'&&checkTarget(process.env)&&process.env.GCLOUD_PROJECT===project)
  must(!existsSync(prior)&&!existsSync(outer))
  must(typeof verifier==='function')
  const evidence=Object.freeze({...await verifier()})
  gate(evidence)
  must(evidence.approval==='RELEASE-READY-13'&&evidence.recoveryVerified===true&&
    evidence.zeroCostVerified===true&&evidence.outboundDisabled===true&&
    typeof evidence.supervisorId==='string'&&/^[a-f0-9]{24}$/.test(evidence.supervisorId))
  const mark=evidence.supervisorId
  const git=(...args)=>execFileSync('git',['--no-optional-locks',...args],{
    cwd:new URL('../',import.meta.url),encoding:'utf8',windowsHide:true}).trim()
  must(git('rev-parse','HEAD')===evidence.sha&&git('rev-parse','HEAD^{tree}')===evidence.tree&&
    git('branch','--show-current')==='codex/release-ready-13'&&!git('status','--porcelain'))
  must(git('diff','--no-renames','--name-only','47e23a1b274f5d16ead3e0137b78dd18be48350e','HEAD').split(/\r?\n/).join('|')===
    'api/delete-litter.js|api/update-litter.js|qa/host07.mjs|qa/litter13.mjs')
  const source=readFileSync(new URL('./sec97-keyless.rules',import.meta.url),'utf8')+'\n// sec97 '+mark+'\n'
  gate(evidence)
  const net=network(token,mark,source)
  const key=await precheck(net)
  gate(evidence)
  const agent=new AuthAgent(mark)
  const app=initializeApp({projectId:project,httpAgent:agent,credential:{
    async getAccessToken(){return {access_token:token,expires_in:900}}
  }},'sec97')
  const raw=globalThis.fetch
  let log,rule
  const operator=operatorFor(app,key,async()=>({...evidence,ruleset:rule}),mark)
  try{
    globalThis.fetch=net.restrictedFetch
    log=journal(outer,prior,mark,evidence.sha)
    const summary=await supervise(net,source,log,async name=>{
      rule=name
      gate(evidence)
      return isolatedRun(operator)
    },async()=>{if(existsSync(prior))await reconcile(net,operator,mark,records(prior))})
    must(summary.clean&&summary.attempts===6)
    log.add('complete',summary)
    return summary
  }finally{
    globalThis.fetch=raw
    agent.destroy()
    log?.close()
    await deleteApp(app)
  }
}

// Cleanup-only path for a stopped worker. Never creates rules, releases, users or documents.
export async function recoverOnly(token,evidence){
  must(SDK_VERSION==='14.0.0'&&process.platform==='win32'&&checkTarget(process.env)&&process.env.GCLOUD_PROJECT===project)
  const events=records(outer)
  const {mark,time,sha}=events[0]
  must(events[0].phase==='reserved'&&events.every(x=>x.mark===mark)&&sha===evidence.sha&&mark===evidence.supervisorId&&
    Date.now()>=time&&Date.now()-time<900000)
  if(events.at(-1).phase==='complete')return
  const source=readFileSync(new URL('./sec97-keyless.rules',import.meta.url),'utf8')+'\n// sec97 '+mark+'\n'
  const net=network(token,mark,source)
  const state={rule:events.find(x=>x.phase==='rule')?.rule,time:events.find(x=>x.phase==='release')?.version,
    pending:['creating-rule','creating-release'].includes(events.at(-1).phase)}
  const agent=new AuthAgent(mark)
  const app=initializeApp({projectId:project,httpAgent:agent,credential:{
    async getAccessToken(){return {access_token:token,expires_in:180}}
  }},'sec97-cleanup')
  const raw=globalThis.fetch
  try{
    globalThis.fetch=net.restrictedFetch
    try{
      if(existsSync(prior))await reconcile(net,operatorFor(app,null,null,mark),mark,records(prior))
    }finally{await restore(net,source,state)}
  }finally{
    globalThis.fetch=raw
    agent.destroy()
    await deleteApp(app)
  }
}
