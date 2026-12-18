import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import LegalNav from '../components/legal/LegalNav'
import BreederCheck from '../components/landing/BreederCheck'
import { PUPPY_SCAM_CHECKLIST } from '../lib/breederNumber'

// Public guide: how to avoid puppy scams in Australia, with the breeder
// number checker and a tickable, printable checklist. Content only — no
// data is collected on this page.

const SIGNS: Array<[string, string]> = [
  ['The price is too good', 'Scam ads price popular breeds well below other sellers to make you act fast.'],
  ['You can’t see the puppy', 'Excuses about distance, COVID, a sick relative or a busy schedule stop you from visiting or calling live.'],
  ['Payment by gift card, crypto or bank transfer', 'These are hard to trace or reverse. Genuine breeders accept traceable payment and give a receipt.'],
  ['Extra fees keep appearing', 'After the deposit, a “transport company” asks for crate, insurance or quarantine fees.'],
  ['No breeder or microchip number', 'In SA, NSW, VIC and QLD sellers must show an identifying number in every ad.'],
  ['The same photos appear elsewhere', 'Scammers reuse photos from real breeders’ websites and social media.'],
]

const STEPS: Array<[string, string]> = [
  ['Check the number', 'Use the checker above to open the official register for the seller’s state and confirm the name matches.'],
  ['Talk live and visit', 'Start a video call yourself, or visit, and ask to see the puppy with its mother.'],
  ['Get it in writing', 'Ask for the vet check, vaccination and worming record, microchip number and a sale contract before paying.'],
  ['Pay safely', 'Use a traceable method and pay the balance when you collect the puppy.'],
]

export default function PuppyScamGuidePage() {
  const [ticked, setTicked] = useState<boolean[]>(() => PUPPY_SCAM_CHECKLIST.map(() => false))
  const left = ticked.filter(t => !t).length

  useEffect(() => {
    document.title = 'How to avoid puppy scams in Australia | iDogs'
  }, [])

  return (
    <div className="psg">
      <style>{CSS}</style>
      <LegalNav />
      <header className="psg-hero">
        <div className="psg-wrap">
          <p className="psg-kicker">Puppy buyer guide</p>
          <h1>How to avoid puppy scams in Australia</h1>
          <p className="psg-lead">Most puppy scams follow the same pattern: a cheap ad, no way to see the puppy, and pressure to pay by transfer. Check the breeder’s number on the official register, see the puppy live, and never pay before you have done both.</p>
        </div>
      </header>

      <section className="psg-band"><div className="psg-wrap"><BreederCheck guideLink={false} /></div></section>

      <section className="psg-wrap psg-sec">
        <h2>Six warning signs</h2>
        <div className="psg-cards">
          {SIGNS.map(([t, d]) => <div key={t} className="psg-card"><h3>{t}</h3><p>{d}</p></div>)}
        </div>
      </section>

      <section className="psg-wrap psg-sec">
        <h2>Four steps before you pay</h2>
        <ol className="psg-steps">
          {STEPS.map(([t, d]) => <li key={t}><strong>{t}</strong><span>{d}</span></li>)}
        </ol>
      </section>

      <section className="psg-wrap psg-sec" id="checklist">
        <h2>Puppy scam checklist</h2>
        <p className="psg-muted">Tick each item once you have confirmed it. Don’t pay until every item is ticked.</p>
        <ul className="psg-check">
          {PUPPY_SCAM_CHECKLIST.map((c, i) => (
            <li key={c.title}>
              <input type="checkbox" id={`psg-c${i}`} checked={ticked[i]} onChange={e => setTicked(t => t.map((v, j) => (j === i ? e.target.checked : v)))} />
              <label htmlFor={`psg-c${i}`}><strong>{c.title}</strong><small>{c.detail}</small></label>
            </li>
          ))}
        </ul>
        <p className={left ? 'psg-score psg-red' : 'psg-score'}>
          {left ? `${left} of ${PUPPY_SCAM_CHECKLIST.length} not confirmed yet. Don’t pay until they are.` : 'All confirmed. Still pay only by a traceable method.'}
        </p>
        <button type="button" className="psg-print" onClick={() => window.print()}>Print this checklist</button>
      </section>

      <section className="psg-wrap psg-sec">
        <h2>If you think you’ve been scammed</h2>
        <p>Contact your bank straight away to try to stop or recover the payment. Report the scam to Scamwatch and ReportCyber, and report the ad to the website where you saw it.</p>
        <p className="psg-muted"><a href="https://www.scamwatch.gov.au/report-a-scam" target="_blank" rel="noopener noreferrer">Scamwatch: report a scam</a> · <a href="https://www.cyber.gov.au/report-and-recover/report" target="_blank" rel="noopener noreferrer">ReportCyber</a></p>
      </section>

      <section className="psg-final">
        <div className="psg-wrap">
          <h2>Bought a puppy? Keep its records in one place.</h2>
          <p>iDogs keeps your dog’s microchip, vaccinations and documents together, free for up to two dogs.</p>
          <Link className="psg-cta" to="/signup">Start free</Link>
          <p className="psg-fine">This guide is general information, not legal advice. Always confirm details on the official register for your state.</p>
        </div>
      </section>
    </div>
  )
}

