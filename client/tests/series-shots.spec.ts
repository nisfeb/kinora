import { expect, owner, test, tvMode } from './fixture'
import { fakeYoutube } from './youtube'

// Pictures of the series row, the trailer button and the trailer dialog, for a look at every size.
const SIZES: [string, number, number, boolean][] = [['tv', 960, 540, true], ['phone', 390, 844, false], ['laptop', 1366, 650, false], ['wide', 1920, 1080, false]]
for (const [name, width, height, tv] of SIZES)
  test(`the series row, the trailer button and the trailer at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await fakeYoutube(page)
    if (tv) await tvMode(page)
    await owner(page)
    await page.goto('/#/i/' + encodeURIComponent('~fed:lantern'))
    await expect(page.locator('.actions').getByRole('button', { name: 'Trailer' })).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: `shots/series-${name}-film.png` })
    await page.getByRole('heading', { name: 'More from Lighthouse Cycle' }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `shots/series-${name}-row.png` })
    await page.locator('.actions').getByRole('button', { name: 'Trailer' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: `shots/series-${name}-trailer.png` })
    const r = await page.getByRole('dialog').evaluate(e => e.getBoundingClientRect().toJSON())
    expect(r.top).toBeGreaterThanOrEqual(0); expect(r.bottom).toBeLessThanOrEqual(height); expect(r.left).toBeGreaterThanOrEqual(0); expect(r.right).toBeLessThanOrEqual(width)
    await page.keyboard.press('Escape')
    await page.goto('/#/all?collection=Lighthouse%20Cycle')
    await expect(page.locator('.grid .card').first()).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: `shots/series-${name}-list.png` })
  })
