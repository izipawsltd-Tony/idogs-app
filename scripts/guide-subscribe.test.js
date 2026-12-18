import { describe, expect, it, vi } from 'vitest'
import { confirm, subscribe, subscriberId, unsubscribe, GUIDE_CONSENT_TEXT } from '../api/_lib/guide-subscribe.js'

function memoryStore() {
  const docs = new Map()
  return { docs, get: async id => docs.get(id) || null, set: async (id, d) => { docs.set(id, d) } }
}
const baseUrl = 'https://idogs.test'
const tokenFrom = (html, key) => new RegExp(`${key}=([a-f0-9]+)`).exec(html.replace(/&amp;/g, '&'))?.[1]

describe('guide subscribe (Spam Act consent + double opt-in)', () => {
  it('refuses without the consent box ticked', async () => {
    await expect(subscribe({ email: 'a@b.com' }, { store: memoryStore(), mailer: vi.fn(), baseUrl })).rejects.toMatchObject({ status: 400 })
    await expect(subscribe({ email: 'a@b.com', consent: 'yes' }, { store: memoryStore(), mailer: vi.fn(), baseUrl })).rejects.toMatchObject({ status: 400 })
  })

  it('refuses an invalid email', async () => {
    await expect(subscribe({ email: 'nope', consent: true }, { store: memoryStore(), mailer: vi.fn(), baseUrl })).rejects.toMatchObject({ status: 400 })
  })

  it('stores a pending subscriber with consent evidence and sends nothing while emails are off', async () => {
    const store = memoryStore(); const mailer = vi.fn()
    const r = await subscribe({ email: ' Buyer@Example.com ', consent: true, interests: ['training', 'bogus'], state: 'SA' }, { store, mailer, baseUrl })
    expect(r).toEqual({ ok: true, status: 'pending', emailSent: false })
    expect(mailer).not.toHaveBeenCalled()
    const doc = store.docs.get(subscriberId('buyer@example.com'))
    expect(doc).toMatchObject({ email: 'buyer@example.com', status: 'pending', interests: ['training'], state: 'SA' })
    expect(doc.consent).toMatchObject({ choice: 'opt_in', checkboxDefault: false, consentText: GUIDE_CONSENT_TEXT, confirmedAt: null })
  })

  it('confirms with the emailed link, sends the welcome email, and unsubscribes', async () => {
    const store = memoryStore(); const mailer = vi.fn()
    const deps = { store, mailer, baseUrl, emailEnabled: true }
    await subscribe({ email: 'x@y.com', consent: true }, deps)
    const sent = mailer.mock.calls[0][0]
    expect(sent.to).toBe('x@y.com')
    expect(sent.html).toContain('Unsubscribe')
    expect(sent.html).toContain('ABN 42 693 563 745')
    const id = subscriberId('x@y.com')
    expect(await confirm({ id, token: 'wrong' }, deps)).toBe('invalid')
    expect(await confirm({ id, token: tokenFrom(sent.html, 'action=confirm&id=[a-f0-9]+&token') }, deps)).toBe('confirmed')
    expect(store.docs.get(id).status).toBe('confirmed')
    expect(mailer).toHaveBeenCalledTimes(2)
    const welcome = mailer.mock.calls[1][0]
    expect(welcome.html).toContain('/breeder-check')
    const unsubToken = store.docs.get(id).unsubscribeToken
    expect(await unsubscribe({ id, token: 'bad' }, deps)).toBe('invalid')
    expect(await unsubscribe({ id, token: unsubToken }, deps)).toBe('unsubscribed')
    expect(store.docs.get(id).consent).toMatchObject({ choice: 'opt_out' })
    expect(store.docs.get(id).consent.revokedAt).toBeTruthy()
  })

  it('does not resend to an already confirmed address', async () => {
    const store = memoryStore(); const mailer = vi.fn()
    const id = subscriberId('c@d.com')
    store.docs.set(id, { email: 'c@d.com', status: 'confirmed' })
    expect(await subscribe({ email: 'c@d.com', consent: true }, { store, mailer, baseUrl, emailEnabled: true })).toMatchObject({ status: 'confirmed', emailSent: false })
    expect(mailer).not.toHaveBeenCalled()
  })
})
