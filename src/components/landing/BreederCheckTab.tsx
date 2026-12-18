import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import BreederCheck from './BreederCheck'
import {
  GUIDE_CHECKLIST, GUIDE_FAQ, GUIDE_GOOD_BREEDER, GUIDE_INTRO, GUIDE_META, GUIDE_REPORT_LINKS,
  GUIDE_SCAM_SIGNS, GUIDE_STEPS, GUIDE_UPDATED, GUIDE_URL,
} from '../../../shared/breeder-guide.js'

// Breeder Check tab of the landing page (/breeder-check): the checker,
// the SEO guide, an email sign-up with Spam Act consent, and the path into
// iDogs. Words live in shared/breeder-guide.js, which also feeds the
// prerendered HTML that crawlers read.

const SIGNUP = '/signup?utm_source=idogs&utm_medium=breeder-check&utm_campaign=puppy-guide'
const CONSENT_TEXT = 'Yes, email me iDogs tips on choosing a breeder, puppy care and training, and iDogs news. I can unsubscribe at any time.'
const INTERESTS: Array<[string, string]> = [['breeder', 'Finding a good breeder'], ['training', 'Puppy training'], ['health', 'Puppy health and vaccinations']]

function useGuideHead() {
  useEffect(() => {
    const prevTitle = document.title
    const desc = document.querySelector('meta[name="description"]')
    const canon = document.querySelector('link[rel="canonical"]')
    const prevDesc = desc?.getAttribute('content') || ''
    const prevCanon = canon?.getAttribute('href') || ''
    document.title = GUIDE_META.title
    desc?.setAttribute('content', GUIDE_META.description)
    canon?.setAttribute('href', GUIDE_URL)
    return () => {
      document.title = prevTitle
      desc?.setAttribute('content', prevDesc)
      canon?.setAttribute('href', prevCanon)
    }
  }, [])
}

function EmailSignup() {
  const [email, setEmail] = useState('')
  const [consent, setConsent] = useState(false)
  const [interests, setInterests] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!consent) { setMsg({ ok: false, text: 'Please tick the box to agree to receive emails.' }); return }
    setBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/guide-subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, consent: true, interests }) })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(data.error || 'Something went wrong. Please try again.')
      setMsg({ ok: true, text: data.emailSent ? 'Check your inbox and click the link to confirm.' : data.status === 'confirmed' ? 'You’re already subscribed.' : 'Thanks, you’re on the list. We’ll email you to confirm.' })
      setEmail(''); setConsent(false); setInterests([])
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Something went wrong. Please try again.' })
    } finally { setBusy(false) }
  }

  return (
    <form className="bct-mail" onSubmit={submit} aria-label="Get the checklist by email">
      <h2>Get the checklist and puppy tips by email</h2>
      <p>We’ll send the checklist and the official register links, then occasional tips on choosing a breeder, training and puppy health.</p>
      <label htmlFor="bct-email">Email</label>
      <input id="bct-email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" disabled={busy} />
      <fieldset>
        <legend>What would you like tips on? (optional)</legend>
        {INTERESTS.map(([v, l]) => (
          <label key={v} className="bct-opt"><input type="checkbox" checked={interests.includes(v)} onChange={e => setInterests(i => e.target.checked ? [...i, v] : i.filter(x => x !== v))} disabled={busy} />{l}</label>
        ))}
      </fieldset>
      <label className="bct-opt bct-consent"><input id="bct-consent" type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} disabled={busy} /><span>{CONSENT_TEXT} See our <Link to="/privacy">Privacy Policy</Link>.</span></label>
      <button type="submit" className="bct-go" disabled={busy}>{busy ? 'Sending…' : 'Send me the checklist'}</button>
      {msg && <p className={msg.ok ? 'bct-ok' : 'bct-err'} role="status">{msg.text}</p>}
    </form>
  )
}

