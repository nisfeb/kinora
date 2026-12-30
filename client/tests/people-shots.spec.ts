import { mkdirSync } from 'node:fs'
import { expect, owner, test, tvMode } from './fixture'
// @ts-ignore plain JS module
import { start } from '../mock/server.js'

// Pictures of the new screens, at three sizes, for a person to look at.
const dir = 'shots'
mkdirSync(dir, { recursive: true })
const enc = encodeURIComponent
const X = { 'X-Kinora': '1' }

test('people screens', async ({ page }, info) => {
  test.setTimeout(90000)
  const size = info.project.name
  if (size === 'tv') await tvMode(page)
  await owner(page)
  const shot = async (name: string) => { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/${size}-people-${name}.png` }) }
  const put = (id: string, name: string, items: string[]) => page.request.put('/api/lists/' + id, { headers: X, data: { name, items } })
  await put('night', 'Friday night', ['~fed:salt', '~fed:lantern', '~fed:moons', '~fed:vesper'])
  await put('kids', 'Short ones', ['~fed:harbor'])

  await page.goto('/#/playlists')
  await expect(page.getByRole('heading', { name: 'Playlists' })).toBeVisible()
  await shot('01-playlists')
  await page.goto('/#/playlist/night')
  await expect(page.locator('.pli')).toHaveCount(4)
  await shot('02-playlist')
  await page.getByRole('button', { name: 'Rename' }).click()
  await shot('03-rename')
  await page.keyboard.press('Escape')
  await page.goto('/#/i/' + enc('~fed:lantern'))
  await expect(page.locator('.info h1')).toBeVisible()
  await shot('04-film-collection')
  await page.getByRole('button', { name: 'Add to playlist' }).click()
  await expect(page.getByRole('dialog', { name: 'Add to playlist' })).toBeVisible()
  await shot('05-add-dialog')
  await page.keyboard.press('Escape')
  await page.goto('/#/later')
  await expect(page.getByRole('heading', { name: 'Watchlist' })).toBeVisible()
  await shot('06-watchlist')
  await page.goto('/#/history')
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible()
  await shot('07-history')
  await page.goto('/#/lib/' + enc('~fed:movies') + '?collection=Lighthouse+Cycle&year=2021')
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await shot('08-filtered')
  await page.goto('/#/all')
  await expect(page.getByRole('heading', { name: 'All titles' })).toBeVisible()
  await shot('09-all-titles')
  await page.goto('/#/p/' + enc('Noor Haddad'))
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await shot('10-person')
  await page.goto('/#/i/' + enc('~fed:salt'))
  await expect(page.locator('.info h1')).toBeVisible()
  await shot('11-film')
  await page.goto('/#/play/' + enc('~fed:vesper') + '?at=0')
  await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime ?? -1)).toBeGreaterThan(1)
  await page.mouse.move(300, 300); await page.mouse.move(320, 310)
  await page.getByRole('button', { name: 'Speed' }).click()
  await shot('12-player-speed')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Chapters' }).click()
  await shot('13-player-chapters')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift+?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
  await shot('14-player-help')
  await page.keyboard.press('Escape')
  await page.goto('/#/')
  await page.getByRole('button', { name: 'Profile' }).click()
  await shot('15-avatar-menu')
})

test('people screens: eight libraries', async ({ browser }, info) => {
  const size = info.project.name
  const s = await start({ libs: 8 })
  try {
    const ctx = await browser.newContext({ ...(info.project.use as any), baseURL: s.url })
    if (size === 'tv') await ctx.addInitScript(() => localStorage.setItem('kinora.layout', 'tv'))
    const p = await ctx.newPage()
    await p.request.post(s.url + '/api/login', { headers: X, data: { code: 'lidlut-tabwed-pillex-ridrup', name: 't' } })
    await p.request.post(s.url + '/api/profile', { headers: X, data: { id: 'owner' } })
    await p.goto('/#/lib/' + enc('~fed:extra8'))
    await expect(p.getByRole('heading', { name: 'Library 8' })).toBeVisible()
    await p.waitForTimeout(450)
    await p.screenshot({ path: `${dir}/${size}-people-16-eight-libraries.png` })
    await ctx.close()
  } finally { await s.close() }
})