const CSS = `
.psg{--forest:#16302B;--brass:#C08A2D;--ink:#14231F;--ink-soft:#4A5A54;--line:#D6CDB8;background:#F5F1E8;color:var(--ink);font-family:var(--font-body);min-height:100vh;line-height:1.55}
.psg *{box-sizing:border-box;min-width:0}
.psg h1,.psg h2,.psg h3{font-family:'Fraunces','Georgia',serif;font-weight:600;line-height:1.08;margin:0 0 12px}
.psg h1{font-size:clamp(32px,5vw,48px)}
.psg h2{font-size:clamp(26px,3.4vw,34px)}
.psg h3{font-size:19px}
.psg-wrap{max-width:1180px;margin:0 auto;padding:0 24px}
.psg-hero{background:var(--forest);color:#EFE9DA;padding:56px 0 48px}
.psg-kicker{color:var(--brass);font-weight:700;margin:0 0 12px}
.psg-lead{font-size:18px;color:#C9D6CF;max-width:62ch;margin:0}
.psg-band{background:#EAE3D3;padding:48px 0}
.psg-sec{padding-top:48px;padding-bottom:8px}
.psg-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media(max-width:860px){.psg-cards{grid-template-columns:minmax(0,1fr)}}
.psg-card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px}
.psg-card p{margin:0;color:var(--ink-soft)}
.psg-steps{list-style:none;counter-reset:s;padding:0;display:grid;gap:10px;margin:0}
.psg-steps li{counter-increment:s;display:grid;grid-template-columns:44px minmax(0,1fr);gap:4px 14px;background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px}
.psg-steps li::before{content:counter(s);grid-row:span 2;width:44px;height:44px;border-radius:50%;background:var(--forest);color:#fff;display:grid;place-items:center;font-weight:800}
.psg-steps span{color:var(--ink-soft)}
.psg-muted{color:var(--ink-soft)}
.psg-muted a{color:var(--forest);font-weight:700}
.psg-check{list-style:none;padding:0;margin:16px 0 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px}
@media(max-width:760px){.psg-check{grid-template-columns:minmax(0,1fr)}}
.psg-check li{display:flex;gap:12px;align-items:flex-start;background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px}
.psg-check input{width:22px;height:22px;flex:none;margin-top:2px;accent-color:var(--forest)}
.psg-check strong,.psg-check small{display:block}
.psg-check small{color:var(--ink-soft);font-size:14px}
.psg-score{font-weight:800;font-size:18px;margin:16px 0 10px}
.psg-red{color:#B3261E}
.psg-print{min-height:44px;padding:0 18px;border-radius:10px;border:1.5px solid var(--forest);background:transparent;color:var(--forest);font:inherit;font-weight:700;cursor:pointer}
.psg-final{background:var(--forest);color:#EFE9DA;padding:48px 0;margin-top:48px}
.psg-final p{color:#C9D6CF;max-width:60ch}
.psg-cta{display:inline-flex;align-items:center;min-height:48px;padding:0 24px;border-radius:10px;background:var(--brass);color:var(--forest);font-weight:800;text-decoration:none}
.psg-fine{font-size:13px;margin-top:20px}
.psg :focus-visible{outline:3px solid var(--brass);outline-offset:2px}
@media print{.psg nav,.psg-hero,.psg-band,.psg-final,.psg-print{display:none}.psg{background:#fff}}
`
