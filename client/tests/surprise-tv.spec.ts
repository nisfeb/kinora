import { expect, owner, test, tvMode } from './fixture'

const enc = encodeURIComponent
const SIZE = { width: 960, height: 540 }

test.beforeEach(async ({ page }) => { await page.setViewportSize(SIZE); await tvMode(page); await owner(page) })

test('on a TV the tools stay on the line of the title, and the panel is worked with the arrows and OK alone', async ({ page }) => {
  await page.goto('/#/lib/' + enc('~fed:movies'))
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await page.waitForTimeout(450)
  const line = await page.evaluate(() => { const h = document.querySelector('.libtop .head')!.getBoundingClientRect(), t = document.querySelector('.libtop .bar-tools')!.getBoundingClientRect(); return [h.top, h.bottom, t.top, t.bottom] })
  expect(line[2]).toBeLessThan(line[1]) // beside the title, not under it
  const btn = page.getByRole('button', { name: 'Surprise me' })
  await page.getByRole('button', { name: /^Sort/ }).focus()
  for (let i = 0; i < 12 && !(await btn.evaluate(e => e === document.activeElement)); i++) await page.keyboard.press('ArrowRight')
  await expect(btn).toBeFocused()
  await page.keyboard.press('Enter')
  const d = page.getByRole('dialog', { name: 'Surprise me' })
  await expect(d.locator('.sp-pick[aria-busy="false"]')).toBeVisible()
  await page.screenshot({ path: 'shots/surprise-tv-960.png' })
  const r = await d.boundingBox()
  expect(r!.y).toBeGreaterThanOrEqual(0); expect(r!.y + r!.height).toBeLessThanOrEqual(SIZE.height)
  await expect(d.getByRole('link', { name: /^(Play|Resume)$/ })).toBeFocused()
  const first = await d.locator('h3').textContent()
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
  await expect(d.getByRole('button', { name: 'Another one' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(d.locator('h3')).not.toHaveText(first!)
  await page.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  await expect(btn).toBeFocused()
  await btn.press('Enter')
  await expect(d.getByRole('link', { name: /^(Play|Resume)$/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/play\//)
})

test('the sleep timer is set with the remote, and its controls fit on one row', async ({ page }) => {
  await page.goto('/#/play/' + enc('~fed:harbors1e2') + '?at=0')
  await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime ?? -1)).toBeGreaterThan(1)
  await page.keyboard.press('ArrowUp')
  const b = page.getByRole('button', { name: 'Sleep timer' })
  await b.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menuitemradio', { name: '30 minutes' }).focus()
  await page.keyboard.press('Enter')
  await expect(b).toHaveText('30 min')
  await page.screenshot({ path: 'shots/sleep-tv-960.png' })
  const mid = await page.evaluate(() => [...document.querySelectorAll('.buttons > *')].map(e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2 }))
  expect(Math.max(...mid) - Math.min(...mid)).toBeLessThan(4) // all on one row
})

test('from Home the poster keeps its place in the panel, and the panel lies over the top bar', async ({ page }) => {
  await page.goto('/#/')
  await page.getByRole('button', { name: 'Surprise me' }).press('Enter')
  const d = page.getByRole('dialog', { name: 'Surprise me' }), img = d.locator('.sp-pick-art img')
  await expect(d.locator('.sp-pick[aria-busy="false"]')).toBeVisible()
  await expect(img).toBeVisible()
  expect((await img.boundingBox())!.width).toBeLessThan(150)
  expect(await page.evaluate(() => !!document.elementFromPoint(480, 15)?.closest('.scrim'))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(d).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Surprise me' })).toBeFocused()
})
