import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import assert from 'node:assert/strict'
import { withFixtures } from './closure06.mjs'

const plan = ['list','owner-detail','breeder-detail','list','owner-detail','breeder-detail']
export async function isolatedRun(operator) {
  const demo = operator.project === 'demo-sec97-closure'
  const code = readFileSync(new URL('./isolated06.mjs',import.meta.url),'utf8')
  const args = ['--input-type=module','-e',code]
  if(demo) assert.deepEqual(Object.keys(networkInterfaces()),['lo'])
  else assert.equal(process.platform,'win32')
  return withFixtures(operator,async clients=>{
    const child=demo
      ? spawn(process.execPath,args,{env:{},stdio:['pipe','pipe','ignore']})
      : spawn('C:/Program Files/Docker/Docker/resources/bin/docker.exe',[
        'run','--rm','-i','--pull=never','--network=none','--read-only','--cap-drop=ALL','--pids-limit=48',
        '--security-opt=no-new-privileges','--user=65534:65534','--log-driver=none','--memory=256m',
        '--name','sec97-qa-closure-06','--entrypoint=node',
        'sha256:d994270ba39673eab00216b48bcc922132b2675e8235703a382fb7cb4d21d96d',...args
      ],{windowsHide:true,stdio:['pipe','pipe','ignore']})
    const exit=once(child,'exit').catch(()=>[-1])
    const timer=setTimeout(()=>child.kill(),120000)
    child.stdin.on('error',()=>child.kill())
    try {
      let index=0,done=false
      for await(const line of createInterface({input:child.stdout})) {
        if(line==='DONE' && index===plan.length && !done){done=true;continue}
        assert.ok(!done && index<plan.length && line.length<80)
        assert.deepEqual(JSON.parse(line),{n:index,op:plan[index]})
        const result=await clients[index<3?0:1](plan[index])
        assert.equal(result.status,index===2?404:200)
        const message=JSON.stringify({n:index,...result})
        assert.ok(message.length<6000 && !/Bearer |@|password|token|secret/i.test(message))
        child.stdin.write(message+'\n')
        index++
      }
      assert.ok(done && (await exit)[0]===0)
    } finally {
      clearTimeout(timer)
      if(child.exitCode===null)child.kill()
      await exit
    }
  })
}
