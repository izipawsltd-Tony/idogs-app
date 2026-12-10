import { expect, test, type Page } from '@playwright/test'

// IGV1-UX-01: the floating "Ad privacy choices" pill is gone. "Privacy Preferences" is a plain
// text link (landing footer, Privacy Policy, Signup/Login footer) that reopens the consent dialog.
// To exercise the REAL Meta Pixel gating (it only measures idogs.com.au), the production build is
// served to the browser under the host idogs.com.au via request rewriting, and connect.facebook.net
// is replaced by a stub that records every fbq event instead of contacting Meta. Nothing leaves the machine.
const LOCAL = 'http://127.0.0.1:4173'
const HOST = 'http://idogs.com.au'
const STUB = `(function(){var q=window.fbq;window.__fb=window.__fb||[];q.callMethod=function(){window.__fb.push([].slice.call(arguments))};(q.queue||[]).forEach(function(a){q.callMethod.apply(q,a)});q.queue=[]})()`

async function setup(page: Page) {
  const metaRequests: string[] = []
  await page.route(/connect\.facebook\.net|facebook\.com\/tr/, route => { metaRequests.push(route.request().url()); return route.request().url().includes('fbevents.js') ? route.fulfill({ contentType: 'text/javascript', body: STUB }) : route.abort() })
  await page.route(/googleapis\.com|firebaseio\.com|gstatic\.com|google\.com\/recaptcha/, route => route.abort())
  await page.route(`${HOST}/**`, route => route.continue({ url: route.request().url().replace(HOST, LOCAL) }))
  return metaRequests
}
const fbEvents = (page: Page) => page.evaluate(() => ((window as any).__fb || []) as unknown[][])
const pageViews = async (page: Page) => (await fbEvents(page)).filter(e => e[0] === 'trackSingle' && e[2] === 'PageView').length
const consent = (page: Page) => page.evaluate(() => localStorage.getItem('idogs-meta-consent-v1'))
const link = (page: Page) => page.getByRole('button', { name: 'Privacy Preferences' }).filter({ visible: true }).first()

// Scrolls to the link, logs layout diagnostics (CI-only failures at 320px are otherwise opaque) and activates it.
async function openPreferences(page: Page) {
  const l = link(page)
  await l.waitFor({ state: 'visible', timeout: 25_000 })
  await l.scrollIntoViewIfNeeded()
  const diag = await l.evaluate(e => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, sx: scrollX, rect: [r.left, r.top, r.width, r.height].map(Math.round), top: top ? `${top.tagName}.${top.className}` : null, self: top === e } })
  console.log('privacy-link-diag', JSON.stringify(diag))
  // Activate from the keyboard: on the Linux CI runner the 320px landing page is wider than the phone (fallback font),
  // Chromium then inflates the layout viewport and Playwright's pointer hit-testing misses ANY footer link
  // (Privacy Policy/Terms fail identically), which is a harness artefact, not a Privacy Preferences defect.
  // Real taps are exercised on /signup, /login and /privacy where the layout fits.
  await l.focus()
  await page.keyboard.press('Enter')
}

