// Only the trusted control process imports this file. No shell or URLs from the test client.
import https from 'node:https'
import { isDeepStrictEqual } from 'node:util'
export const project='idogs-igv1-qa-261201-a7f3'
export const number='838123798473'
export const users=['sec97-owner','sec97-breeder']
export const paths=['_sec97Sessions/sec97-owner','_sec97Sessions/sec97-breeder',
  'ownershipHistorySnapshots/sec97-first','ownershipHistorySnapshots/sec97-latest',
  'ownershipHistorySnapshots/sec97-separate','auditLogs/sec97-transfer']
export const fb='https://firebase.googleapis.com/v1beta1/projects/'+project+'/webApps'
export const rulesBase='https://firebaserules.googleapis.com/v1/'
export const rs=rulesBase+'projects/'+project+'/rulesets'
export const rel=rulesBase+'projects/'+project+'/releases'
export const release=rel+'/cloud.firestore'
export const billing='https://cloudbilling.googleapis.com/v1/projects/'+project+'/billingInfo'
export const database='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)'
export const base=database+'/documents'
export const identity='identitytoolkit.googleapis.com'
const authPath='/v1/projects/'+project+'/accounts'
const certPath='/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
export function must(ok) { if(!ok)throw Error('Policy denied') }
export function exactKeys(o,...keys){return !!o && isDeepStrictEqual(Object.keys(o).sort(),keys.sort())}
export const tag=m=>typeof m==='string' && /^[a-f0-9]{24}$/.test(m)
export const validRule=s=>typeof s==='string' && (s.startsWith('projects/'+project+'/rulesets/') ||
  s.startsWith('projects/'+number+'/rulesets/')) && /^[0-9a-f-]{32,40}$/i.test(s.split('/')[3]) && s.split('/').length===4

export function authPolicy(mark) {
  const writes=new Set()
  let count=0
  return function authorize(host,method,path,payload) {
    must(++count<=100)
    if(host==='www.googleapis.com') {
      must(method==='GET' && path===certPath && !payload)
      return
    }
    must(host===identity && method==='POST' && tag(mark))
    if(path===authPath+':lookup'){
      must(exactKeys(payload,'localId') && Array.isArray(payload.localId) && payload.localId.length===1 && users.includes(payload.localId[0]))
      return
    }
    const uid=payload.localId
    must(users.includes(uid))
    let op
    if(path===authPath){
      must(exactKeys(payload,'email','localId','password','emailVerified') && payload.email===uid+'-'+mark+'@example.invalid' &&
        payload.emailVerified===true && /^[0-9a-f]{56}$/.test(payload.password))
      op='create'
    }else if(path===authPath+':update'){
      if(exactKeys(payload,'localId','disableUser') && payload.disableUser===true)op='disable'
      else{
        must(exactKeys(payload,'localId','customAttributes') &&
          isDeepStrictEqual(JSON.parse(payload.customAttributes),{sec97qa:true,sec97Run:mark}))
        op='claim'
      }
    }else{
      must(path===authPath+':delete' && exactKeys(payload,'localId'))
      op='delete'
    }
    const key=op+'/'+uid
    must(!writes.has(key))
    writes.add(key)
  }
}

// Firebase Admin 14 uses ClientRequest.end(entity). Hold the socket until the
// entire request is validated, including body and any automatic SDK retry.
export class AuthAgent extends https.Agent {
  constructor(mark) { super({keepAlive:false}); this.permit=authPolicy(mark) }
  addRequest(req,options) {
    must(options.protocol==='https:' && Number(options.port)===443 && !options.socketPath &&
      !options.auth && options.rejectUnauthorized!==false && !options.createConnection &&
      (!options.servername || options.servername===options.hostname))
    const finish=req.end
    const connect=()=>super.addRequest(req,options)
    const permit=this.permit
    req.write=()=>{throw Error('Streaming disabled')}
    req.end=function(body,...rest) {
      try {
        must(this.getHeader('host')===options.hostname && !this.headersSent && !this.writableEnded)
        permit(options.hostname,options.method,options.path,body ? JSON.parse(body.toString()) : null)
        if(options.hostname===identity)this.setHeader('x-goog-user-project',project)
        connect()
        return finish.call(this,body,...rest)
      } catch { this.destroy();queueMicrotask(()=>this.emit('error',Error('Auth request rejected')));return this }
    }
  }
}

