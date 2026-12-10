import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { scheduleLandingBeacon } from '../lib/landingBeacon'
import { captureAcquisition } from '../lib/acquisition'
import { OPEN_PRIVACY_PREFERENCES_EVENT, isWebsiteContext } from '../lib/privacyPreferences'
import { readMetaConsent, setMetaConsent, suspendMetaTracking, trackMarketingPage } from '../lib/metaPixel'

// Privacy Preferences (advertising measurement consent).
//
// UX (Owner, IGV1-UX-01, 10 Dec 2026): the floating "Ad privacy choices" pill is removed.
// The same dialog is now opened by plain "Privacy Preferences" text links (landing footer,
// Privacy Policy, Signup/Login footer, Settings) via openPrivacyPreferences(). There is no
// fixed/sticky element and no first-visit banner.
//
// Consent semantics are UNCHANGED: Meta Pixel stays off until the visitor
// explicitly chooses "Allow ad measurement" (see lib/metaPixel.ts — pixel()
// returns nothing without a stored 'granted' choice). No choice = no Meta tracking.
// Separate and first-party only: lib/acquisition (campaign ids on the new
// profile) and lib/landingBeacon (anonymous load counts) send nothing to Meta.

export default function MarketingMeasurement() {
  const { pathname, search } = useLocation()
  const [consent, setConsent] = useState(readMetaConsent)
  const [open, setOpen] = useState(false)
  const dialogRef = useRef<HTMLElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)

  useEffect(() => { scheduleLandingBeacon(search, pathname) }, [pathname, search])
  useEffect(() => { captureAcquisition(search, pathname) }, [pathname, search])

  useEffect(() => {
    suspendMetaTracking()
    trackMarketingPage()
  }, [pathname, search, consent])

  // Any "Privacy Preferences" link opens the dialog (web only; the native app has no Meta measurement).
  useEffect(() => {
    if (!isWebsiteContext()) return
    const show = () => {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setConsent(readMetaConsent())
      setOpen(true)
    }
    window.addEventListener(OPEN_PRIVACY_PREFERENCES_EVENT, show)
    return () => window.removeEventListener(OPEN_PRIVACY_PREFERENCES_EVENT, show)
  }, [])

  // Dialog: focus the first choice on open, close on Escape, keep Tab inside, return focus to the opener.
  useEffect(() => {
    if (!open) return
    dialogRef.current?.querySelector<HTMLButtonElement>('button[data-choice]')?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { close(); return }
      if (event.key !== 'Tab') return
      const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? [])
      if (!items.length) return
      const first = items[0], last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) return null

  function close() {
    setOpen(false)
    window.setTimeout(() => openerRef.current?.focus?.(), 0)
  }
  function choose(value: 'granted' | 'denied') {
    setMetaConsent(value)
    setConsent(readMetaConsent())
    close()
  }

  const status = consent === 'granted' ? 'Ad measurement allowed' : consent === 'denied' ? 'Ad measurement declined' : 'Not set — off until you allow it'

  return <div
    data-testid="ad-privacy-backdrop"
    onClick={close}
    style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.35)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', padding: 'max(16px, env(safe-area-inset-top, 0px)) 16px calc(16px + env(safe-area-inset-bottom, 0px))' }}
  >
    <section
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ad-privacy-title"
      aria-describedby="ad-privacy-text"
      onClick={event => event.stopPropagation()}
      style={{ width: '100%', maxWidth: 560, maxHeight: '100%', overflowY: 'auto', padding: 20, background: '#fff', color: '#183e32', border: '1px solid #ccc', borderRadius: 14, boxShadow: '0 4px 24px #0002' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <strong id="ad-privacy-title">Privacy Preferences</strong>
        <button type="button" aria-label="Close Privacy Preferences" onClick={close} style={{ background: 'none', border: 0, fontSize: 20, lineHeight: 1, cursor: 'pointer', color: '#5c5a54' }}>×</button>
      </div>
      <p id="ad-privacy-text" style={{ fontSize: 14, lineHeight: 1.5, margin: '8px 0 12px' }}>Allow ad measurement to help make iDogs advertising more relevant to people interested in dogs and puppy updates. If you agree, Meta Pixel shares visits to our home and signup pages and successful registrations with Meta (Facebook), including browser, IP and cookie information. We do not send your form entries or dog records. This is optional: you can use iDogs either way and change your choice any time. <a href="/privacy">Privacy policy</a></p>
      <p role="status" style={{ fontSize: 12, color: '#5c5a54', margin: '0 0 14px' }}>Current choice: {status}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <button type="button" data-choice="denied" className="btn btn-secondary" aria-pressed={consent === 'denied'} onClick={() => choose('denied')}>Decline</button>
        <button type="button" data-choice="granted" className="btn btn-primary" aria-pressed={consent === 'granted'} onClick={() => choose('granted')}>Allow ad measurement</button>
      </div>
    </section>
  </div>
}