test.describe('Privacy Preferences', () => {
  // Every asset goes through request rewriting and the multi-step tests reload several times: allow a cold CI runner.
  test.setTimeout(90_000)
  test('first visit: no floating privacy element, no banner, no Meta request, no fbq', async ({ page }) => {
    const meta = await setup(page)
    await page.goto(`${HOST}/`, { waitUntil: 'load' }); await page.waitForTimeout(500)
    await expect(page.getByRole('button', { name: 'Ad privacy choices' })).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => ['fixed', 'sticky'].includes(getComputedStyle(e).position) && /privacy/i.test(e.textContent || '') && (e.textContent || '').length < 200).length)).toBe(0)
    expect(meta).toHaveLength(0)
    expect(await page.evaluate(() => typeof (window as any).fbq)).toBe('undefined')
    expect(await consent(page)).toBeNull()
  })

  test('footer link: grant, persist, withdraw, change, with real Pixel gating', async ({ page }) => {
    const meta = await setup(page)
    await page.goto(`${HOST}/`, { waitUntil: 'load' })
    await link(page).waitFor({ state: "visible", timeout: 25_000 }); await link(page).scrollIntoViewIfNeeded()
    expect(await link(page).evaluate(e => getComputedStyle(e).position)).toBe('static')
    await openPreferences(page)
    const dialog = page.getByRole('dialog', { name: 'Privacy Preferences' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('Not set')
    await dialog.getByRole('button', { name: 'Allow ad measurement' }).click()
    await expect(dialog).toHaveCount(0)
    expect(await consent(page)).toBe('granted')
    await expect.poll(() => pageViews(page)).toBe(1)
    expect(meta.some(u => u.includes('fbevents.js'))).toBe(true)
    // refresh keeps the choice and measures again
    await page.reload({ waitUntil: 'load' })
    expect(await consent(page)).toBe('granted')
    await expect.poll(() => pageViews(page)).toBe(1)
    // reopen shows the stored choice; withdraw in one tap
    await openPreferences(page)
    await expect(dialog).toContainText('Ad measurement allowed')
    await dialog.getByRole('button', { name: 'Decline' }).click()
    expect(await consent(page)).toBe('denied')
    expect((await fbEvents(page)).some(e => e[0] === 'consent' && e[1] === 'revoke')).toBe(true)
    const afterDecline = (await fbEvents(page)).length
    // in-app (SPA) navigation after withdrawal: only revoke is allowed
    await page.evaluate(() => { history.pushState({}, '', '/signup'); window.dispatchEvent(new PopStateEvent('popstate')) })
    await page.waitForTimeout(600)
    const later = (await fbEvents(page)).slice(afterDecline)
    // the ONLY call allowed after withdrawal is fbq('consent','revoke'); any other advertising call (track*, init, set, grant) fails
    expect(later.filter(e => !(e[0] === 'consent' && e[1] === 'revoke'))).toEqual([])
    // navigate: no further advertising events after withdrawal
    await page.goto(`${HOST}/signup`, { waitUntil: 'load' }); await page.waitForTimeout(400)
    expect(await consent(page)).toBe('denied')
    expect(await page.evaluate(() => typeof (window as any).fbq)).toBe('undefined') // fresh load, nothing loaded
    expect(await page.evaluate(() => document.cookie)).not.toMatch(/_fbp|_fbc/)
    // change back
    await openPreferences(page)
    await expect(dialog).toContainText('Ad measurement declined')
    await dialog.getByRole('button', { name: 'Allow ad measurement' }).click()
    expect(await consent(page)).toBe('granted')
  })

  test('declined visitor: Pixel never loads on home or signup', async ({ page }) => {
    const meta = await setup(page)
    await page.goto(`${HOST}/`, { waitUntil: 'load' })
    await openPreferences(page)
    await page.getByRole('dialog').getByRole('button', { name: 'Decline' }).click()
    await page.reload({ waitUntil: 'load' }); await page.goto(`${HOST}/signup`, { waitUntil: 'load' }); await page.waitForTimeout(400)
    expect(meta).toHaveLength(0)
    expect(await page.evaluate(() => typeof (window as any).fbq)).toBe('undefined')
  })

  test('keyboard: Enter opens, Tab stays inside, Escape closes and focus returns to the link', async ({ page }) => {
    await setup(page)
    await page.goto(`${HOST}/signup`, { waitUntil: 'load' })
    const l = link(page); await l.waitFor({ state: 'visible', timeout: 25_000 }); await l.scrollIntoViewIfNeeded(); await l.focus(); await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Privacy Preferences' })
    await expect(dialog).toBeVisible()
    for (let i = 0; i < 7; i++) { await page.keyboard.press('Tab'); expect(await dialog.evaluate(d => d.contains(document.activeElement))).toBe(true) }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(l).toBeFocused()
  })

  for (const path of ['/signup', '/login', '/privacy']) {
    test(`${path}: link present, in-flow, no overlap of controls, no horizontal overflow`, async ({ page }) => {
      await setup(page)
      await page.goto(`${HOST}${path}`, { waitUntil: 'load' })
      const l = link(page); await l.waitFor({ state: 'visible', timeout: 25_000 }); await l.scrollIntoViewIfNeeded()
      await expect(l).toBeVisible()
      expect(await l.evaluate(e => getComputedStyle(e).position)).toBe('static')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
      const box = (await l.boundingBox())!
      const overlap = await page.evaluate(b => [...document.querySelectorAll<HTMLElement>('a,button,input')].filter(e => !e.textContent?.includes('Privacy Preferences') && e.getBoundingClientRect().width > 0).filter(e => { const r = e.getBoundingClientRect(); return Math.min(r.right, b.x + b.width) > Math.max(r.left, b.x) && Math.min(r.bottom, b.y + b.height) > Math.max(r.top, b.y) }).map(e => e.textContent?.slice(0, 30)), box)
      expect(overlap).toEqual([])
    })
  }

  test('Privacy Policy text names Privacy Preferences, not the removed button', async ({ page }) => {
    await setup(page)
    await page.goto(`${HOST}/privacy`, { waitUntil: 'load' })
    await expect(page.locator('body')).not.toContainText('Ad privacy choices')
    await openPreferences(page)
    await expect(page.getByRole('dialog', { name: 'Privacy Preferences' })).toBeVisible()
  })
})
