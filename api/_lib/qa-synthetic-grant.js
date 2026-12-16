// api/_lib/qa-synthetic-grant.js — QA-ONLY synthetic media grant check
// (IGV1-G09/G09A). Inert unless IGV1_QA_SYNTHETIC_GRANT is explicitly set; the
// live (unset) route has no grant, no counters and no extra reads. When set it
// requires the exact approved dedicated QA Firebase project; any other value or
// mismatched configuration FAILS CLOSED (mode 'invalid': the media route serves
// nothing and makes no provider call). No production-global quota exists: the
// only counters live on ONE fixture grant document.
//
// Grant document: qaSyntheticMediaGrants/{IGV1_QA_GRANT_ID}. Immutable (this
// code never writes them): projectId (must be the approved QA project), dogId
// (the single fixture dog), expiresAt. Operator-controlled, out of band and
// with no app endpoint: closing it (status 'closed' | 'revoked', or closedAt /
// revokedAt set). App-maintained counters: reservedCount, reservedBytes,
// activeCount, completedCount.
//
// Lifecycle of a fresh QA media request:
//   1. eligibility (Firestore only), then ONE admission transaction: grant is
//      open and not expired, fixture dog matches, count < 4 and total <= 1 MiB
//      (fixed 256 KiB reserved), and the request is marked in-flight
//      (activeCount + a persisted receipt in state 'active').
//   2. only then any Storage call.
//   3. in `finally`, a release transaction marks the receipt 'completed' and
//      decrements activeCount. Nothing is ever refunded: reservations stay
//      spent even if the provider fails, and the app never retries or resends.
// After the operator closes the grant, newly arriving requests are rejected in
// step 1 (zero bucket operations). Requests admitted BEFORE closure are not
// cancelled; they drain. While any is still active the response is a generic
// 404 ('closed-draining') — NOT a testable revoked state. Only when the grant
// is closed AND activeCount is 0 does the same link return 410, before any
// bucket metadata/read, and only for the grant's own fixture dog.

export const QA_PROJECT_ID = 'idogs-igv1-qa-261201-a7f3'
export const QA_GRANT_COLLECTION = 'qaSyntheticMediaGrants'
export const QA_MAX_COUNT = 4
export const QA_MAX_TOTAL_BYTES = 1024 * 1024
export const QA_RESERVE_BYTES = 256 * 1024
export const QA_RECEIPT_HEADER = 'X-IDOGS-QA-Receipt'

const GRANT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/

// Pure. {mode:'off'} | {mode:'invalid'} | {mode:'on', grantId}
export function resolveQaGrantConfig(env = process.env) {
  const flag = env.IGV1_QA_SYNTHETIC_GRANT
  if (flag === undefined || flag === '') return { mode: 'off' }
  if (flag !== '1') return { mode: 'invalid' }
  if (env.FIREBASE_PROJECT_ID !== QA_PROJECT_ID || env.IGV1_QA_FIREBASE_PROJECT_ID !== QA_PROJECT_ID) return { mode: 'invalid' }
  if (env.FIREBASE_STORAGE_BUCKET !== `${QA_PROJECT_ID}.firebasestorage.app`) return { mode: 'invalid' }
  const grantId = env.IGV1_QA_GRANT_ID
  if (typeof grantId !== 'string' || !GRANT_ID_RE.test(grantId)) return { mode: 'invalid' }
  return { mode: 'on', grantId }
}

function millis(value) {
  if (typeof value === 'number') return value
  if (value instanceof Date) return value.getTime()
  if (value && typeof value.toMillis === 'function') return value.toMillis()
  return NaN
}

const counter = value => (value === undefined ? 0 : Number.isSafeInteger(value) && value >= 0 ? value : NaN)

const isClosed = grant => grant.status === 'closed' || grant.status === 'revoked' || Boolean(grant.closedAt) || Boolean(grant.revokedAt) || grant.revoked === true
const isOpen = grant => grant.status === 'active' || grant.status === 'open'

// Pure: why `grant` may not admit a request for `dogId` right now, or null.
// 'closed-drained' is the ONLY reason that maps to 410.
export function grantDenial(grant, dogId, now) {
  if (!grant || typeof grant !== 'object') return 'missing'
  if (grant.projectId !== QA_PROJECT_ID || typeof grant.dogId !== 'string' || !grant.dogId) return 'bad-grant'
  if (grant.dogId !== dogId) return 'not-fixture'
  const active = counter(grant.activeCount)
  if (Number.isNaN(active)) return 'bad-counters'
  if (isClosed(grant)) return active === 0 ? 'closed-drained' : 'closed-draining'
  if (!isOpen(grant)) return 'inactive'
  const expires = millis(grant.expiresAt)
  if (!Number.isFinite(expires) || expires <= now) return 'expired'
  return null
}

// Atomic admission. Returns {ok:true, receiptId} or {ok:false, reason}. Any
// thrown error (Firestore unavailable, contention exhausted) propagates: the
// caller fails closed without touching Storage.
export async function admitQaGrant({ db, grantId, dogId, receiptId, now = Date.now() }) {
  const ref = db.collection(QA_GRANT_COLLECTION).doc(grantId)
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref)
    const grant = snap.exists ? snap.data() : null
    const denial = grantDenial(grant, dogId, now)
    if (denial) return { ok: false, reason: denial }
    const count = counter(grant.reservedCount)
    const bytes = counter(grant.reservedBytes)
    const active = counter(grant.activeCount)
    if (Number.isNaN(count) || Number.isNaN(bytes)) return { ok: false, reason: 'bad-counters' }
    if (count + 1 > QA_MAX_COUNT || bytes + QA_RESERVE_BYTES > QA_MAX_TOTAL_BYTES) return { ok: false, reason: 'quota' }
    tx.update(ref, { reservedCount: count + 1, reservedBytes: bytes + QA_RESERVE_BYTES, activeCount: active + 1 })
    // Opaque receipt: random id + fixed size + lifecycle state only — no
    // identifiers or secrets.
    tx.set(ref.collection('receipts').doc(receiptId), { reservedBytes: QA_RESERVE_BYTES, state: 'active', at: now })
    return { ok: true, receiptId }
  })
}

// Marks one admitted request completed (drained). Idempotent per receipt and
// NEVER refunds count or bytes. Fails closed: inconsistent counters leave the
// grant untouched, so it stays 'draining' rather than appearing drained.
export async function releaseQaGrant({ db, grantId, receiptId, now = Date.now() }) {
  const ref = db.collection(QA_GRANT_COLLECTION).doc(grantId)
  const receiptRef = ref.collection('receipts').doc(receiptId)
  return db.runTransaction(async tx => {
    const grantSnap = await tx.get(ref)
    const receiptSnap = await tx.get(receiptRef)
    if (!grantSnap.exists || !receiptSnap.exists || receiptSnap.data().state !== 'active') return false
    const grant = grantSnap.data()
    const active = counter(grant.activeCount)
    const completed = counter(grant.completedCount)
    if (Number.isNaN(active) || Number.isNaN(completed) || active < 1) return false
    tx.update(ref, { activeCount: active - 1, completedCount: completed + 1 })
    tx.update(receiptRef, { state: 'completed', completedAt: now })
    return true
  })
}
