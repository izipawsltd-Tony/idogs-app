import { useEffect, useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import type { User } from 'firebase/auth'
import { sendSurveyPromo } from '../lib/email'
import type { ToastMessage } from '../types'

interface Props {
  toast: (msg: string, type?: ToastMessage['type']) => void
}

interface SurveyResponse {
  id: string
  name: string
  email: string
  state: string
  ankc: string
  dogCount: string
  litterCount: string
  tools: string[]
  toolsOther: string
  headache: string
  missingRecords: string
  wtp: string
  softwareBefore: string
  softwareWhich: string
  status: 'pending' | 'approved' | 'code_sent'
}

const ADMIN_EMAIL = 'trunghieungo@gmail.com'

export default function AdminSurveyPage({ toast }: Props) {
  const { user } = useAuth()
  // Admin only
  if (!user?.emailVerified || user.email?.toLowerCase() !== ADMIN_EMAIL) {
    return (
      <div style={{ padding: 40, textAlign: 'center' }}>
        <div style={{ fontSize: 48, marginBottom: 16 }}>🔒</div>
        <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--dark)' }}>Admin only</div>
      </div>
    )
  }

  return <SurveyList key={user.uid} user={user} toast={toast} />
}

function SurveyList({ user, toast }: Props & { user: User }) {
  const [cursor, setCursor] = useState<string | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [responses, setResponses] = useState<SurveyResponse[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'code_sent'>('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [sending, setSending] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      setLoading(true)
      setFailed(false)
      try {
        const token = await user.getIdToken()
        const response = await fetch('/api/survey' + (cursor ? '?after=' + encodeURIComponent(cursor) : ''), {
          signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + token },
        })
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (!Array.isArray(data.rows)) throw new Error()
        if (!signal.aborted) {
          setResponses(prev => cursor ? [...prev, ...data.rows] : data.rows)
          setNext(data.next)
        }
      } catch {
        if (!signal.aborted) {
          setResponses([])
          setFailed(true)
        }
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [cursor, user])

  async function sendPromoCode(response: SurveyResponse) {
    setSending(response.id)
    try {
      const { promoCode } = await sendSurveyPromo(response.id)
      setResponses(prev => prev.map(r => r.id === response.id ? { ...r, status: 'code_sent', promoCode } : r))
      toast(`Promo code sent to ${response.email} ✓`, 'success')
    } catch {
      toast('Failed to send promo code', 'error')
    } finally {
      setSending(null)
    }
  }

  const filtered = responses.filter(r => filter === 'all' || r.status === filter)

  const stats = {
    total: responses.length,
    pending: responses.filter(r => r.status === 'pending').length,
    sent: responses.filter(r => r.status === 'code_sent').length,
    nsw: responses.filter(r => r.state === 'NSW').length,
    ankc: responses.filter(r => r.ankc === 'Yes').length,
  }

  if (failed) return <div role="alert">Failed to load responses. Reload to try again.</div>
  if (loading) return <div style={{ padding: 40, display: 'flex', justifyContent: 'center' }}><div className="spinner" /></div>

  return (
    <div style={{ padding: 32, maxWidth: 900 }}>
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 600, color: 'var(--dark)', marginBottom: 4 }}>
          Survey Responses
        </h1>
        <p style={{ fontSize: 14, color: 'var(--light)' }}>Market validation data from breeder feedback survey.</p>
      </div>

      {next && <button className="btn btn-secondary" onClick={() => setCursor(next)}>Load more responses</button>}
      {next && <p>Totals include loaded responses only.</p>}
      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 12, marginBottom: 24 }}>
        {[
          { label: 'Total', value: stats.total, color: 'var(--dark)' },
          { label: 'Pending review', value: stats.pending, color: 'var(--gold)' },
          { label: 'Code sent', value: stats.sent, color: 'var(--green)' },
          { label: 'NSW breeders', value: stats.nsw, color: '#2E7D4E' },
          { label: 'Dogs Australia registered', value: stats.ankc, color: '#6BAE7B' },
        ].map(stat => (
          <div key={stat.label} style={{ background: 'var(--white)', borderRadius: 12, padding: '16px', border: '1px solid var(--border)', textAlign: 'center' }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, color: stat.color }}>{stat.value}</div>
            <div style={{ fontSize: 12, color: 'var(--light)', marginTop: 4 }}>{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Filter tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {(['all', 'pending', 'approved', 'code_sent'] as const).map(f => (
          <button key={f} onClick={() => setFilter(f)}
            style={{ padding: '6px 14px', borderRadius: 20, fontSize: 13, fontWeight: 500, cursor: 'pointer',
              border: `1.5px solid ${filter === f ? 'var(--green)' : 'var(--border)'}`,
              background: filter === f ? 'var(--green-light)' : 'var(--white)',
              color: filter === f ? 'var(--green)' : 'var(--mid)' }}>
            {f === 'all' ? 'All' : f === 'code_sent' ? 'Code sent' : f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>

      {/* Responses list */}
      {filtered.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px', color: 'var(--light)', fontSize: 14 }}>
          No responses yet.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {filtered.map(r => (
            <div key={r.id} style={{ background: 'var(--white)', borderRadius: 12, border: '1px solid var(--border)', overflow: 'hidden' }}>
              {/* Row header */}
              <div style={{ display: 'flex', alignItems: 'center', padding: '14px 16px', gap: 12, cursor: 'pointer' }}
                onClick={() => setExpanded(expanded === r.id ? null : r.id)}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--dark)' }}>{r.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--light)' }}>{r.email} · {r.state} · {r.dogCount} dogs · {r.litterCount} litters/yr</div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
                  {r.ankc === 'Yes' && <span style={{ fontSize: 11, background: 'var(--green-light)', color: 'var(--green)', padding: '2px 8px', borderRadius: 10, fontWeight: 600 }}>Dogs Australia</span>}
                  <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 10, fontWeight: 600,
                    background: r.status === 'pending' ? 'var(--gold-light)' : r.status === 'code_sent' ? 'var(--green-light)' : 'var(--sand)',
                    color: r.status === 'pending' ? 'var(--gold)' : r.status === 'code_sent' ? 'var(--green)' : 'var(--mid)' }}>
                    {r.status === 'pending' ? '⏳ Pending' : r.status === 'code_sent' ? '✓ Code sent' : '✓ Approved'}
                  </span>
                  {r.status === 'pending' && (
                    <button className="btn btn-primary btn-sm"
                      onClick={e => { e.stopPropagation(); sendPromoCode(r) }}
                      disabled={sending === r.id}
                      style={{ fontSize: 12, padding: '5px 12px' }}>
                      {sending === r.id ? <span className="spinner" style={{ width: 12, height: 12, borderTopColor: '#fff' }} /> : '🎁 Send code'}
                    </button>
                  )}
                </div>
              </div>

              {/* Expanded detail */}
              {expanded === r.id && (
                <div style={{ padding: '0 16px 16px', borderTop: '1px solid var(--sand)' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
                    {[
                      { label: 'Tools used', value: [...(r.tools || []), r.toolsOther].filter(Boolean).join(', ') },
                      { label: 'Software before', value: r.softwareBefore + (r.softwareWhich ? ` — ${r.softwareWhich}` : '') },
                      { label: 'Missing records issue', value: r.missingRecords },
                      { label: 'WTP (2hrs saved/week)', value: r.wtp },
                      { label: 'Biggest headache', value: r.headache },
                    ].map(item => (
                      <div key={item.label} style={{ background: 'var(--sand)', borderRadius: 8, padding: '10px 12px' }}>
                        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--light)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>{item.label}</div>
                        <div style={{ fontSize: 13, color: 'var(--dark)', lineHeight: 1.5 }}>{item.value || '—'}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
