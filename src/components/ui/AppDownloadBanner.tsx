import { useState } from 'react'
import { APP_PROMPT_DISMISS_KEY, getAppStoreLinks, shouldShowAppPrompt } from '../../lib/appDownloadPrompt'

function readDismissed(): boolean {
  if (typeof localStorage === 'undefined') return false
  try { return localStorage.getItem(APP_PROMPT_DISMISS_KEY) === '1' } catch { return false }
}

// Compact, in-flow promo (never fixed/sticky, so it cannot overlap content).
// One placement per page: landing, auth pages, signed-in app shell. Web only.
export default function AppDownloadBanner({ style }: { style?: React.CSSProperties } = {}) {
  const [dismissed, setDismissed] = useState(readDismissed)
  const links = getAppStoreLinks()
  const native = typeof document === 'undefined' ? undefined : document.documentElement.dataset.idogsNativePlatform
  if (!shouldShowAppPrompt({ links, nativePlatform: native, dismissed })) return null

  const pill: React.CSSProperties = {
    flex: '0 0 auto', padding: '7px 16px', borderRadius: 999, fontWeight: 700, fontSize: 13,
    letterSpacing: '0.04em', background: '#1d4ed8', color: '#fff', textDecoration: 'none', lineHeight: 1.2,
  }
  return (
    <div role="region" aria-label="iDogs App" data-testid="app-download-banner" style={{
      display: 'flex', alignItems: 'center', gap: 10, boxSizing: 'border-box', maxWidth: '100%',
      margin: '12px 16px 0', padding: '8px 4px 8px 10px', background: '#fff',
      border: '1px solid #E2DFD8', borderRadius: 14, ...style,
    }}>
      <img src="/idogs-icon.png" alt="" width={40} height={40} style={{ flex: '0 0 auto', borderRadius: 10, objectFit: 'contain' }} />
      <div style={{ flex: '1 1 0', minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: '#1A1917', lineHeight: 1.25 }}>iDogs App</div>
        <div style={{ fontSize: 12, color: '#5C5A54', lineHeight: 1.3 }}>Your dog&apos;s world, in your pocket.</div>
      </div>
      {links.ios && <a href={links.ios} target="_blank" rel="noopener noreferrer" aria-label="Get the iDogs App on the App Store" style={pill}>GET</a>}
      {links.android && <a href={links.android} target="_blank" rel="noopener noreferrer" aria-label="Get the iDogs App on Google Play" style={pill}>GET</a>}
      <button type="button" aria-label="Dismiss app banner" onClick={() => {
        try { localStorage.setItem(APP_PROMPT_DISMISS_KEY, '1') } catch { /* ignore */ }
        setDismissed(true)
      }} style={{ flex: '0 0 auto', background: 'none', border: 0, fontSize: 18, lineHeight: 1, cursor: 'pointer', color: '#9A9891', minWidth: 36, minHeight: 44 }}>×</button>
    </div>
  )
}