export function network(token,mark,source,transport=globalThis.fetch) {
  must(tag(mark) && typeof token==='string' && token.length>20)
  const touched=new Set()
  let key,appId,rule,queries=0,commits=0,checks=0,total=0
  const once=k=>{must(!touched.has(k));touched.add(k)}
  const resource=p=>'projects/'+project+'/databases/(default)/documents/'+p
  const getPath=name=>paths.find(p=>resource(p)===name)
  const call=async(url,method='GET',data,bearer=token)=>{
    must(++total<=100 && typeof url==='string' && new URL(url).href===url && !new URL(url).hash)
    const admin=bearer===token
    if(method==='GET'){
      must(admin && !data)
      const record=paths.find(p=>url===base+'/'+p+'?mask.fieldPaths=sec97Run' ||
        url===base+'/'+p+'?mask.fieldPaths=sec97Run&mask.fieldPaths=active')
      if(record)must(++checks<=32)
      else must([billing,database,fb,rs,rel,release].includes(url) ||
        (appId && url===fb+'/'+appId+'/config') ||
        (validRule(rule) && url===rulesBase+rule))
    }else if(method==='POST' && url===base+':commit'){
      must(admin && ++commits<=20 && data.writes.length===1 && exactKeys(data,'writes'))
      const w=data.writes[0],p=getPath(w.update?.name??w.delete)
      must(p)
      if(w.update){
        must(exactKeys(w,'update','currentDocument') && exactKeys(w.update,'name','fields') &&
          isDeepStrictEqual(w.currentDocument,{exists:false}) && w.update.fields.sec97Run?.stringValue===mark)
        once('create/'+p)
      }else{
        must(exactKeys(w,'delete','currentDocument') && exactKeys(w.currentDocument,'updateTime') &&
          typeof w.currentDocument.updateTime==='string' && Number.isFinite(Date.parse(w.currentDocument.updateTime)))
        once('delete/'+p)
      }
    }else if(method==='POST' && url===base+':runQuery'){
      must(!admin && typeof bearer==='string' && bearer.length>40 && ++queries<=16)
      const q=data.structuredQuery, col=q.from[0].collectionId
      const fieldPath=col==='auditLogs'?'tenantId':'fromOwnerId'
      must(['auditLogs','ownershipHistorySnapshots'].includes(col) && users.some(uid=>isDeepStrictEqual(data,{
        structuredQuery:{from:[{collectionId:col}],limit:4,where:{compositeFilter:{op:'AND',filters:[
          {fieldFilter:{field:{fieldPath},op:'EQUAL',value:{stringValue:uid}}},
          {fieldFilter:{field:{fieldPath:'sec97Run'},op:'EQUAL',value:{stringValue:mark}}}
        ]}}}
      })))
    }else if(method==='POST' && key && url==='https://'+identity+'/v1/accounts:signInWithPassword?key='+key){
      must(bearer===null && exactKeys(data,'email','password','returnSecureToken') &&
        users.some(uid=>data.email===uid+'-'+mark+'@example.invalid') &&
        /^[0-9a-f]{56}$/.test(data.password) && data.returnSecureToken===true)
      once(data.email)
    }else if(method==='POST' && url===rs){
      must(admin && isDeepStrictEqual(data,{source:{files:[{name:'firestore.rules',content:source}]}}));once('ruleset')
    }else if(method==='POST' && url===rel){
      must(admin && validRule(rule) && isDeepStrictEqual(data,{name:'projects/'+project+'/releases/cloud.firestore',rulesetName:rule}));once('release')
    }else if(method==='DELETE'){
      must(admin && validRule(rule) && !data && (url===release || url===rulesBase+rule));once(url)
    }else throw Error('Route denied')
    const headers={'Content-Type':'application/json'}
    if(bearer)headers.Authorization='Bearer '+bearer
    if(admin && (url.startsWith(rulesBase)||url.startsWith(fb)))headers['x-goog-user-project']=project
    return transport(url,{method,headers,body:data?JSON.stringify(data):undefined,redirect:'error',signal:AbortSignal.timeout(12000)})
  }
  return {
    call, bindRule(value){must(validRule(value)&&(!rule||rule===value));rule=value},
    async metadata(url){const response=await call(url);must(response.ok);return response.json()},
    async webApp(){
      const apps=await this.metadata(fb)
      must(!apps.nextPageToken && apps.apps.length===1)
      const a=apps.apps[0]
      must(a.projectId===project && a.state==='ACTIVE' && a.apiKeyId && /^1:838123798473:web:[a-f0-9]+$/i.test(a.appId))
      appId=a.appId
      const config=await this.metadata(fb+'/'+appId+'/config')
      must(config.projectId===project && config.appId===appId && String(config.messagingSenderId)===number &&
        /^[A-Za-z0-9_-]{20,80}$/.test(config.apiKey))
      key=config.apiKey
      return key
    },
    async restrictedFetch(url,init) {
      must(init.redirect==='error')
      const auth=init.headers.Authorization
      must(!auth || auth.startsWith('Bearer '))
      return call(url,init.method,init.body?JSON.parse(init.body):undefined,auth?auth.slice(7):null)
    },
  }
}
