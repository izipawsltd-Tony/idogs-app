// Transaction filter for the six preseeded QA fixtures. Never provisions a client.
import assert from 'node:assert/strict'
export function boundCorrection(db,uid,mark,started,versions) {
  assert.match(mark,/^[a-f0-9]{24}$/)
  assert.ok(Number.isSafeInteger(started))
  const hosted=db.projectId==='idogs-igv1-qa-261201-a7f3'
  if(hosted)assert.equal(uid,'sec97-breeder')
  else assert.ok(db.projectId==='demo-idogs-qa'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8080')
  const id='sec13-'+mark
  const paths=['litters/'+id,'dogs/'+id+'-a','dogs/'+id+'-b','litterQuotaLedger/'+id,
    'users/'+uid,'litterQuotaCredits/'+id]
  const [litter,owned,moved,ledger]=paths
  const nativeRun=db.runTransaction.bind(db)
  const remaining={read:80,write:12,delete:6}
  const charge=(key,n)=>{
    const elapsed=Date.now()-started
    assert.ok(elapsed>=0&&elapsed<(key==='delete'?900000:720000))
    assert.ok(Object.hasOwn(remaining,key)&&Number.isSafeInteger(n)&&n>0&&remaining[key]>=n)
    remaining[key]-=n
  }
  const execute=callback=>nativeRun(async tx=>{
    const seen=new Map()
    const written=new Set()
    const check=snap=>{
      assert.ok(snap.exists&&paths.includes(snap.ref.path)&&snap.get('sec97Run')===mark)
      assert.ok(snap.updateTime.isEqual(versions.get(snap.ref.path)))
      seen.set(snap.ref.path,snap)
    }
    return callback({
      async get(ref){
        if(ref.path===undefined || ref.path==='litterQuotaLedger'){
          const expected=db.collection('litterQuotaLedger').where('litterId','==',id)
          assert.ok(ref.isEqual(expected))
          charge('read',2)
          const rows=await tx.get(expected.limit(2))
          assert.equal(rows.size,1)
          assert.equal(rows.docs[0].ref.path,ledger)
          check(rows.docs[0])
          return rows
        }
        assert.ok([litter,owned,moved].includes(ref.path))
        charge('read',1)
        const snap=await tx.get(ref)
        check(snap)
        if(ref.path===litter){
          assert.equal(snap.get('tenantId'),uid)
          assert.deepEqual(snap.get('puppyIds'),[id+'-a',id+'-b'])
          assert.ok(snap.get('actualBirthDate'))
        }
        return snap
      },
      update(ref,value){
        assert.ok([litter,owned].includes(ref.path)&&!written.has(ref.path))
        assert.ok([litter,owned,moved,ledger].every(p=>seen.has(p)))
        const fields=ref.path===litter?['actualBirthDate']:['dateOfBirth','updatedAt']
        assert.deepEqual(Object.keys(value).sort(),fields)
        assert.ok(['2026-11-08','2026-11-09'].includes(value[fields[0]]))
        written.add(ref.path)
        charge('write',1)
        tx.update(ref,value,{lastUpdateTime:seen.get(ref.path).updateTime})
      }
    })
  },{maxAttempts:1})
  return {execute,charge,paths:Object.freeze(paths),balance:()=>({...remaining})}
}
