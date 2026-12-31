import { expect, owner, test } from './fixture'

const enc = encodeURIComponent
const H = { 'X-Kinora': '1' }
// Pictures of the panel on the title page and in the player, at three sizes. They are looked at by a person.
for (const [w, h] of [[390, 844], [1366, 650], [1920, 1080]]) {
  test(`subtitle panel shots ${w}x${h}`, async ({ page }) => {
    await owner(page, 'owner')
    await page.setViewportSize({ width: w, height: h })
    await page.request.post('/mock/config', { data: { subsKey: true } })
    await page.request.put('/api/admin/settings', { headers: H, data: { subs: true } })
    const panel = page.getByRole('dialog', { name: /^Subtitles for/ })
    await page.goto('/#/i/' + enc('~fed:lantern'))
    await page.getByRole('button', { name: 'Find subtitles online' }).click()
    await expect(page.getByRole('list', { name: 'Subtitles found' })).toBeVisible()
    await page.getByRole('list', { name: 'Subtitles found' }).getByRole('button').nth(1).click()
    await expect(page.getByRole('list', { name: 'Subtitles kept' })).toBeVisible()
    await page.screenshot({ path: `/tmp/subs-shots/s-found-${w}.png` })
    await page.getByRole('button', { name: 'Close' }).click()
    await page.request.post('/mock/config', { data: { subsScenario: 'daily' } })
    await page.getByRole('button', { name: 'Find subtitles online' }).click()
    await expect(page.getByText(/used up/)).toBeVisible()
    await page.screenshot({ path: `/tmp/subs-shots/s-daily-${w}.png` })
    await page.getByRole('button', { name: 'Close' }).click()
    await page.request.post('/mock/config', { data: { subsKey: false } })
    await page.getByRole('button', { name: 'Find subtitles online' }).click()
    await expect(page.getByText(/No OpenSubtitles key/)).toBeVisible()
    await page.screenshot({ path: `/tmp/subs-shots/s-nokey-${w}.png` })
    await page.getByRole('button', { name: 'Close' }).click()
    await expect(panel).toHaveCount(0)
    await page.request.post('/mock/config', { data: { subsKey: true, subsScenario: 'ok' } })
    await page.goto('/#/play/' + enc('~fed:vesper') + '?at=0')
    await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime)).toBeGreaterThan(0.5)
    await page.mouse.move(100, 100)
    await page.getByRole('button', { name: /^Subtitles/ }).click()
    await page.screenshot({ path: `/tmp/subs-shots/s-menu-${w}.png` })
    await page.getByRole('menuitemradio', { name: /Find online/ }).click()
    await expect(page.getByRole('list', { name: 'Subtitles found' })).toBeVisible()
    await page.screenshot({ path: `/tmp/subs-shots/s-player-${w}.png` })
    await page.goto('/#/owner/settings')
    await expect(page.getByRole('switch', { name: /Find subtitles online/ })).toBeVisible()
    await page.screenshot({ path: `/tmp/subs-shots/s-settings-${w}.png` })
  })
}
