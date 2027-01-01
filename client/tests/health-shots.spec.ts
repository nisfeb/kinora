import { test, expect, owner } from './fixture'

const enc = encodeURIComponent
const SIZES = [[960, 540, true], [390, 844, false], [1366, 650, false], [1920, 1080, false]] as const

// Pictures of the new screens at four sizes, for looking at. The first is the TV layout. The pictures are at 1x, the layout is the same as at 2x.
for (const [w, h, tv] of SIZES) {
  test(`shots ${w}x${h}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'once is enough')
    await page.setViewportSize({ width: w, height: h })
    if (tv) await page.addInitScript(() => localStorage.setItem('kinora.layout', 'tv'))
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await owner(page, 'guest')
    await page.request.post('/api/report', { headers: { 'X-Kinora': '1' }, data: { ref: '~fed:marigold' } })
    await owner(page, 'owner')
    const shot = (n: string) => page.screenshot({ path: `/tmp/health-shots/${n}-${w}x${h}.png` })
    await page.goto('/#/i/' + enc('~fed:marigold'))
    await expect(page.locator('.info h1')).toBeVisible()
    await shot('item')
    await page.getByRole('button', { name: 'Wrong film?' }).click()
    const img = page.getByRole('dialog').locator('img').first()
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true)
    await shot('match')
    await page.keyboard.press('Escape')
    await page.goto('/#/owner/health')
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Library health' })).toBeVisible()
    await page.waitForTimeout(400)
    await shot('health-top')
    await page.getByRole('region', { name: /Several copies/ }).scrollIntoViewIfNeeded()
    await shot('health-copies')
    await page.getByRole('region', { name: /Missing episodes/ }).scrollIntoViewIfNeeded()
    await shot('health-missing')
  })
}
