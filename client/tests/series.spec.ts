import { expect, owner, test } from './fixture'
import { fakeYoutube } from './youtube'

test('a film page lists its series in order, and "more like this" does not repeat it', async ({ page }) => {
  await owner(page)
  await page.goto('/#/i/' + encodeURIComponent('~fed:lantern'))
  const row = page.locator('section.row', { has: page.getByRole('heading', { name: 'More from Lighthouse Cycle' }) })
  await expect(row.locator('.card .cap b')).toHaveText(['Vesper', 'Copper Sky'])
  const like = page.locator('section.row', { has: page.getByRole('heading', { name: 'More like this' }) })
  await expect(like).toBeVisible()
  await expect(like.locator('.card', { hasText: 'Vesper' })).toHaveCount(0)
  await expect(like.locator('.card', { hasText: 'Copper Sky' })).toHaveCount(0)
  // the chip opens the whole series from its first film to its last
  await page.locator('.tags').getByRole('link', { name: 'Lighthouse Cycle' }).click()
  await expect(page.locator('.grid .card .cap b')).toHaveText(['The Lantern Keepers', 'Vesper', 'Copper Sky'])
  await expect(page.getByText('Sort: Year')).toBeVisible()
  // another order that the viewer chose stays theirs
  await page.goto('/#/all?collection=Lighthouse%20Cycle&sort=title&dir=asc')
  await expect(page.locator('.grid .card .cap b')).toHaveText(['Copper Sky', 'The Lantern Keepers', 'Vesper'])
})

test('the trailer is not asked for before the button, plays in a frame of our own page, and closes by every way', async ({ page, csp }) => {
  void csp
  const yt = await fakeYoutube(page)
  await owner(page)
  await page.goto('/#/i/' + encodeURIComponent('~fed:lantern'))
  const button = page.locator('.actions').getByRole('button', { name: 'Trailer', exact: true })
  await expect(button).toBeVisible()
  await page.waitForTimeout(300)
  expect(yt.asked).toEqual([])
  expect(await page.locator('iframe').count()).toBe(0)
  await button.click()
  const dlg = page.getByRole('dialog', { name: 'Trailer of The Lantern Keepers' })
  await expect(dlg).toBeVisible()
  await expect.poll(() => yt.asked.length).toBe(1)
  expect(yt.asked[0].url).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/aqz-KE-bpKQ\?.*enablejsapi=1/)
  expect(yt.asked[0].referer, 'YouTube refuses a frame with no referrer (error 153)').toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
  const frame = dlg.locator('iframe')
  expect(await frame.getAttribute('sandbox')).not.toMatch(/allow-top-navigation|allow-popups/)
  expect(await frame.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin')
  // the focus is in our page, and the buttons drive the player
  const pause = dlg.getByRole('button', { name: 'Pause' })
  await expect(pause).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dlg.getByRole('button', { name: 'Play', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(pause).toBeFocused()
  expect(await yt.cmds()).toEqual(['pauseVideo', 'playVideo'])
  // a click on the picture pauses as well, and the frame never takes the pointer or the focus
  await dlg.locator('.screen').click()
  await expect(dlg.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('IFRAME')
  // Escape, Back and the Close button close it, and the end of the trailer
  for (const how of ['Escape', 'Backspace', 'button', 'end']) {
    if (how !== 'Escape') { await page.locator('.actions').getByRole('button', { name: 'Trailer', exact: true }).click(); await expect(dlg).toBeVisible() }
    if (how === 'Escape') { await page.keyboard.press('Escape') }
    else if (how === 'button') await dlg.getByRole('button', { name: 'Close' }).click()
    else if (how === 'end') { const f = page.frames().find(f => f.url().startsWith('https://www.youtube-nocookie.com/'))!; await f.waitForFunction(() => (window as any).finish); await f.evaluate(() => (window as any).finish()) }
    else await page.keyboard.press(how)
    await expect(dlg).toHaveCount(0)
    expect(page.url()).toContain('/i/')
  }
  expect(yt.outside).toEqual([])
})

test('a profile with an age limit has no trailer button', async ({ page }) => {
  await owner(page)
  await page.request.post('/api/profile', { headers: { 'X-Kinora': '1' }, data: { id: 'kid', pin: '1234' } })
  await page.goto('/#/i/' + encodeURIComponent('~fed:salt'))
  await expect(page.getByRole('heading', { name: 'Salt and Starlight' })).toBeVisible()
  await expect(page.locator('.actions').getByRole('button', { name: 'Watchlist' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Trailer' })).toHaveCount(0)
  expect(await (await page.request.get('/api/items/~fed:salt')).json()).not.toHaveProperty('trailer')
  // the owner has it
  await owner(page)
  expect(await (await page.request.get('/api/items/~fed:salt')).json()).toHaveProperty('trailer', 'aqz-KE-bpKQ')
})
