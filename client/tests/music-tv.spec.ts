import { expect, musicTest as test, owner, tvMode } from './fixture'

const enc = encodeURIComponent
const who = (page: any) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement
  return (e?.getAttribute('aria-label') || e?.textContent || '').trim()
})
const inBar = (page: any) => page.evaluate(() => !!document.activeElement?.closest('.mbar'))
const now = (page: any) => page.locator('.mbar .mt b')
const heard = (page: any) => expect.poll(() => page.evaluate(() => { const a = document.querySelector('audio'); return !!a && !a.paused && a.currentTime > 0.2 })).toBe(true)
const press = async (page: any, k: string) => { await page.keyboard.press(k); await page.waitForTimeout(80) }

test.beforeEach(async ({ page }) => { await tvMode(page); await owner(page) })

test('arrow keys alone: play an album, step past the end of the page, reach the bar, skip', async ({ page, csp }) => {
  await page.goto('/#/i/' + enc('~fed:saltchoir_tides_2019'))
  await expect(page.locator('.trk')).toHaveCount(4)
  await expect.poll(() => who(page)).toBe('Play')
  await press(page, 'Enter')
  await expect(now(page)).toHaveText('Low Water')
  await heard(page)
  // down through the four tracks, and then into the bar, which is the only thing left below
  for (let i = 0; i < 12 && !(await inBar(page)); i++) await press(page, 'ArrowDown')
  expect(await inBar(page)).toBe(true)
  for (let i = 0; i < 8 && (await who(page)) !== 'Next track'; i++) await press(page, 'ArrowLeft')
  expect(await who(page)).toBe('Next track')
  await press(page, 'Enter')
  await expect(now(page)).toHaveText('Kelp Hymn')
  await heard(page)
  expect((await (await page.request.get('/mock/peak')).json()).peak).toBe(1)
})

test('a row in the middle of the page does not send the arrow into the bar', async ({ page, csp }) => {
  await page.goto('/#/i/' + enc('~fed:saltchoir_tides_2019'))
  await expect(page.locator('.trk')).toHaveCount(4)
  await page.getByRole('button', { name: 'Play Low Water' }).click()
  await expect(now(page)).toHaveText('Low Water')
  await page.getByRole('button', { name: 'Play Kelp Hymn' }).focus()
  await press(page, 'ArrowDown')
  expect(await inBar(page)).toBe(false)
  expect(await who(page)).toContain('Lantern Song')
})

test('up from the bar goes back to the page', async ({ page, csp }) => {
  await page.goto('/#/i/' + enc('~fed:saltchoir_tides_2019'))
  await page.getByRole('button', { name: 'Play Low Water' }).click()
  await expect(now(page)).toHaveText('Low Water')
  await page.locator('.mbar').getByRole('button', { name: 'Queue', exact: true }).focus()
  await press(page, 'ArrowUp')
  expect(await inBar(page)).toBe(false)
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('main'))).toBe(true)
})

test('the queue opens and closes with the keys, and the close button of the bar is on screen', async ({ page, csp }) => {
  await page.goto('/#/i/' + enc('~fed:saltchoir_tides_2019'))
  await page.getByRole('button', { name: 'Play Low Water' }).click()
  await expect(now(page)).toHaveText('Low Water')
  await page.locator('.mbar').getByRole('button', { name: 'Queue', exact: true }).focus()
  await press(page, 'Enter')
  await expect(page.getByRole('dialog', { name: 'Queue' })).toBeVisible()
  await press(page, 'Escape')
  await expect(page.getByRole('dialog', { name: 'Queue' })).toHaveCount(0)
  const b = await page.getByRole('button', { name: 'Close player' }).boundingBox()
  expect(b && b.x + b.width <= 1920).toBe(true)
})

test('the play keys of a remote work, by name and by the number an LG sends', async ({ page, csp }) => {
  await page.goto('/#/i/' + enc('~fed:saltchoir_tides_2019'))
  await page.getByRole('button', { name: 'Play Low Water' }).click()
  await heard(page)
  const key = (k: string, keyCode = 0) => page.evaluate(([k, keyCode]: any) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, keyCode, bubbles: true } as any)), [k, keyCode])
  const paused = () => page.evaluate(() => document.querySelector('audio')!.paused)
  await key('MediaPlayPause')
  await expect.poll(paused).toBe(true)
  await key('MediaPause')
  expect(await paused()).toBe(true)
  await key('Unidentified', 415)
  await heard(page)
  await key('MediaTrackNext')
  await expect(now(page)).toHaveText('Kelp Hymn')
  await key('MediaStop')
  await expect(page.locator('.mbar')).toHaveCount(0)
})
