import { createElement } from 'react'
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ consent: null as null | 'granted' | 'denied', set: vi.fn(), track: vi.fn(), suspend: vi.fn(), web: true }))
vi.mock('../lib/metaPixel', () => ({
  readMetaConsent: () => s.consent,
  setMetaConsent: (v: 'granted' | 'denied') => { s.set(v); s.consent = v },
  trackMarketingPage: s.track,
  suspendMetaTracking: s.suspend,
}))
import MarketingMeasurement from './MarketingMeasurement'
import { OPEN_PRIVACY_PREFERENCES_EVENT, openPrivacyPreferences } from '../lib/privacyPreferences'

let tree: ReactTestRenderer
const listeners: Record<string, ((e: any) => void)[]> = {}
const text = (n: ReactTestInstance | string): string => typeof n === 'string' ? n : n.children.map(c => text(c as any)).join('')
const button = (label: string) => tree.root.findAll(n => n.type === 'button' && text(n).includes(label))[0]
const dialogs = () => tree.root.findAll(n => n.props.role === 'dialog')
const fire = (name: string, e: any = {}) => (listeners[name] || []).slice().forEach(fn => fn(e))
const openDialog = async () => { await act(async () => { fire(OPEN_PRIVACY_PREFERENCES_EVENT) }) }
beforeEach(() => {
  s.consent = null; s.web = true; s.set.mockReset(); s.track.mockReset(); s.suspend.mockReset()
  for (const k of Object.keys(listeners)) delete listeners[k]
  vi.stubGlobal('window', {
    innerHeight: 800, setTimeout: (fn: () => void) => { fn(); return 1 }, clearTimeout: () => {},
    addEventListener: (t: string, fn: any) => { (listeners[t] ||= []).push(fn) },
    removeEventListener: (t: string, fn: any) => { listeners[t] = (listeners[t] || []).filter(f => f !== fn) },
    dispatchEvent: (e: { type: string }) => { fire(e.type, e); return true },
  })
  vi.stubGlobal('Event', class { type: string; constructor(t: string) { this.type = t } })
  vi.stubGlobal('HTMLElement', class {})
  vi.stubGlobal('document', { activeElement: null })
})
afterEach(() => { if (tree) act(() => tree.unmount()); vi.unstubAllGlobals() })
async function render() { await act(async () => { tree = create(createElement(MemoryRouter, { initialEntries: ['/'] }, createElement(MarketingMeasurement)), { createNodeMock: () => ({ focus() {}, querySelector: () => ({ focus() {} }), querySelectorAll: () => [] }) }) }) }

describe('Privacy Preferences dialog (no floating button)', () => {
  it('first visit renders NOTHING: no pill, no banner, no dialog, no spacer', async () => {
    await render()
    expect(tree.toJSON()).toBeNull()
    expect(s.set).not.toHaveBeenCalled()
    expect(s.consent).toBeNull()
  })
  it('opens only from the Privacy Preferences event, as an accessible dialog with Decline and Allow', async () => {
    await render()
    await act(async () => { openPrivacyPreferences() })
    const dialog = tree.root.findByProps({ role: 'dialog' })
    expect(dialog.props['aria-modal']).toBe('true')
    expect(dialog.props['aria-labelledby']).toBe('ad-privacy-title')
    expect(text(dialog)).toContain('Privacy Preferences')
    expect(text(dialog)).not.toContain('Ad privacy choices')
    expect(text(dialog)).toContain('Not set — off until you allow it')
    expect(button('Decline')).toBeTruthy(); expect(button('Allow ad measurement')).toBeTruthy()
  })
  it('Allow stores granted and closes the dialog', async () => {
    await render(); await openDialog()
    await act(async () => { button('Allow ad measurement').props.onClick() })
    expect(s.set).toHaveBeenCalledWith('granted')
    expect(dialogs()).toHaveLength(0)
  })
  it('Decline stores denied; withdrawal after Allow is one tap; choice can be changed back', async () => {
    s.consent = 'granted'
    await render(); await openDialog()
    expect(text(tree.root.findByProps({ role: 'dialog' }))).toContain('Ad measurement allowed')
    await act(async () => { button('Decline').props.onClick() })
    expect(s.set).toHaveBeenLastCalledWith('denied')
    await openDialog()
    expect(text(tree.root.findByProps({ role: 'dialog' }))).toContain('Ad measurement declined')
    await act(async () => { button('Allow ad measurement').props.onClick() })
    expect(s.set).toHaveBeenLastCalledWith('granted')
  })
  it('Escape and the backdrop close without changing consent', async () => {
    await render(); await openDialog()
    await act(async () => { fire('keydown', { key: 'Escape' }) })
    expect(dialogs()).toHaveLength(0)
    await openDialog()
    await act(async () => { tree.root.findByProps({ 'data-testid': 'ad-privacy-backdrop' }).props.onClick() })
    expect(dialogs()).toHaveLength(0)
    expect(s.set).not.toHaveBeenCalled()
  })
  it('does not open in the native app', async () => {
    ;(window as any).Capacitor = { isNativePlatform: () => true }
    await render(); await openDialog()
    expect(tree.toJSON()).toBeNull()
  })
  it('keeps running first-party effects and does not start Meta tracking without consent', async () => {
    await render()
    expect(s.suspend).toHaveBeenCalled()
  })
})
