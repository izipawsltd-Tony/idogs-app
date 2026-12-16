import { legacyTransferHistory } from './ownership-history.js'

function jsonValue(value) {
  if (value == null) return value
  if (typeof value?.toDate === 'function') return value.toDate().toISOString()
  if (Array.isArray(value)) return value.map(jsonValue)
  if (typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = jsonValue(v)
    return out
  }
  return value
}

function publicSnapshot(doc) {
  const data = doc.data()
  return jsonValue({
    id: doc.id,
    snapshotVersion: data.snapshotVersion || 1,
    historyAvailability: data.historyAvailability || 'snapshot',
    recoveredAt: data.recoveredAt || null,
    recoveryMethod: data.recoveryMethod || null,
    recoveredMedia: (data.recoveredMedia || []).map((_, index) => ({ id: String(index) })),
    auditEntries: data.auditEntries || [],
    dogId: data.dogId,
    fromOwnerId: data.fromOwnerId,
    transferredAt: data.transferredAt,
    toOwnerName: data.toOwnerName,
    toOwnerEmail: data.toOwnerEmail,
    dog: data.dog || {},
    vaccineRecords: data.vaccineRecords || [],
    wormingRecords: data.wormingRecords || [],
    healthTests: data.healthTests || [],
    activityNotes: data.activityNotes || [],
    documents: data.documents || [],
    reminders: data.reminders || [],
    heatCycles: data.heatCycles || [],
    scanCount: Number(data.scanCount || 0),
  })
}

// Both the normal handler and the isolated QA adapter pass owner-scoped reads.
export function historyResult({ snapshots, ownAudit, uid, action, dogId }) {
  if (!uid || snapshots.docs.some(d => d.data().fromOwnerId !== uid) ||
      ownAudit.docs.some(d => d.data().tenantId !== uid)) throw new Error('History scope mismatch')
  const legacy = legacyTransferHistory(ownAudit.docs.map(d => jsonValue({ ...d.data(), id: d.id })), uid)
  if (action === 'detail') {
    const docs = snapshots.docs.filter(d => d.data().dogId === dogId).sort((a, b) =>
      String(jsonValue(b.data().transferredAt) || '').localeCompare(String(jsonValue(a.data().transferredAt) || ''))
    )
    const snapshot = docs.length ? publicSnapshot(docs[0]) : legacy.find(s => s.dogId === dogId)
    if (!snapshot) return { status: 404, body: { error: 'History not found' } }
    return { status: 200, body: { snapshot } }
  }

  const latestByDog = new Map()
  for (const doc of snapshots.docs) {
    const current = latestByDog.get(doc.data().dogId)
    if (!current || String(jsonValue(doc.data().transferredAt) || '') > String(jsonValue(current.data().transferredAt) || '')) {
      latestByDog.set(doc.data().dogId, doc)
    }
  }
  const histories = Array.from(latestByDog.values()).map(publicSnapshot)
  histories.push(...legacy.filter(s => !latestByDog.has(s.dogId)))
  const dogs = histories.map(s => {
    return {
      ...s.dog,
      id: s.dogId,
      status: 'transferred',
      currentOwnerId: '__historical__',
      historicalSnapshot: true,
      historyAvailability: s.historyAvailability || 'snapshot',
      historySnapshotId: s.id,
      transferredAt: s.transferredAt,
      buyerName: s.toOwnerName,
      buyerEmail: s.toOwnerEmail,
    }
  })
  return { status: 200, body: { dogs } }
}
