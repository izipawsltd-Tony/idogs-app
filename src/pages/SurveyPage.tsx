import { Link } from 'react-router-dom'

export default function SurveyPage() {
  return (
    <main style={{ minHeight: '100vh', background: 'var(--sand)', display: 'grid', placeItems: 'center', padding: 24 }}>
      <section aria-labelledby="survey-title" style={{ maxWidth: 480, background: 'var(--white)', borderRadius: 20, padding: '40px 32px', border: '1px solid var(--border)' }}>
        <p style={{ fontSize: 16, fontWeight: 800, color: 'var(--green)' }}>iDogs</p>
        <h1 id="survey-title" style={{ fontSize: 28, lineHeight: 1.2, margin: '16px 0' }}>The survey is paused</h1>
        <p style={{ lineHeight: 1.6, marginBottom: 24 }}>Thanks for your interest. We’re not accepting new responses right now. If you’ve already completed the survey, there’s no need to submit it again.</p>
        <Link to="/" style={{ display: 'inline-block', padding: '12px 18px', background: 'var(--green)', color: '#fff', borderRadius: 10, fontWeight: 700 }}>Back to iDogs</Link>
      </section>
    </main>
  )
}
