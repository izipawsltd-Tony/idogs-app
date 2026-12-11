import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import PrivacyPreferencesLink from '../PrivacyPreferencesLink'
import './auth-layout.css'
import AppDownloadBanner from './AppDownloadBanner'
export default function AuthLayout({ title, description, children, backTo = '/', backLabel = 'Back to iDogs' }: { title: string; description: string; children: ReactNode; backTo?: string; backLabel?: string }) {
  return <main className="idogs-auth"><header className="idogs-auth-header"><Link to="/" aria-label="iDogs home"><img src="/01_idogs_primary_horizontal_transparent.png" alt="iDogs" /></Link><Link to={backTo}>{backLabel}</Link></header><AppDownloadBanner style={{ maxWidth: 460, margin: '0 auto 16px' }} /><section className="idogs-auth-card"><div className="idogs-auth-heading"><span className="idogs-auth-eyebrow">YOUR DOG. THEIR STORY.</span><h1>{title}</h1><p>{description}</p></div>{children}</section><footer className="idogs-auth-footer">iDogs · Every dog’s story, forever<br /><Link to="/privacy">Privacy Policy</Link> · <Link to="/terms">Terms</Link> · <PrivacyPreferencesLink style={{ fontSize: 12, color: '#085041' }} /></footer></main>
}
