import { useState } from 'react'
import { APP_PROMPT_DISMISS_KEY, getAppStoreLinks, shouldShowAppPrompt } from '../../lib/appDownloadPrompt'

function readDismissed(): boolean {
  try { return localStorage.getItem(APP_PROMPT_DISMISS_KEY) === '1' } catch { return false }
}

// In-flow (not fixed/sticky) so it never overlaps content on mobile Safari.
export default function AppDownloadBanner() {
  const [dismissed, setDismissed] = useState(readDismissed)
  const links = getAppStoreLinks()
  const native = document.documentElement.dataset.idogsNativePlatform
  if (!shouldShowAppPrompt({ links, nativePlatform: native, dismissed })) return null

  const btn: React.CSSProperties = {
    display: 'inline-block', padding: '8px 14px', borderRadius: 8, fontWeight: 600,
    fontSize: 14, background: '#1d4ed8', color: '#fff', textDecoration: 'none',
  }
  return (
    <div role="region" aria-label="Get the iDogs app" data-testid="app-download-banner" style={{
      display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, margin: '12px 16px 0',
      padding: '12px 48px 12px 14px', position: 'relative', border: '1px solid #bfdbfe', background: '#eff6ff', borderRadius: 10,
    }}>
      <span style={{ flex: '1 1 200px', fontSize: 14, color: '#1e3a8a' }}>
        📱 <strong>Take iDogs with you.</strong> Get the mobile app for your dogs' records on the go.
      </span>
      {links.ios && <a href={links.ios} target="_blank" rel="noopener noreferrer" style={btn}>App Store</a>}
      {links.android && <a href={links.android} target="_blank" rel="noopener noreferrer" style={btn}>Google Play</a>}
      <button type="button" aria-label="Dismiss app download banner" onClick={() => {
        try { localStorage.setItem(APP_PROMPT_DISMISS_KEY, '1') } catch { /* ignore */ }
        setDismissed(true)
      }} style={{ position: 'absolute', top: 0, right: 0, background: 'none', border: 0, fontSize: 20, lineHeight: 1, cursor: 'pointer', color: '#1e3a8a', padding: 8, minWidth: 44, minHeight: 44 }}>×</button>
    </div>
  )
}
