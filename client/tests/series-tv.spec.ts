import { expect, owner, test, toButton, tvMode } from './fixture'
import { fakeYoutube } from './youtube'

test('on a TV the remote opens the trailer, pauses it, and Back closes it while the focus never leaves our page', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 })
  const yt = await fakeYoutube(page)
  await tvMode(page); await owner(page)
  await page.goto('/#/i/' + encodeURIComponent('~fed:lantern'))
  await toButton(page, 'Trailer')
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog', { name: /^Trailer of/ })
  await expect(dlg).toBeVisible()
  await expect.poll(() => yt.asked.length).toBe(1)
  await page.waitForTimeout(400) // it rises for .2 s
  // the whole dialog is in the window, and the picture keeps its shape
  const fits = await dlg.evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth })
  await page.screenshot({ path: 'shots/series-tv-trailer.png' })
  expect(fits, JSON.stringify(await dlg.evaluate(e => e.getBoundingClientRect().toJSON()))).toBe(true)
  const s = await dlg.locator('.screen').boundingBox()
  expect(Math.abs(s!.width / s!.height - 16 / 9)).toBeLessThan(0.02)
  await page.screenshot({ path: 'shots/series-tv-trailer.png' })
  await expect(dlg.getByRole('button', { name: 'Pause' })).toBeFocused()
  await page.keyboard.press('Enter') // OK
  await expect(dlg.getByRole('button', { name: 'Play', exact: true })).toBeFocused()
  await page.keyboard.press('MediaPlayPause')
  await expect(dlg.getByRole('button', { name: 'Pause' })).toBeVisible()
  expect(await yt.cmds()).toEqual(['pauseVideo', 'playVideo'])
  await page.keyboard.press('ArrowRight')
  await expect(dlg.getByRole('button', { name: 'Close' })).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(dlg.getByRole('button', { name: /Pause|Play/ })).toBeFocused()
  await page.keyboard.press('Backspace') // Back
  await expect(dlg).toHaveCount(0)
  expect(page.url()).toContain('/i/')
  await expect(page.locator('.actions').getByRole('button', { name: 'Trailer' })).toBeFocused()
  expect(yt.outside).toEqual([])
})