export default function BreederCheckTab() {
  useGuideHead()
  const [params] = useSearchParams()
  const emailStatus = params.get('email')
  const [ticked, setTicked] = useState<boolean[]>(() => GUIDE_CHECKLIST.map(() => false))
  const left = ticked.filter(t => !t).length

  return (
    <div className="bct">
      <style>{CSS}</style>
      <section className="bct-hero">
        <div className="wrap">
          {emailStatus && (
            <p className="bct-banner" role="status">
              {emailStatus === 'confirmed' ? 'Thanks, your email is confirmed.' : emailStatus === 'unsubscribed' ? 'You’ve been unsubscribed and won’t get more emails from us.' : 'That link has expired or is not valid.'}
            </p>
          )}
          <p className="eyebrow">Breeder Check · free tool for puppy buyers</p>
          <h1>{GUIDE_META.headline}</h1>
          <p className="bct-lead">{GUIDE_INTRO}</p>
        </div>
      </section>

      <section className="block alt" id="check"><div className="wrap"><BreederCheck guideLink={false} signupHref={SIGNUP} /></div></section>

      <article className="wrap bct-article" id="guide">
        <section><h2>Six warning signs of a puppy scam</h2>
          <div className="bct-cards">{GUIDE_SCAM_SIGNS.map(([t, d]) => <div key={t} className="bct-card"><h3>{t}</h3><p>{d}</p></div>)}</div>
        </section>
        <section id="good-breeder"><h2>How to find a good breeder</h2>
          <div className="bct-cards">{GUIDE_GOOD_BREEDER.map(([t, d]) => <div key={t} className="bct-card bct-good"><h3>{t}</h3><p>{d}</p></div>)}</div>
        </section>
        <section><h2>Four steps before you pay</h2>
          <ol className="bct-steps">{GUIDE_STEPS.map(([t, d]) => <li key={t}><strong>{t}</strong><span>{d}</span></li>)}</ol>
        </section>
        <section id="checklist"><h2>Puppy scam checklist</h2>
          <p className="bct-muted">Tick each item once you’ve confirmed it. Don’t pay until every item is ticked.</p>
          <ul className="bct-check">
            {GUIDE_CHECKLIST.map(([t, d], i) => (
              <li key={t}>
                <input type="checkbox" id={`bct-c${i}`} checked={ticked[i]} onChange={e => setTicked(x => x.map((v, j) => (j === i ? e.target.checked : v)))} />
                <label htmlFor={`bct-c${i}`}><strong>{t}</strong><small>{d}</small></label>
              </li>
            ))}
          </ul>
          <p className={left ? 'bct-score bct-red' : 'bct-score'}>{left ? `${left} of ${GUIDE_CHECKLIST.length} not confirmed yet. Don’t pay until they are.` : 'All confirmed. Still pay only by a traceable method.'}</p>
          <button type="button" className="bct-print" onClick={() => window.print()}>Print this checklist</button>
        </section>

        <section id="subscribe"><EmailSignup /></section>

        <section id="faq"><h2>Frequently asked questions</h2>
          <div className="bct-faq">{GUIDE_FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
        </section>
        <section><h2>If you think you’ve been scammed</h2>
          <p>{GUIDE_FAQ[GUIDE_FAQ.length - 1][1]}</p>
          <p className="bct-muted">{GUIDE_REPORT_LINKS.map(([t, u], i) => <span key={u}>{i ? ' · ' : ''}<a href={u} target="_blank" rel="noopener noreferrer">{t}</a></span>)}</p>
        </section>
        <p className="bct-fine">General information, not legal advice. Always confirm details on the official register for your state. Last updated {GUIDE_UPDATED}.</p>
      </article>

      <section className="final">
        <div className="wrap">
          <h2>Found your puppy? Keep its records in one place.</h2>
          <p>iDogs keeps your dog’s microchip, vaccinations, vet visits and documents together, with reminders. Free for up to two dogs.</p>
          <Link className="btn btn-primary" to={SIGNUP}>Start free</Link>
        </div>
      </section>
    </div>
  )
}

const CSS = `
.bct h1{font-size:clamp(32px,5vw,50px);margin:0 0 14px;max-width:22ch}
.bct-hero{background:var(--forest);color:var(--on-forest);padding:56px 0 48px}
.bct-lead{font-size:18px;color:var(--on-forest-soft);max-width:62ch;margin:0}
.bct-banner{background:var(--brass);color:var(--forest);font-weight:700;border-radius:10px;padding:10px 14px;display:inline-block;margin:0 0 18px}
.bct-article section{padding-top:48px}
.bct-article h2{font-size:clamp(26px,3.4vw,34px);margin:0 0 16px}
.bct-article h3{font-size:19px;margin:0 0 6px}
.bct-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media(max-width:860px){.bct-cards{grid-template-columns:minmax(0,1fr)}}
.bct-card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px}
.bct-good{border-top:4px solid var(--forest)}
.bct-card p{margin:0;color:var(--ink-soft)}
.bct-steps{list-style:none;counter-reset:s;padding:0;display:grid;gap:10px;margin:0}
.bct-steps li{counter-increment:s;display:grid;grid-template-columns:44px minmax(0,1fr);gap:4px 14px;background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px}
.bct-steps li::before{content:counter(s);grid-row:span 2;width:44px;height:44px;border-radius:50%;background:var(--forest);color:#fff;display:grid;place-items:center;font-weight:800}
.bct-steps span,.bct-muted{color:var(--ink-soft)}
.bct-muted a{color:var(--forest);font-weight:700}
.bct-check{list-style:none;padding:0;margin:16px 0 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px}
@media(max-width:760px){.bct-check{grid-template-columns:minmax(0,1fr)}}
.bct-check li{display:flex;gap:12px;align-items:flex-start;background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px}
.bct-check input,.bct-opt input{width:22px;height:22px;flex:none;margin-top:2px;accent-color:var(--forest)}
.bct-check strong,.bct-check small{display:block}
.bct-check small{color:var(--ink-soft);font-size:14px}
.bct-score{font-weight:800;font-size:18px;margin:16px 0 10px}
.bct-red{color:#B3261E}
.bct-print{min-height:44px;padding:0 18px;border-radius:10px;border:1.5px solid var(--forest);background:transparent;color:var(--forest);font:inherit;font-weight:700;cursor:pointer}
.bct-mail{background:var(--forest);color:var(--on-forest);border-radius:18px;padding:28px;max-width:760px}
.bct-mail p{color:var(--on-forest-soft)}
.bct-mail > label{display:block;font-weight:700;margin:14px 0 6px}
.bct-mail input[type=email]{width:100%;font:inherit;font-size:16px;padding:12px;border-radius:10px;border:0}
.bct-mail fieldset{border:0;padding:0;margin:16px 0 0}
.bct-mail legend{font-weight:700;margin-bottom:6px}
.bct-opt{display:flex;gap:10px;align-items:flex-start;margin:8px 0;min-height:32px}
.bct-consent{margin-top:16px;font-size:15px}
.bct-consent a{color:var(--on-forest);font-weight:700}
.bct-go{margin-top:14px;min-height:48px;padding:0 24px;border:0;border-radius:10px;background:var(--brass);color:var(--forest);font:inherit;font-weight:800;font-size:16px;cursor:pointer}
.bct-go:disabled{opacity:.6}
.bct-ok{color:#CFEFDE;font-weight:700}
.bct-err{color:#FFC9C4;font-weight:700}
.bct-faq details{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:10px}
.bct-faq summary{font-weight:700;cursor:pointer;min-height:28px}
.bct-faq p{margin:10px 0 0;color:var(--ink-soft)}
.bct-fine{font-size:13px;color:var(--ink-soft);margin:32px 0 0}
@media print{.lv2-page header,.bct-hero,#check,#subscribe,#faq,.final,footer,.sticky-cta,.bct-print{display:none!important}}
`
