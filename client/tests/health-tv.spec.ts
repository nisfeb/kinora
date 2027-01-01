import { expect, owner, test, tvMode, toButton } from './fixture'

const enc = encodeURIComponent
const visible = (page: any) => page.evaluate(() => { const e = document.activeElement as HTMLElement, r = e.getBoundingClientRect(); return e !== document.body && r.width > 0 && r.bottom > 0 && r.top < innerHeight })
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
  // the TV starts on the first thing to do, and one arrow reaches the next
  await expect(rep.getByRole('button', { name: /Wrong match/ })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(rep.getByRole('button', { name: /It is right/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(rep).toContainText('Nothing here.')
  // the row is gone with the button that had the focus, and the arrows still find a button
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => visible(page)).toBe(true)
})

test('remote only: ten results at 960x540 keep the focus in view and the three controls reachable', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 })
  const results = Array.from({ length: 10 }, (_, i) => ({ id: 100 + i, title: 'Harbor Lights ' + (i + 1), year: 2000 + i, summary: 'Text.', poster: `/ppppppppp${i}.jpg` }))
  await page.route('**/api/admin/items/marigold/match', r => r.request().method() === 'GET' ? r.fulfill({ json: { on: true, current: null, results } }) : r.continue())
  await page.route('**/match/poster?*', r => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="185" height="278"><rect width="185" height="278" fill="#456"/></svg>' }))
  await owner(page, 'owner')
  await page.goto('/#/i/' + enc('~fed:marigold'))
  await expect(page.locator('.info h1')).toBeVisible()
  await toButton(page, 'Wrong film?')
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByRole('button', { name: /Harbor Lights 1 \(2000\)/ })).toBeFocused()
  const inView = () => page.evaluate(() => { const r = document.activeElement!.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight })
  const seen = new Set<string>()
  // down and right through every tile, then on to the controls below them
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press(i % 3 === 2 ? 'ArrowRight' : 'ArrowDown')
    await page.waitForTimeout(40)
    seen.add(await who(page))
    await expect.poll(inView, { message: 'out of view: ' + await who(page), timeout: 3000 }).toBe(true) // the page may still be scrolling to it
  }
  await page.screenshot({ path: '/tmp/health-shots/match-ten-960x540.png' })
  for (const want of ['Cancel', 'None of these', 'Search']) expect([...seen].some(x => x.includes(want)), 'not reached: ' + want).toBe(true)
  for (const n of [5, 9]) expect([...seen].some(x => x.includes(`Harbor Lights ${n} (`)), 'no tile of the row of ' + n).toBe(true) // the rows further down
})
