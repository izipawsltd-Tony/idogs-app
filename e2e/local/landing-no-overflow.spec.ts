import { expect, test } from '@playwright/test'

// The landing page must never be wider than the screen. When it is, iPhone Safari widens the layout viewport,
// so the fixed Start Free bar spans the screen while the header and sections fill only ~80% of it (white strip
// on the right). Cause was CSS grid `1fr` tracks (min-content blow-out) and nowrap buttons at narrow layout
// widths (small phones, Display Zoom, Page Zoom). A non-mobile context is used so the layout viewport is NOT inflated
// and the real overflow is measurable. Fallback fonts are used (Google Fonts blocked), the worst case on Linux CI.
for (const width of [280, 300, 320, 343, 375, 390, 430]) {
  test(`landing page fits a ${width}px-wide layout`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } })
    const page = await ctx.newPage()
    await page.route(/googleapis\.com|gstatic\.com|firebaseio\.com|facebook/, route => route.abort())
    await page.goto('/', { waitUntil: 'load' })
    await expect(page.locator('footer')).toBeAttached()
    const r = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth
      const wide = [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > vw + 1).map(e => `${e.tagName}.${String(e.className).slice(0, 30)}`)
      return { over: document.documentElement.scrollWidth - vw, wide: [...new Set(wide)].slice(0, 5) }
    })
    expect(r, `elements wider than the screen: ${r.wide.join(', ')}`).toEqual({ over: 0, wide: [] })
    await ctx.close()
  })
}
