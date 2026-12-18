import { useState, type FormEvent } from 'react'
import {
  checkBreederText,
  NO_PUBLIC_REGISTER,
  STATE_REGISTERS,
  type AuState,
  type CheckResult,
} from '../../lib/breederNumber'

// Public breeder number checker. Runs entirely in the browser: nothing the
// visitor pastes is sent anywhere or stored. The official register opens
// in a new tab; iDogs never queries or scrapes it.

const STATES: AuState[] = ['SA', 'NSW', 'VIC', 'QLD', 'WA', 'TAS', 'ACT', 'NT']

function RegisterCard({ state, number }: { state: keyof typeof STATE_REGISTERS; number?: string }) {
  const r = STATE_REGISTERS[state]
  return (
    <div className="bc-hit">
      <strong>{r.name}{number ? `: ${number}` : ''}</strong>
      <div className="bc-small">{r.registerName}</div>
      <ol>{r.steps.map(s => <li key={s}>{s}</li>)}</ol>
      <a className="bc-btn" href={r.url} target="_blank" rel="noopener noreferrer">Open the official register</a>
    </div>
  )
}

function Result({ result }: { result: CheckResult }) {
  return (
    <>
      {result.kind === 'found' && result.numbers.map(n => <RegisterCard key={n.number} state={n.state} number={n.number} />)}
      {result.kind === 'missing' && (
        <>
          <div className="bc-hit bc-warn">
            <strong>No valid {STATE_REGISTERS[result.state].name} number found.</strong> Sellers there must show their {STATE_REGISTERS[result.state].numberLabel} ({STATE_REGISTERS[result.state].formatHint}) in every ad. Ask the seller for it before going further.
          </div>
          <RegisterCard state={result.state} />
        </>
      )}
      {result.kind === 'no-register' && (
        <div className="bc-hit bc-warn">
          <strong>{NO_PUBLIC_REGISTER[result.state]} has no public breeder register.</strong> Ask for the puppy’s microchip number and the seller’s council registration, and work through every item in the scam checklist.
        </div>
      )}
      {result.kind === 'unknown' && (
        <div className="bc-hit bc-warn">
          <strong>No breeder number found.</strong> Choose the state, or ask the seller for their breeder, source or supply number. A missing number in SA, NSW, VIC or QLD is a red flag.
        </div>
      )}
      {result.microchip && (
        <div className="bc-hit">
          <strong>Microchip number found: {result.microchip}</strong>
          <div className="bc-small">This identifies the puppy, not the breeder. Check which registry holds it.</div>
          <a className="bc-btn" href="https://www.petaddress.com.au/" target="_blank" rel="noopener noreferrer">Check microchip on Pet Address</a>
        </div>
      )}
    </>
  )
}

export default function BreederCheck({ guideLink = true, signupHref = '/signup' }: { guideLink?: boolean; signupHref?: string }) {
  const [text, setText] = useState('')
  const [state, setState] = useState<AuState | ''>('')
  const [result, setResult] = useState<CheckResult | null>(null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setResult(checkBreederText(text, state))
  }

  return (
    <div className="bc">
      <style>{CSS}</style>
      <div className="bc-grid">
        <div>
          <h2>Check a puppy breeder before you pay.</h2>
          <p className="bc-lead">Paste the breeder, source or supply number from a puppy ad, or the whole ad. We work out the state and send you to the official government register, with what to look for.</p>
          <ul className="bc-states">
            {(['SA', 'NSW', 'VIC', 'QLD'] as const).map(s => (
              <li key={s}><b>{s}</b><span>{STATE_REGISTERS[s].formatHint}</span></li>
            ))}
          </ul>
          {guideLink && <p className="bc-small"><a href="/breeder-check#guide">Read the puppy scam guide and checklist</a></p>}
        </div>
        <form className="bc-card" onSubmit={submit} aria-label="Check a breeder number">
          <label htmlFor="bc-text">Breeder number or puppy ad text</label>
          <textarea id="bc-text" value={text} onChange={e => setText(e.target.value)} placeholder="e.g. DACO123456, or paste the ad" />
          <label htmlFor="bc-state">State, if we can’t tell</label>
          <select id="bc-state" value={state} onChange={e => setState(e.target.value as AuState | '')}>
            <option value="">Detect automatically</option>
            {STATES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <button type="submit" className="bc-go">Check this breeder</button>
          <p className="bc-small">Nothing you paste is stored. The check happens on the government’s own site. iDogs is not affiliated with any government agency.</p>
          <div aria-live="polite">{result && <Result result={result} />}</div>
          {result && (
            <div className="bc-next">
              <strong>Next: work through the scam checklist below.</strong> When your puppy comes home, keep its microchip, vaccination and vet records in iDogs, free for up to two dogs.
              <a className="bc-btn bc-btn-alt" href={signupHref}>Start a free puppy record</a>
            </div>
          )}
        </form>
      </div>
    </div>
  )
}

const CSS = `
.bc{--bc-forest:var(--forest,#16302B);--bc-brass:var(--brass,#C08A2D);--bc-ink:var(--ink,#14231F);--bc-soft:var(--ink-soft,#4A5A54);--bc-line:var(--line,#D6CDB8)}
.bc *{box-sizing:border-box;min-width:0}
.bc-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:36px;align-items:start}
@media(max-width:860px){.bc-grid{grid-template-columns:minmax(0,1fr)}}
.bc h2{margin:0 0 14px}
.bc-lead{color:var(--bc-soft);max-width:52ch;margin:0 0 18px}
.bc-states{list-style:none;padding:0;margin:0 0 16px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.bc-states li{background:#fff;border:1px solid var(--bc-line);border-radius:12px;padding:12px}
.bc-states b{display:block;font-size:20px;color:var(--bc-forest)}
.bc-states span{font-size:14px;color:var(--bc-soft)}
.bc-card{background:#fff;border:1px solid var(--bc-line);border-radius:14px;padding:22px;box-shadow:0 18px 40px -28px rgba(0,0,0,.35);color:var(--bc-ink)}
.bc-card label{display:block;font-weight:700;margin:10px 0 6px}
.bc-card textarea,.bc-card select{width:100%;font:inherit;font-size:16px;padding:12px;border:1.5px solid var(--bc-line);border-radius:10px;background:#fff;color:var(--bc-ink)}
.bc-card textarea{min-height:96px;resize:vertical}
.bc-go{margin-top:14px;width:100%;min-height:48px;border:0;border-radius:10px;background:var(--bc-brass);color:var(--bc-forest);font:inherit;font-weight:800;font-size:16px;cursor:pointer}
.bc-small{font-size:13px;color:var(--bc-soft);margin:10px 0 0}
.bc-small a{color:var(--bc-forest);font-weight:700}
.bc-hit{border-left:5px solid var(--bc-forest);background:#EEF3F0;border-radius:8px;padding:14px;margin-top:12px}
.bc-hit ol{margin:8px 0 0;padding-left:20px}
.bc-warn{border-color:#B3261E;background:#FDECEB}
.bc-btn{display:inline-flex;align-items:center;min-height:44px;margin-top:10px;padding:0 16px;border-radius:10px;background:var(--bc-forest);color:#fff;font-weight:700;text-decoration:none}
.bc-next{margin-top:14px;padding:14px;border-radius:8px;background:#FDF3DC;font-size:15px}
.bc-btn-alt{background:var(--bc-brass);color:var(--bc-forest)}
.bc :focus-visible{outline:3px solid var(--bc-brass);outline-offset:2px}
`
