import { expect, owner, test, toButton, tvMode } from './fixture'

const enc = encodeURIComponent
const REF = '~fed:lantern'
const who = (page: any) => page.evaluate(() => { const e = document.activeElement as HTMLElement; return (e?.getAttribute('aria-label') || e?.textContent || '').trim() })
const visible = (page: any) => page.evaluate(() => { const e = document.activeElement as HTMLElement; const r = e?.getBoundingClientRect(); return !!r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && e !== document.body })
// With the arrows alone, to the control with this name.
async function reach(page: any, name: RegExp, keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) {
  for (let i = 0; i < 40; i++) {
    if (name.test(await who(page))) return
    await page.keyboard.press(keys[i % keys.length])
    await page.waitForTimeout(60)
  }
  throw new Error('never reached ' + name + ', stuck on ' + (await who(page)))
}

test.beforeEach(async ({ page }) => {
  await tvMode(page); await owner(page, 'owner')
  await page.request.post('/mock/config', { data: { subsKey: true } })
  await page.request.put('/api/admin/settings', { headers: { 'X-Kinora': '1' }, data: { subs: true } })
})

test('a remote alone: open the panel from the title page, download, remove, close, and the focus comes back', async ({ page, csp }) => {
  await page.goto('/#/i/' + enc(REF))
  await expect(page.locator('.info h1')).toBeVisible()
  await toButton(page, 'Find subtitles online')
  await page.keyboard.press('Enter')
  const panel = page.getByRole('dialog', { name: /^Subtitles for/ })
  await expect(panel).toBeVisible()
  await expect(page.getByLabel('Language')).toBeFocused() // the focus is on the first control once the answer is in
  await reach(page, /^Download Harbor.Lights.2001.720p/, ['ArrowDown'])
  expect(await visible(page)).toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('list', { name: 'Subtitles kept' }).getByRole('listitem')).toHaveCount(1)
  await expect.poll(() => who(page)).toMatch(/^Remove EN subtitle 12/) // the focus follows the button that took its place
  await page.keyboard.press('Enter')
  await expect(page.getByRole('list', { name: 'Subtitles kept' })).toHaveCount(0)
  await expect.poll(() => who(page)).toBe('Download Harbor.Lights.2001.720p.WEB-DL, for the hard of hearing')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  expect(await who(page)).toBe('Find subtitles online')
  await page.screenshot({ path: '/tmp/subs-shots/tv-item.png' })
})

test('a remote alone: the player menu opens the panel, and Back closes it and not the player', async ({ page, csp }) => {
  await page.goto('/#/play/' + enc('~fed:vesper') + '?at=0')
  await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime)).toBeGreaterThan(0.5)
  await page.keyboard.press('ArrowDown') // wakes the controls
  await expect.poll(() => who(page)).toBe('Pause') // the player moves the focus there after a moment, so wait for it
  const trig = page.getByRole('button', { name: /^Subtitles/ })
  await trig.focus()
  await page.keyboard.press('Enter')
  const find = page.getByRole('menuitemradio', { name: /Find online/ })
  await expect(find).toBeVisible()
  await reach(page, /Find online/, ['ArrowDown'])
  await page.keyboard.press('Enter')
  const panel = page.getByRole('dialog', { name: /^Subtitles for/ })
  await expect(panel).toBeVisible()
  await expect.poll(() => visible(page)).toBe(true)
  await page.keyboard.press('ArrowLeft') // seek keys do nothing to the film while the panel is open
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page).toHaveURL(/#\/play\//)
})

test('a remote alone: a search sent with Enter keeps the focus in the form, and the arrows go on to the results', async ({ page, csp }) => {
  await page.goto('/#/i/' + enc(REF))
  await expect(page.locator('.info h1')).toBeVisible()
  await toButton(page, 'Find subtitles online')
  await page.keyboard.press('Enter')
  const lang = page.getByLabel('Language')
  await expect(lang).toBeFocused()
  await lang.fill('fr')
  await page.keyboard.press('Enter') // the search is sent from the field
  await expect(page.getByRole('list', { name: 'Subtitles found' })).toBeVisible()
  await expect(lang).toBeFocused()
  await reach(page, /^Download Harbor.Lights.2001.1080p/, ['ArrowDown'])
  expect(await visible(page)).toBe(true)
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => visible(page)).toBe(true) // back in the form, not on the page behind
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))).toBe(true)
})
