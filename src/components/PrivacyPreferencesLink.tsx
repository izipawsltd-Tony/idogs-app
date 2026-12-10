import type { CSSProperties } from 'react'
import { isWebsiteContext, openPrivacyPreferences } from '../lib/privacyPreferences'

// Plain text link that reopens the existing Privacy Preferences dialog. Not rendered in the native app.
export default function PrivacyPreferencesLink({ className = 'privacy-pref-link', style }: { className?: string; style?: CSSProperties }) {
  if (!isWebsiteContext()) return null
  return <button type="button" className={className} aria-haspopup="dialog" onClick={openPrivacyPreferences}
    style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer', ...style }}>Privacy Preferences</button>
}
