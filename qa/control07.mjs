import {openSync,writeSync,fsyncSync,closeSync,readFileSync,existsSync} from 'node:fs'
import {project,number,must,tag,paths,users,rs,rel,rulesBase,release,base,billing,database,validRule} from './net07.mjs'
export function journal(file,prior,mark,sha){
  must(tag(mark)&&!existsSync(prior))
  const fd=openSync(file,'wx',0o600)
  function add(phase,data={}){
    const line=JSON.stringify({phase,mark,time:Date.now(),...data})+'\n'
    must(writeSync(fd,line)===Buffer.byteLength(line))
    fsyncSync(fd)
  }
  try{add('reserved',{sha});must(!existsSync(prior))}catch(e){closeSync(fd);throw e}
  return {add,close:()=>closeSync(fd)}
}
export const records=file=>readFileSync(file,'utf8').trim().split('\n').map(row=>JSON.parse(row))
async function absent(r){
  return r.status===404 && (await r.json()).error?.status==='NOT_FOUND'
}
async function inventory(net){
  const a=await net.metadata(rs),b=await net.metadata(rel)
  must(!a.nextPageToken&&!b.nextPageToken)
  const rules=a.rulesets??[], releases=b.releases??[]
  must(Array.isArray(rules)&&Array.isArray(releases)&&rules.length<=1&&releases.length<=1)
  return [rules[0],releases[0]]
}
async function empty(net){
  const [a,b]=await inventory(net)
  must(!a&&!b&&await absent(await net.call(release)))
}
export async function precheck(net){
  const b=await net.metadata(billing),d=await net.metadata(database)
  must(b.projectId===project&&b.billingEnabled===false&&d.freeTier===true&&d.type==='FIRESTORE_NATIVE'&&
    [project,number].some(p=>d.name==='projects/'+p+'/databases/(default)'))
  await empty(net)
  return net.webApp()
}
function ownedRule(r,name,source){
  must(validRule(name)&&r.name===name&&r.source.files.length===1&&
    r.source.files[0].name==='firestore.rules'&&r.source.files[0].content===source)
}
function ownedRelease(r,name,time){
  must([project,number].some(p=>r.name==='projects/'+p+'/releases/cloud.firestore')&&
    r.rulesetName===name&&time&&time===r.updateTime&&Number.isFinite(Date.parse(time)))
}
export async function restore(net,source,state){
  const [a,b]=await inventory(net)
  if(!a&&!b){await empty(net);must(!state.pending);return}
  must(a&&validRule(a.name)&&(!state.rule||state.rule===a.name))
  net.bindRule(a.name)
  const url=rulesBase+a.name
  ownedRule(await net.metadata(url),a.name,source)
  if(b){
    ownedRelease(b,a.name,state.time)
    ownedRelease(await net.metadata(release),a.name,state.time)
    must((await net.call(release,'DELETE')).ok)
  }
  must(await absent(await net.call(release)))
  ownedRule(await net.metadata(url),a.name,source)
  must((await net.call(url,'DELETE')).ok)
  await empty(net)
}
export async function supervise(net,source,log,work,recover){
  await empty(net)
  const state={}
  try{
    log.add('creating-rule')
    state.pending=true
    const res=await net.call(rs,'POST',{source:{files:[{name:'firestore.rules',content:source}]}})
    must(res.ok)
    const a=await res.json()
    net.bindRule(a.name)
    state.rule=a.name
    state.pending=false
    log.add('rule',{rule:a.name})
    ownedRule(await net.metadata(rulesBase+a.name),a.name,source)
    log.add('creating-release')
    state.pending=true
    const r=await net.call(rel,'POST',{name:'projects/'+project+'/releases/cloud.firestore',rulesetName:a.name})
    must(r.ok)
    const b=await r.json()
    ownedRelease(b,a.name,b.updateTime)
    state.time=b.updateTime
    state.pending=false
    log.add('release',{version:b.updateTime})
    ownedRelease(await net.metadata(release),a.name,b.updateTime)
    return await work(a.name)
  }finally{
    try{await recover()}finally{await restore(net,source,state);log.add('rules-restored')}
  }
}
export async function reconcile(net,op,mark,events){
  if(!events.length)return
  must(tag(mark)&&events[0].phase==='started'&&events[0].mark===mark&&events[0].project===project)
  let clean=true
  async function attempt(fn){try{await fn()}catch{clean=false}}
  const docs=paths.filter(path=>events.some(e=>e.phase==='creating-doc'&&e.path===path))
  const ids=users.filter(uid=>events.some(e=>e.phase==='creating-user'&&e.uid===uid))
  const remove=path=>attempt(async()=>{
    const r=await net.call(base+'/'+path+'?mask.fieldPaths=sec97Run')
    if(await absent(r))return
    must(r.ok)
    const d=await r.json(),created=events.find(e=>e.phase==='created-doc'&&e.path===path)
    must(d.name===base.slice(base.indexOf('projects/'))+'/'+path&&d.fields?.sec97Run?.stringValue===mark&&
      d.updateTime&&created?.version===d.updateTime)
    await op.deleteVersion(path,d.updateTime)
    must(await op.missing(path))
  })
  for(const p of docs.filter(p=>p.startsWith('_')))await remove(p)
  for(const uid of ids)await attempt(async()=>{
    const email=uid+'-'+mark+'@example.invalid'
    try{
      if(!events.some(e=>e.phase==='disabled'&&e.uid===uid))await op.disableOwned(uid,email)
      await op.deleteOwned(uid,email)
    }catch(e){if(e.code!=='auth/user-not-found')throw e}
  })
  for(const p of docs.filter(p=>!p.startsWith('_')))await remove(p)
  must(clean)
}
