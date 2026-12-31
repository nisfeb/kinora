import { expect, owner, test } from './fixture'

const play = (r: string, at = '') => '/#/play/' + encodeURIComponent(r) + at
const time = (page: any) => page.evaluate(() => (window as any).__player?.currentTime ?? -1)

test.beforeEach(async ({ page }) => { await owner(page) })

test('who paused stays paused, after a lost session and after another quality', async ({ page, request, mock }) => {
  const paused = () => page.evaluate(() => (window as any).__player.paused)
  const ready = () => page.evaluate(() => (window as any).__player.readyState)
  const reopen = async (act: () => Promise<unknown>) => {
    const answer = page.waitForResponse(r => r.url().endsWith('/api/play') && r.request().method() === 'POST')
    await act()
    await answer
    await page.waitForTimeout(1000)
    await expect.poll(ready).toBeGreaterThan(1)
    expect(await paused()).toBe(true)
    expect(Math.abs(await time(page) - 20)).toBeLessThan(1)
  }
  await page.goto(play('~fed:vesper', '?at=20000'))
  await expect.poll(() => time(page)).toBeGreaterThan(20)
  // the pause itself is what hears that the session is gone
  await request.post(mock.url + '/mock/drop-sessions', { headers: { 'X-Kinora': '1' } })
  await reopen(() => page.keyboard.press('k'))
  await reopen(async () => {
    await page.mouse.move(200, 200); await page.mouse.move(220, 210)
    await page.getByRole('button', { name: 'Quality', exact: true }).click()
    await page.getByRole('menuitemradio').nth(1).click()
  })
  await page.keyboard.press('k')
  await expect.poll(() => time(page)).toBeGreaterThan(21)
})

test('a pause while the picture still loads is kept when the session is gone', async ({ page, request, mock }) => {
  // the player never hears that the picture is there, so for it the film still loads
  await page.addInitScript(() => { for (const e of ['playing', 'seeked']) addEventListener(e, x => x.stopImmediatePropagation(), true) })
  await page.goto(play('~fed:vesper', '?at=20000'))
  await expect.poll(() => time(page)).toBeGreaterThan(20)
  await request.post(mock.url + '/mock/drop-sessions', { headers: { 'X-Kinora': '1' } })
  const answer = page.waitForResponse(r => r.url().endsWith('/api/play') && r.request().method() === 'POST')
  await page.keyboard.press('k')
  await answer
  await page.waitForTimeout(1000)
  await expect.poll(() => page.evaluate(() => (window as any).__player.readyState)).toBeGreaterThan(1)
  expect(await page.evaluate(() => (window as any).__player.paused)).toBe(true)
})

test('a film that ended does not start again when its session is gone', async ({ page, request, mock }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  let opened = 0
  page.on('request', r => { if (r.url().endsWith('/api/play') && r.method() === 'POST') opened++ })
  await page.evaluate(() => { const v = (window as any).__player; v.currentTime = v.duration - 0.3 })
  await expect.poll(() => page.evaluate(() => (window as any).__player.ended), { timeout: 15000 }).toBe(true)
  await page.waitForTimeout(1000)
  await request.post(mock.url + '/mock/drop-sessions', { headers: { 'X-Kinora': '1' } })
  const told = page.waitForResponse(r => r.url().endsWith('/progress') && r.status() === 404)
  // stands for the report of every 30 s
  await page.evaluate(() => { (window as any).__player.dispatchEvent(new Event('seeked')) })
  await told
  await page.waitForTimeout(1500)
  expect(opened).toBe(0)
  expect(await page.evaluate(() => (window as any).__player.ended)).toBe(true)
})

test('the end of the old stream does not stop the new one', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  // a friend with one free stream ends the old one before the new one opens
  await page.route('**/api/play', async r => { await new Promise(ok => setTimeout(ok, 2000)); await r.continue() })
  await page.route('**/progress', r => r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"streams","message":"Another stream on this device took its place."}' }))
  await page.mouse.move(200, 200); await page.mouse.move(220, 210)
  await page.getByRole('button', { name: 'Quality', exact: true }).click()
  const asked = page.waitForRequest(r => r.url().endsWith('/api/play') && r.method() === 'POST')
  await page.getByRole('menuitemradio').nth(1).click()
  await asked
  await page.evaluate(() => { (window as any).__player.currentTime = 5 }) // reports 0.8 s later
  await page.waitForTimeout(1500)
  await page.unroute('**/progress')
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})
