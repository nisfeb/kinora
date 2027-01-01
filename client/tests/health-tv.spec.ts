import { expect, owner, test, tvMode, toButton } from './fixture'

const enc = encodeURIComponent
const who = (page: any) => page.evaluate(() => { const e = document.activeElement as HTMLElement; return (e?.getAttribute('aria-label') || e?.textContent || '').trim() })

test.beforeEach(async ({ page }) => { await tvMode(page) })

test('remote only: a family profile on the TV reports a wrong film', async ({ page }) => {
  await owner(page, 'guest')
  await page.goto('/#/i/' + enc('~fed:marigold'))
  await expect(page.locator('.info h1')).toBeVisible()
  await toButton(page, 'Wrong film?')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Thanks. The owner will look at it.')).toBeVisible()
  await expect(page.locator('.info h1')).toHaveText('Marigold Road')
  await expect(page.locator('.actions :focus')).toHaveCount(1) // the focus stays on a button
})

test('remote only: the owner picks a match, with the results first', async ({ page }) => {
  await owner(page, 'owner')
  await page.goto('/#/i/' + enc('~fed:marigold'))
  await expect(page.locator('.info h1')).toBeVisible()
  await toButton(page, 'Wrong film?')
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByRole('button', { name: /Harbor Lights \(2001\)/ })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  expect(await who(page)).toMatch(/Harbor Lights \(1950\)/)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(page.locator('.info h1')).toHaveText('Lantern Street', { timeout: 10000 })
})

test('remote only: the health page is reached and worked', async ({ page }) => {
  await owner(page, 'guest')
  await page.request.post('/api/report', { headers: { 'X-Kinora': '1' }, data: { ref: '~fed:marigold' } })
  await owner(page, 'owner')
  await page.goto('/#/owner/health')
  await expect(page.getByRole('heading', { name: 'Library health' })).toBeVisible()
  const rep = page.getByRole('region', { name: /Reported as wrong/ })
  await expect(rep).toContainText('Marigold Road')
  for (let i = 0; i < 20 && !/It is right/.test(await who(page)); i++) { await page.keyboard.press(i % 2 ? 'ArrowDown' : 'ArrowRight'); await page.waitForTimeout(60) }
  expect(await who(page)).toMatch(/It is right/)
  await page.keyboard.press('Enter')
  await expect(rep).toContainText('Nothing here.')
})
