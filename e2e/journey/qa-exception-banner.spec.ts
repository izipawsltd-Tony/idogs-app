import { expect, test, type Page } from '@playwright/test'

// QA exception run (PR #118, candidate db618917): supplementary checks only.
//  1) Native-hiding: emulate the real Capacitor runtime (src/main.tsx sets
//     data-idogsNativePlatform from window.Capacitor) and ASSERT the marker is present
//     before asserting the banner is absent. Public pages only.
//  2) Authenticated Dashboard: real SMS signup against the Auth+Firestore emulators,
//     assert /app/dashboard is genuinely reached, then exactly one banner.
const PROJECT = 'demo-idogs-journey'
const AUTH = 'http://127.0.0.1:9099'
const OWNER = { Authorization: 'Bearer owner' }
const APP = 'https://apps.apple.com/au/app/idogs/id6823094602'

async function smsCode(phone: string) {
  const r = await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/verificationCodes`, { headers: OWNER })
  return ((await r.json()).verificationCodes as Array<{ phoneNumber: string; code: string }>).filter(c => c.phoneNumber === phone).pop()!.code
}
async function dismissStateModal(page: Page) {
  const save = page.getByRole('button', { name: 'Save and continue' })
  if (await save.isVisible().catch(() => false)) {
    await page.locator('select.form-select').first().selectOption('SA')
    await save.click()
    await expect(save).toBeHidden()
  }
}

for (const path of ['/login', '/signup']) {
  test(`native runtime: marker present and banner hidden on ${path}`, async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { Capacitor: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios' }
    })
    await page.goto(path, { waitUntil: 'load' })
    await expect(page.locator('html')).toHaveAttribute('data-idogs-native-platform', 'ios')   // marker really set
    await page.waitForTimeout(1500)
    expect(await page.getByTestId('app-download-banner').count()).toBe(0)
  })
  test(`control (non-native): exactly one banner with App Store link on ${path}`, async ({ page }) => {
    await page.goto(path, { waitUntil: 'load' })
    expect(await page.locator('html').getAttribute('data-idogs-native-platform')).toBeNull()
    await expect(page.getByTestId('app-download-banner')).toHaveCount(1)
    await expect(page.locator('[data-testid=app-download-banner] a').first()).toHaveAttribute('href', APP)
  })
}

test('authenticated Dashboard shows exactly one banner', async ({ page }, info) => {
  test.setTimeout(120_000)
  const n = 700 + info.workerIndex * 10 + (info.project.name.includes('desktop') ? 1 : 0)
  const localPhone = `0400 000 ${n}`, phone = `+61400000${n}`
  await page.goto('/signup', { waitUntil: 'load' })
  await page.locator('.idogs-auth-tabs').getByRole('button', { name: 'Mobile number' }).click()
  await page.getByLabel('User name').fill('Banner QA')
  await page.getByLabel('Mobile number').fill(localPhone)
  await page.locator('.idogs-auth-consent input[type="checkbox"]').check()
  await page.getByRole('button', { name: 'Send sign-in code' }).click()
  await expect(page.getByLabel('Verification code')).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Verification code').fill(await smsCode(phone))
  await page.getByRole('button', { name: /Verify code and continue|Finish signing in/ }).click()
  await page.waitForURL(/\/app\//, { timeout: 30_000 })
  await dismissStateModal(page)
  await page.goto('/app/dashboard', { waitUntil: 'load' })
  await dismissStateModal(page)
  await expect(page).toHaveURL(/\/app\/dashboard$/)                                  // genuinely on the Dashboard, not redirected
  await expect(page.getByRole('button', { name: 'Sign out' }).first()).toBeVisible() // signed-in app shell
  await expect(page.getByTestId('app-download-banner')).toHaveCount(1)
  await expect(page.locator('[data-testid=app-download-banner] a').first()).toHaveAttribute('href', APP)
  await page.screenshot({ path: 'qa-out/dashboard-banner.png' })
})
