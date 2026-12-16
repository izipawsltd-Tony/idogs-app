// Proof of reconciliation for two synthetic rows only. No live database entry point.
import { assertLocal,project } from './backend.mjs'
import { legacySurveyClaims, SURVEY_INDEX_VERSION } from '../api/_lib/survey-delivery.js'
export async function reconcileDemo(db, stage='inspect') {
  assertLocal()
  if (db.projectId!==project || !['inspect','stage','certify'].includes(stage)) throw Error('Target')
  const source=db.collection('surveyResponses')
  const claims=db.collection('_surveyClaims')
  const marker=db.doc('_surveyIndex/legacy')
  return db.runTransaction(async tx=>{
    const docs=await tx.get(source.limit(3))
    const found=await tx.get(claims.limit(3))
    const status=await tx.get(marker)
    if (docs.size!==2 || found.size>2 || status.exists) throw Error('State')
    const rows=docs.docs.map(d=>({id:d.id,email:d.get('email')}))
    if (!rows.every(r=>/^legacy-[12]$/.test(r.id) && typeof r.email==='string' &&
        /^[a-z]+@example\.invalid$/i.test(r.email.trim()))) throw Error('Unexpected fixture')
    const missing=legacySurveyClaims(rows)
    if (missing.size!==rows.length) throw Error('Duplicate')
    for (const existing of found.docs) {
      if (missing.get(existing.id)?.responseId!==existing.get('responseId') || !missing.delete(existing.id))
        throw Error('Conflict')
    }
    if (stage==='stage') for(const [key,data] of missing) tx.create(claims.doc(key),data)
    if (stage==='certify') {
      if (missing.size) throw Error('Incomplete')
      tx.create(marker,{complete:true,version:SURVEY_INDEX_VERSION})
    }
    return {matched:found.size,missing:missing.size}
  })
}
