// Runtime side. Run as an isolated child, without credentials or outbound network.
// Only ordinal, operation, status and a synthetic history result cross the pipe.
import { createServer, request } from 'node:http'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import assert from 'node:assert/strict'

assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
assert.ok(!Object.keys(process.env).some(k => /TOKEN|SECRET|CREDENTIAL|PRIVATE_KEY|API_KEY|PASSWORD|PROXY/i.test(k)))
const lines = createInterface({input:process.stdin,terminal:false})[Symbol.asyncIterator]()
const plan = ['list','owner-detail','breeder-detail','list','owner-detail','breeder-detail']
let index = 0, pending = false, address
const server = createServer(async (req,res) => {
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Type','application/json')
  const reject = () => { res.statusCode = 403; res.end('{}') }
  if (pending || index >= plan.length || req.method !== 'POST' || req.headers.host !== address ||
      req.socket.remoteAddress !== '127.0.0.1' || req.headers.origin !== 'http://'+address ||
      req.headers.cookie || req.headers.authorization || req.headers['transfer-encoding'] ||
      req.headers['content-length'] !== '0' || req.url !== '/' + plan[index]) return reject()
  pending = true
  try {
    const n = index++
    process.stdout.write(JSON.stringify({n,op:plan[n]})+'\n')
    const line = await lines.next()
    const reply = JSON.parse(line.value)
    assert.equal(reply.n,n)
    assert.ok([200,404].includes(reply.status))
    res.statusCode = reply.status
    res.end(JSON.stringify(reply.body))
  } catch { reject() }
  finally { pending = false }
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
address='127.0.0.1:'+server.address().port
const post=(path,origin)=>new Promise((ok,bad)=>{
  const q=request({host:'127.0.0.1',port:server.address().port,method:'POST',path,agent:false,
    headers:{Origin:origin,'Content-Length':'0'}},res=>{
    let text=''
    res.on('data',b=>text+=b)
    res.on('end',()=>{try{ok({code:res.statusCode,json:JSON.parse(text)})}catch(e){bad(e)}})
  })
  q.on('error',bad)
  q.setTimeout(20000,()=>q.destroy(Error('timeout')))
  q.end()
})
for (const path of ['/api/send-email','/accounts:sendOobCode','/transfer-dog','/list?uid=other'])
  assert.equal((await post(path,'http://'+address)).code,403)
assert.equal((await post('/list','https://example.invalid')).code,403)
for (const [n,op] of plan.entries()) {
  const {code,json}=await post('/'+op,'http://'+address)
  assert.equal(code,n===2?404:200)
  if (op==='list') assert.equal(json.dogs.length,n===0?1:2)
  else if(n!==2) assert.equal(json.snapshot.id,n===1?'sec97-latest':n===4?'sec97-separate':'audit-sec97-transfer')
}
assert.equal((await post('/list','http://'+address)).code,403)
server.close()
process.stdout.write('DONE\n',()=>process.exit(0))
