import { expect, owner, test } from './fixture'
// @ts-ignore plain JS module
import { start } from '../mock/server.js'

const X = { 'X-Kinora': '1' }
const enc = encodeURIComponent
const item = (r: string) => '/#/i/' + enc(r)
const play = (r: string, q = '') => '/#/play/' + enc(r) + q
const lists = async (page: any) => (await page.request.get('/api/lists')).json()
const names = async (page: any, id: string) => (await lists(page)).playlists.find((p: any) => p.id === id)?.items.map((c: any) => c.ref)
const time = (page: any) => page.evaluate(() => (window as any).__player?.currentTime ?? -1)
const fromMenu = async (page: any, name: string) => {
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitem', { name }).click()
}
const put = (page: any, id: string, name: string, items: string[]) => page.request.put('/api/lists/' + id, { headers: X, data: { name, items } })

test.beforeEach(async ({ page }) => { await owner(page) })

test('playlists: create from a film, add, reorder, rename, remove and delete', async ({ page, csp }) => {
  await page.goto(item('~fed:salt'))
  await page.getByRole('button', { name: 'Add to playlist' }).click()
  // a tap shows its answer within 400 ms
  await expect(page.getByRole('dialog', { name: 'Add to playlist' })).toBeVisible({ timeout: 400 })
  await expect(page.getByLabel('New playlist')).toHaveValue('')
  await page.getByLabel('New playlist').fill('Friday')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: 'Added' })).toBeVisible()
  const pl = (await lists(page)).playlists
  expect(pl.map((p: any) => p.name)).toEqual(['Friday'])
  const id = pl[0].id
  expect(await names(page, id)).toEqual(['~fed:salt'])

  await page.goto(item('~fed:lantern'))
  await page.getByRole('button', { name: 'Add to playlist' }).click()
  await page.getByRole('button', { name: /^Friday/ }).click()
  await expect.poll(() => names(page, id)).toEqual(['~fed:salt', '~fed:lantern'])
  // adding it again changes nothing
  await page.getByRole('button', { name: 'Add to playlist' }).click()
  await page.getByRole('button', { name: /^Friday/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Already in' })).toBeVisible()
  expect(await names(page, id)).toEqual(['~fed:salt', '~fed:lantern'])

  await fromMenu(page, 'Playlists')
  await expect(page.getByRole('heading', { name: 'Playlists' })).toBeVisible()
  await page.getByRole('link', { name: /Friday/ }).click()
  await expect(page.getByRole('heading', { name: 'Friday' })).toBeVisible()
  await expect(page.locator('.pli')).toHaveCount(2)

  await page.getByRole('button', { name: 'Move Salt and Starlight down' }).click()
  await expect(page.locator('.pli .eptext b').first()).toHaveText('The Lantern Keepers', { timeout: 400 })
  await expect.poll(() => names(page, id)).toEqual(['~fed:lantern', '~fed:salt'])
  // it is now last, so focus moves to the row's other arrow instead of being lost
  await expect(page.getByRole('button', { name: 'Move Salt and Starlight up' })).toBeFocused()

  await page.getByRole('button', { name: 'Rename' }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('Saturday')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Saturday' })).toBeVisible()
  expect((await lists(page)).playlists[0].name).toBe('Saturday')

  await page.getByRole('button', { name: 'Remove The Lantern Keepers' }).click()
  await expect.poll(() => names(page, id)).toEqual(['~fed:salt'])
  await expect(page.locator('.pli')).toHaveCount(1)

  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page).toHaveURL(/#\/playlists$/)
  await expect.poll(async () => (await lists(page)).playlists).toEqual([])
  await expect(page.getByText('No playlists yet')).toBeVisible()
  expect(csp).toEqual([])
})

test('the server side of playlists refuses what the gateway refuses', async ({ page }) => {
  const ok = ['~fed:salt']
  expect((await put(page, 'good-id', 'x', ok)).status()).toBe(200)
  for (const [id, name, items, status] of [
    ['Bad_Id', 'x', ok, 400], ['a'.repeat(33), 'x', ok, 400], ['p1', '  ', ok, 400], ['p1', 'x'.repeat(101), ok, 400],
    ['p1', 'x', ['~fed:salt', '~fed:salt'], 400], ['p1', 'x', 'nope', 400], ['p1', 'x', ['~fed:nothing'], 404], ['p1', 'x', [5], 404],
  ] as const) expect((await put(page, id, name, items as any)).status(), `${id} ${name.length} ${JSON.stringify(items)}`).toBe(status)
  expect((await page.request.put('/api/lists/p1', { data: { name: 'x', items: ok } })).status()).toBe(403)
  expect((await page.request.post('/api/watched', { headers: X, data: { refs: [], done: true } })).status()).toBe(400)
  expect((await page.request.post('/api/later', { headers: X, data: { ref: '~fed:salt', on: 'yes' } })).status()).toBe(400)
  expect((await page.request.get('/api/items?sort=nope')).status()).toBe(400)
  expect((await page.request.get('/api/items?year=abc')).status()).toBe(400)
  expect((await page.request.get('/api/items?dir=up')).status()).toBe(400)
  expect((await page.request.get('/api/items?limit=0')).status()).toBe(400)
  // a child cannot put what it may not see into a list
  await page.request.post('/api/profile', { headers: X, data: { id: 'kid', pin: '1234' } })
  expect((await put(page, 'kid1', 'x', ['~fed:ferry'])).status()).toBe(404)
})

test('a season or a show goes into a playlist as its episodes, in order', async ({ page }) => {
  await page.goto(item('~fed:harbor'))
  await page.getByRole('button', { name: 'Add to playlist' }).click()
  await page.getByLabel('New playlist').fill('Harbor')
  await page.getByRole('button', { name: 'Create and add' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Added 7 titles' })).toBeVisible()
  const pl = (await lists(page)).playlists[0]
  expect(pl.items.map((c: any) => c.ref)).toEqual([1, 2, 3, 4].map(e => '~fed:harbors1e' + e).concat([1, 2, 3].map(e => '~fed:harbors2e' + e)))
  await page.goto(item('~fed:harbors2'))
  await page.getByRole('button', { name: 'Add to playlist' }).click()
  await page.getByRole('button', { name: new RegExp('^' + pl.name) }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Already in' })).toBeVisible()
  expect((await lists(page)).playlists[0].items).toHaveLength(7)
})

test('playing through a playlist: the next title follows, and the end stops', async ({ page }) => {
  await put(page, 'night', 'Night in', ['~fed:copper', '~fed:salt', '~fed:moons'])
  await page.goto('/#/playlists')
  await page.getByRole('link', { name: /Night in/ }).click()
  await page.getByRole('link', { name: 'Play', exact: true }).click()
  await expect(page).toHaveURL(/play\/~fed%3Acopper\?list=night/)
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await expect(page.getByText('Night in \u00b7 1 of 3')).toBeAttached()
  await page.evaluate(() => { (window as any).__player.currentTime = 39 })
  await expect(page.getByRole('dialog', { name: 'Up next' })).toContainText('Salt and Starlight', { timeout: 10000 })
  await page.getByRole('button', { name: 'Play now' }).click()
  await expect(page).toHaveURL(/play\/~fed%3Asalt\?(at=0&)?list=night/)
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  // the next button and the media key take the same step
  await page.keyboard.press('MediaTrackNext')
  await expect(page).toHaveURL(/play\/~fed%3Amoons\?(at=0&)?list=night/)
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await expect(page.getByRole('button', { name: 'Next in playlist' })).toHaveCount(0)
  await page.evaluate(() => { (window as any).__player.currentTime = 39 })
  await expect.poll(() => page.evaluate(() => (window as any).__player.ended)).toBe(true)
  await page.waitForTimeout(800)
  await expect(page.getByRole('dialog', { name: 'Up next' })).toHaveCount(0)
})

test('play from an item in the middle of a playlist', async ({ page }) => {
  await put(page, 'mix', 'Mix', ['~fed:copper', '~fed:salt', '~fed:moons'])
  await page.goto('/#/playlist/mix')
  await page.getByRole('link', { name: 'Play Paper Moons' }).click()
  await expect(page).toHaveURL(/play\/~fed%3Amoons\?list=mix/)
  await expect(page.getByRole('button', { name: 'Next in playlist' })).toHaveCount(0)
  await expect(page.getByText('Mix \u00b7 3 of 3')).toBeAttached()
})

test('watchlist and history of the profile, from the avatar menu', async ({ page }) => {
  await page.goto(item('~fed:salt'))
  await page.getByRole('button', { name: 'Watchlist', exact: true }).click()
  await expect(page.getByRole('button', { name: 'On watchlist' })).toBeVisible({ timeout: 400 })
  await fromMenu(page, 'Watchlist')
  await expect(page.getByRole('heading', { name: 'Watchlist' })).toBeVisible()
  await expect(page.locator('.grid .card b')).toHaveText(['Night Ferry to Anwen', 'Salt and Starlight'])
  await page.locator('.grid .card', { hasText: 'Salt and Starlight' }).click()
  await page.getByRole('button', { name: 'On watchlist' }).click()
  await page.goBack()
  await expect(page.locator('.grid .card b')).toHaveText(['Night Ferry to Anwen'])

  await fromMenu(page, 'History')
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible()
  await expect(page.locator('.pli .eptext b')).toHaveText(['The Lantern Keepers', 'Vesper', 'The Lamp'])
  await expect(page.locator('.pli').first()).toContainText('Stopped')
  await expect(page.locator('.pli').last()).toContainText('Watched')
  // a managed profile has its own view, without what it may not see
  await page.request.post('/api/profile', { headers: X, data: { id: 'guest' } })
  await page.reload()
  await expect(page.locator('.pli .eptext b').first()).toBeVisible()
})

test('library filters for year, collection and label live in the address and survive Back', async ({ page }) => {
  await page.goto('/#/lib/' + enc('~fed:movies'))
  await expect(page.locator('.grid .card')).toHaveCount(12)
  await page.getByRole('button', { name: 'Year' }).click()
  await page.getByRole('menuitemradio', { name: '2019' }).click()
  await expect(page).toHaveURL(/year=2019/)
  await expect(page.locator('.grid .card b')).toHaveText(['The Lantern Keepers'])
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.locator('.grid .card')).toHaveCount(12)

  await page.getByRole('button', { name: 'Collection' }).click()
  await page.getByRole('menuitemradio', { name: 'Lighthouse Cycle' }).click()
  await expect(page).toHaveURL(/collection=Lighthouse\+Cycle/)
  await expect(page.locator('.grid .card')).toHaveCount(3)
  await page.getByRole('button', { name: 'Year' }).click()
  await page.getByRole('menuitemradio', { name: '2021' }).click()
  await expect(page.locator('.grid .card b')).toHaveText(['Copper Sky'])
  await page.locator('.grid .card').click()
  await expect(page.locator('.info h1')).toHaveText('Copper Sky')
  await page.goBack()
  await expect(page).toHaveURL(/collection=Lighthouse\+Cycle&year=2021|year=2021&collection=Lighthouse\+Cycle/)
  await expect(page.locator('.grid .card b')).toHaveText(['Copper Sky'])
})

test('whole-library view with friends, labels, and collection links on a film', async ({ page }) => {
  await page.goto('/#/all')
  await expect(page.getByRole('heading', { name: 'All titles' })).toBeVisible()
  await expect(page.locator('.grid .card')).toHaveCount(18)
  await expect(page.locator('.grid .card .tag').first()).toHaveText('~pel')
  await page.goto('/#/all?label=staff-pick')
  await expect(page.locator('.grid .card b')).toHaveText(['Harbor Lights', 'The Lantern Keepers'])
  await page.getByRole('button', { name: /Label staff-pick, remove/ }).click()
  await expect(page.locator('.grid .card')).toHaveCount(18)

  await page.goto(item('~fed:lantern'))
  await page.getByRole('link', { name: 'Lighthouse Cycle' }).click()
  await expect(page).toHaveURL(/#\/all\?collection=Lighthouse%20Cycle/)
  await expect(page.locator('.grid .card b')).toHaveText(['The Lantern Keepers', 'Vesper', 'Copper Sky'])
})

test('a person page from the cast and from search, with an empty state', async ({ page }) => {
  await page.goto(item('~fed:lantern'))
  const first = await page.locator('.person b').first().textContent()
  await page.locator('.person').first().click()
  await expect(page.getByRole('heading', { name: first! })).toBeVisible()
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await page.goto('/#/search?q=' + enc(first!.split(' ')[0]))
  await page.getByRole('link', { name: first! }).click()
  await expect(page).toHaveURL(/#\/p\//)
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await page.goto('/#/p/Nobody%20Known')
  await expect(page.getByText('No titles with Nobody Known')).toBeVisible()
})

test('item pages: season and episode numbers, and watched state for a whole season or show', async ({ page }) => {
  await page.goto(item('~fed:harbors1e2'))
  await expect(page.locator('.info .meta')).toContainText('Season 1 \u00b7 Episode 2')
  await expect(page.locator('.info .meta')).toContainText('1080p')
  await page.goto(item('~fed:harbors1'))
  await page.getByRole('button', { name: 'Mark watched' }).click()
  await expect(page.getByRole('button', { name: 'Watched', exact: true })).toBeVisible({ timeout: 400 })
  await expect.poll(async () => (await (await page.request.get('/api/items/~fed:harbors1')).json()).unwatched).toBe(0)
  expect((await (await page.request.get('/api/items/~fed:harbors2')).json()).unwatched).toBe(3)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Watched', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Watched', exact: true }).click()
  await expect.poll(async () => (await (await page.request.get('/api/items/~fed:harbors1')).json()).unwatched).toBe(4)
  await page.goto(item('~fed:harbor'))
  await expect(page.getByRole('heading', { name: 'Seasons' })).toBeVisible()
  await page.getByRole('button', { name: 'Mark watched' }).click()
  await expect.poll(async () => (await (await page.request.get('/api/items/~fed:harbor')).json()).unwatched).toBe(0)
  await expect(page.getByRole('button', { name: 'Watched', exact: true })).toBeVisible()
})

test('player: speed survives a quality change, chapters, help overlay, media keys', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  const rate = () => page.evaluate(() => (window as any).__player.playbackRate)
  await page.mouse.move(200, 200); await page.mouse.move(220, 210)
  await page.getByRole('button', { name: 'Speed' }).click()
  await page.getByRole('menuitemradio', { name: '1.5\u00d7' }).click()
  expect(await rate()).toBe(1.5)
  await page.keyboard.press('>')
  expect(await rate()).toBe(2)
  await page.keyboard.press('<'); await page.keyboard.press('<'); await page.keyboard.press('<')
  expect(await rate()).toBe(1)
  await page.keyboard.press('>')
  expect(await rate()).toBe(1.25)
  // a new session loads the media again, and the speed has to stay
  await page.mouse.move(200, 200); await page.mouse.move(220, 210)
  await page.getByRole('button', { name: 'Quality', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '480p' }).click()
  await expect.poll(() => time(page), { timeout: 15000 }).toBeGreaterThan(1)
  expect(await rate()).toBe(1.25)

  await page.mouse.move(200, 200); await page.mouse.move(220, 210)
  await page.getByRole('button', { name: 'Chapters' }).click()
  await expect(page.getByRole('menuitemradio')).toHaveCount(3)
  await page.getByRole('menuitemradio', { name: /Storm/ }).click()
  await expect.poll(() => time(page), { timeout: 15000 }).toBeGreaterThan(26.5)

  await page.keyboard.press('Shift+?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0)
  await expect(page).toHaveURL(/#\/play\//)

  const paused = () => page.evaluate(() => (window as any).__player.paused)
  const before = await paused()
  await page.keyboard.press('MediaPlayPause')
  await expect.poll(paused).toBe(!before)
  await page.keyboard.press('MediaPlayPause')
  await expect.poll(paused).toBe(before)
})

test('player: picture in picture is offered where the browser has it', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  const has = await page.evaluate(() => document.pictureInPictureEnabled)
  await page.mouse.move(200, 200); await page.mouse.move(220, 210)
  await expect(page.getByRole('button', { name: 'Picture in picture' })).toHaveCount(has ? 1 : 0)
  if (has) { await page.keyboard.press('p'); await page.waitForTimeout(300); await expect(page.getByRole('alertdialog')).toHaveCount(0) }
})

test('the phone bar still reaches Home and Search with 8 libraries, and keeps the current tab in view', async ({ page, browser }) => {
  test.skip(test.info().project.name !== 'phone', 'the bottom bar exists on phones only')
  const s = await start({ libs: 8 })
  try {
    const ctx = await browser.newContext({ ...(page.context() as any)._options, baseURL: s.url })
    const p = await ctx.newPage()
    await p.request.post(s.url + '/api/login', { headers: X, data: { code: 'lidlut-tabwed-pillex-ridrup', name: 't' } })
    await p.request.post(s.url + '/api/profile', { headers: X, data: { id: 'owner' } })
    await p.goto(s.url + '/#/lib/' + enc('~fed:extra8'))
    await expect(p.locator('.top nav a')).toHaveCount(14) // with the Folders tab
    const inside = async (name: string) => {
      const b = (await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).boundingBox())!
      const w = p.viewportSize()!.width
      return b.x >= -1 && b.x + b.width <= w + 1
    }
    expect(await inside('Home')).toBe(true)
    expect(await inside('Search')).toBe(true)
    await expect.poll(() => inside('Library 8')).toBe(true)
    await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home', exact: true }).click()
    await expect(p.locator('.hero h1')).toBeVisible()
    await ctx.close()
  } finally { await s.close() }
})
