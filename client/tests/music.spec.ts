import { expect, musicTest as test, owner } from './fixture'

const enc = encodeURIComponent
const H = { 'X-Kinora': '1' }
const TIDES = '~fed:saltchoir_tides_2019'
const tr = (album: string, n: number) => `${album}_0${n}`
const open = (page: any, ref: string) => page.goto('/#/i/' + enc(ref))
const sessions = async (page: any): Promise<string[]> => (await page.request.get('/mock/sessions')).json()
const peak = async (page: any): Promise<number> => (await (await page.request.get('/mock/peak')).json()).peak
const now = (page: any) => page.locator('.mbar .mt b')
const sound = (page: any) => page.evaluate(() => { const a = document.querySelector('audio'); return !!a && !a.paused && a.currentTime > 0.2 })
const heard = (page: any) => expect.poll(() => sound(page)).toBe(true)
const near = (page: any) => page.evaluate(() => { document.querySelector('audio')!.currentTime = 7.4 })
const play = async (page: any, ref = TIDES) => { await open(page, ref); await page.getByRole('button', { name: 'Play', exact: true }).click(); await heard(page) }
const bar = (page: any, name: string) => page.locator('.mbar').getByRole('button', { name, exact: true })
// On a phone shuffle and repeat live in the queue dialog, so the helpers go there.
const phone = (page: any) => page.viewportSize().width <= 700
const dlg = (page: any) => page.getByRole('dialog', { name: 'Queue' })
const mode = (page: any, name: string) => (phone(page) ? dlg(page) : page.locator('.mbar')).getByRole('button', { name, exact: true })
const withModes = async (page: any, f: () => Promise<void>) => {
  if (!phone(page)) return f()
  await bar(page, 'Queue').click()
  await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeFocused()
  await f()
  await page.keyboard.press('Escape')
  await expect(dlg(page)).toHaveCount(0)
}
const toast = (page: any, t: string | RegExp) => expect(page.getByRole('status').filter({ hasText: t }).first()).toBeVisible()

test.beforeEach(async ({ page }) => { await owner(page) })

test('a music library lists artists, albums and tracks', async ({ page, csp }) => {
  await page.goto('/#/lib/' + enc('~fed:music'))
  await expect(page.locator('.card')).toHaveCount(3)
  await expect(page.locator('.head .muted')).toHaveText('3 artists')
  await page.getByRole('button', { name: 'Albums' }).click()
  await expect(page.locator('.card')).toHaveCount(4)
  await expect(page.locator('.head .muted')).toHaveText('4 albums')
  await page.getByRole('button', { name: 'Tracks' }).click()
  await expect(page.locator('.trk')).toHaveCount(13)
  await expect(page.getByRole('button', { name: 'Unwatched' })).toHaveCount(0)
  const libs = await (await page.request.get('/api/libraries')).json()
  expect(libs.find((l: any) => l.ref === '~fed:music').count).toBe(3)
})

test('an album plays from a track, and the page shows its tracks in order', async ({ page, csp }) => {
  await open(page, TIDES)
  await expect(page.locator('.trk')).toHaveCount(4)
  await expect(page.locator('.trk-t b').nth(2)).toHaveText('Lantern Song')
  await page.getByRole('button', { name: 'Play Lantern Song' }).click()
  await expect(page.getByRole('region', { name: 'Music player' })).toBeVisible()
  await expect(now(page)).toHaveText('Lantern Song')
  await heard(page)
  await expect(page.locator('.mbar .mt small')).toContainText('The Salt Choir')
  expect(await page.locator('audio').count()).toBe(1)
})

test('a track that has to be converted plays through hls', async ({ page, csp }) => {
  await open(page, TIDES)
  await page.getByRole('button', { name: 'Play Last Ferry' }).click()
  await heard(page)
  expect(await page.evaluate(() => document.querySelector('audio')!.currentSrc)).toMatch(/^blob:/)
})

test('a converted track whose sound is damaged is skipped', async ({ page }) => {
  // hls.js opens a media source that closed again by itself each time, and only tells about it
  await page.route('**/assets/hls.light-*.js', r => r.fulfill({ contentType: 'text/javascript', body: `export default class H {
    static isSupported() { return true }
    static Events = { ERROR: 'e' }
    static ErrorTypes = { NETWORK_ERROR: 'n', MEDIA_ERROR: 'm' }
    constructor() { this.h = {}; window.__hls = this }
    on(e, f) { this.h[e] = f } loadSource() {} attachMedia() {} startLoad() {} destroy() {} recoverMediaError() {}
  }` }))
  await open(page, TIDES)
  await page.getByRole('button', { name: 'Play Last Ferry' }).click()
  await page.waitForFunction(() => (window as any).__hls)
  for (let i = 0; i < 3; i++) await page.evaluate(() => (window as any).__hls.h.e(null, { type: 'm', fatal: false, details: 'mediaSourceRequiresReset' }))
  await toast(page, /Could not play .Last Ferry/)
})

test('the queue moves on by itself, and stops at its end', async ({ page, csp }) => {
  await play(page, '~fed:vale_lanterns_2021')
  await expect(now(page)).toHaveText('Moon Song')
  await near(page)
  await expect(now(page)).toHaveText('Two Rivers')
  await heard(page)
  expect(await sessions(page)).toHaveLength(1)
  await page.goto('/#/i/' + enc('~fed:vale_lanterns_2021_03'))
  await bar(page, 'Next track').click()
  await expect(now(page)).toHaveText('Small Boat')
  await heard(page)
  await near(page)
  // the end: it waits at the first track, paused, with nothing open
  await expect(now(page)).toHaveText('Moon Song')
  await expect(bar(page, 'Play')).toBeVisible()
  await expect.poll(() => sessions(page)).toHaveLength(0)
  expect(await sound(page)).toBe(false)
  const plays = await (await page.request.get('/mock/plays')).json()
  expect(plays['~fed:vale_lanterns_2021_03']).toBe(1)
})

test('repeat one plays the same track again, repeat all starts over', async ({ page, csp }) => {
  await play(page, '~fed:vale_lanterns_2021')
  await withModes(page, async () => {
    await mode(page, 'Repeat off').click()
    await mode(page, 'Repeat all').click()
    await expect(mode(page, 'Repeat one')).toHaveAttribute('aria-pressed', 'true')
  })
  await near(page)
  await expect.poll(async () => (await (await page.request.get('/mock/plays')).json())['~fed:vale_lanterns_2021_01']).toBe(1)
  await expect(now(page)).toHaveText('Moon Song')
  await expect.poll(() => page.evaluate(() => document.querySelector('audio')!.currentTime)).toBeLessThan(4)
  await heard(page)
  await withModes(page, async () => {
    await mode(page, 'Repeat one').click()
    await expect(mode(page, 'Repeat off')).toHaveAttribute('aria-pressed', 'false')
    await mode(page, 'Repeat off').click()
  })
  await bar(page, 'Next track').click()
  await expect(now(page)).toHaveText('Two Rivers')
  await bar(page, 'Next track').click()
  await expect(now(page)).toHaveText('Small Boat')
  await heard(page)
  await near(page)
  await expect(now(page)).toHaveText('Moon Song')
  await heard(page)
})

test('shuffle keeps the current track first and gives the order back', async ({ page, csp }) => {
  await play(page)
  await bar(page, 'Next track').click()
  await expect(now(page)).toHaveText('Kelp Hymn')
  await withModes(page, () => mode(page, 'Shuffle off').click())
  await bar(page, 'Queue').click()
  await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeFocused()
  const items = page.getByRole('dialog', { name: 'Queue' }).locator('li')
  await expect(items).toHaveCount(4)
  await expect(items.first()).toHaveAttribute('aria-current', 'true')
  await expect(items.first()).toContainText('Kelp Hymn')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Queue' })).toHaveCount(0)
  await withModes(page, () => mode(page, 'Shuffle on').click())
  await bar(page, 'Queue').click()
  await expect(items.nth(1)).toHaveAttribute('aria-current', 'true')
  await expect(items.nth(1)).toContainText('Kelp Hymn')
})

test('quick presses of next leave one session and one track', async ({ page, csp }) => {
  await play(page)
  for (let i = 0; i < 3; i++) await bar(page, 'Next track').click({ delay: 0 })
  await expect(now(page)).toHaveText('Last Ferry')
  await heard(page)
  expect(await page.locator('audio').count()).toBe(1)
  await expect.poll(() => sessions(page)).toHaveLength(1)
  expect(await peak(page)).toBe(1)
  // and back with quick presses of previous
  await page.evaluate(() => { document.querySelector('audio')!.currentTime = 0 })
  for (let i = 0; i < 3; i++) await bar(page, 'Previous track').click({ delay: 0 })
  await expect(now(page)).toHaveText('Low Water')
  await heard(page)
  await expect.poll(() => sessions(page)).toHaveLength(1)
  expect(await peak(page)).toBe(1)
})

test('a stream that was taken over ends the music with a message and opens nothing', async ({ page, csp }) => {
  await play(page)
  await page.request.post('/mock/stop')
  await bar(page, 'Pause').click() // a pause is a sign of life, and it hears the news
  await toast(page, /owner stopped this stream/)
  await expect(bar(page, 'Play')).toBeVisible()
  await page.waitForTimeout(1500)
  expect(await sessions(page)).toEqual([])
})

test('a session that vanished is opened again at its place', async ({ page, csp }) => {
  await play(page)
  await page.evaluate(() => { document.querySelector('audio')!.currentTime = 3 })
  const [old] = await sessions(page)
  await page.request.post('/mock/drop-sessions')
  await bar(page, 'Pause').click()
  await expect.poll(async () => (await sessions(page))[0]).not.toBe(old)
  await expect(bar(page, 'Play')).toBeVisible()
  await bar(page, 'Play').click()
  await heard(page)
  expect(await page.evaluate(() => document.querySelector('audio')!.currentTime)).toBeGreaterThan(2.5)
  expect(await sessions(page)).toHaveLength(1)
})

test('a track that cannot play is skipped with a message', async ({ page, csp }) => {
  await page.request.post('/mock/config', { data: { badTracks: [tr('saltchoir_tides_2019', 2)] } })
  await play(page)
  await near(page)
  await expect(now(page)).toHaveText('Lantern Song')
  await toast(page, /Could not play .Kelp Hymn/)
  await heard(page)
})

test('when no track can play it stops and does not loop', async ({ page, csp }) => {
  await page.request.post('/mock/config', { data: { badTracks: [1, 2, 3, 4].map(n => tr('saltchoir_tides_2019', n)) } })
  let asked = 0
  page.on('request', r => { if (r.url().endsWith('/api/play') && r.method() === 'POST') asked++ })
  await open(page, TIDES)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await toast(page, /Could not play/)
  await expect.poll(() => asked).toBe(4)
  await page.waitForTimeout(1500)
  expect(asked).toBe(4)
  expect(await sessions(page)).toHaveLength(0)
  await expect(bar(page, 'Play')).toBeVisible()
})

test('a browser that refuses to start the sound gets a message and a Play button', async ({ page, csp }) => {
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    let first = true
    HTMLMediaElement.prototype.play = function () { if (first) { first = false; return Promise.reject(new DOMException('blocked', 'NotAllowedError')) } return play.call(this) }
  })
  await open(page, TIDES)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await toast(page, 'Press play to start the music.')
  await expect(bar(page, 'Play')).toBeVisible()
  expect(await sound(page)).toBe(false)
  await bar(page, 'Play').click()
  await heard(page)
})

test('a film stops the music', async ({ page, csp }) => {
  await play(page)
  await page.goto('/#/play/' + enc('~fed:lantern') + '?at=0')
  await expect(page.locator('.playshell video')).toBeVisible()
  await expect(page.locator('.mbar')).toHaveCount(0)
  await expect.poll(async () => (await sessions(page)).length).toBe(1)
  expect(await sound(page)).toBe(false)
  expect(await peak(page)).toBe(1)
})

test('signing out stops the music before the session goes', async ({ page, csp }) => {
  await play(page)
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()

  await page.getByRole('dialog', { name: 'Sign out this device?' }).getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Profile' })).toHaveCount(0)
  expect(await sessions(page)).toHaveLength(0)
  expect(await sound(page)).toBe(false)
})

test('changing the profile stops the music', async ({ page, csp }) => {
  await play(page)
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitem', { name: 'Switch profile' }).click()
  await expect(page.locator('.bar, .mbar')).toHaveCount(0)
  expect(await sessions(page)).toHaveLength(0)
  expect(await sound(page)).toBe(false)
})

test('media keys and the lock screen', async ({ page, csp }) => {
  await page.addInitScript(() => {
    const ms = navigator.mediaSession, set = ms.setActionHandler.bind(ms), seen: Record<string, any> = {}
    ;(window as any).__keys = seen
    ms.setActionHandler = (a: MediaSessionAction, h: any) => { if (h) seen[a] = h; else delete seen[a]; set(a, h) }
  })
  await play(page)
  const names = () => page.evaluate(() => Object.keys((window as any).__keys).sort())
  expect(await names()).toEqual(['nexttrack', 'pause', 'play', 'previoustrack', 'seekto', 'stop'])
  expect(await page.evaluate(() => [navigator.mediaSession.metadata?.title, navigator.mediaSession.metadata?.artist, navigator.mediaSession.metadata?.album])).toEqual(['Low Water', 'The Salt Choir', 'Tides'])
  await page.evaluate(() => (window as any).__keys.nexttrack())
  await expect(now(page)).toHaveText('Kelp Hymn')
  await page.evaluate(() => (window as any).__keys.pause())
  await expect(bar(page, 'Play')).toBeVisible()
  await page.evaluate(() => (window as any).__keys.play())
  await heard(page)
  await page.evaluate(() => (window as any).__keys.stop())
  await expect(page.locator('.mbar')).toHaveCount(0)
  expect(await names()).toEqual([])
})

test('Pause while the next track is still being opened holds, and Play after it plays', async ({ page, csp }) => {
  await play(page)
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  await page.route('**/api/play', async r => { await gate; await r.continue() })
  await bar(page, 'Next track').click()
  await expect(now(page)).toHaveText('Kelp Hymn')
  await bar(page, 'Pause').click()
  await expect(bar(page, 'Play')).toBeVisible()
  release()
  await expect.poll(() => page.evaluate(() => document.querySelector('audio')!.readyState)).toBeGreaterThan(1)
  await page.waitForTimeout(500)
  expect(await sound(page)).toBe(false)
  await expect(bar(page, 'Play')).toBeVisible()
  await bar(page, 'Play').click()
  await heard(page)
})

test('a track downloads as the file, and from another ship as an m4a', async ({ page, csp }) => {
  await open(page, tr(TIDES, 1))
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download' }).click()])
  expect(file.suggestedFilename()).toBe('Low Water.mp3')
  await open(page, '~pel:ines_harbor_2023_01')
  const [fr] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download' }).click()])
  expect(fr.suggestedFilename()).toBe('Frost Pier.m4a')
})

test('Play next and Add to queue', async ({ page, csp }) => {
  await play(page)
  await open(page, '~fed:various_mixtape_2020')
  await page.getByRole('button', { name: 'Play next', exact: true }).click()
  await toast(page, '3 tracks play next.')
  await open(page, '~fed:vale_lanterns_2021_03')
  await page.getByRole('button', { name: 'Add to queue' }).click()
  await toast(page, /Small Boat.*added to the queue/)
  await bar(page, 'Queue').click()
  const names = await page.getByRole('dialog', { name: 'Queue' }).locator('li b').allTextContents()
  expect(names).toEqual(['Low Water', 'Dock Light', 'Rope and Rain', 'Gull Radio', 'Kelp Hymn', 'Lantern Song', 'Last Ferry', 'Small Boat'])
  await page.getByRole('button', { name: 'Remove Dock Light' }).click()
  await page.getByRole('dialog', { name: 'Queue' }).locator('.mq-go', { hasText: 'Lantern Song' }).click()
  await page.keyboard.press('Escape')
  await expect(now(page)).toHaveText('Lantern Song')
})

test('a playlist can mix films and music', async ({ page, csp }) => {
  const items = [tr(TIDES, 1), '~fed:lantern', tr(TIDES, 2)]
  await page.request.put('/api/lists/mix', { headers: H, data: { name: 'Mixed', items } })
  await page.request.put('/api/lists/films-first', { headers: H, data: { name: 'Film first', items: ['~fed:lantern', ...items.filter(i => i !== '~fed:lantern')] } })
  await page.goto('/#/playlist/films-first')
  await expect(page.getByRole('link', { name: 'Play', exact: true })).toHaveAttribute('href', /#\/play\/~fed%3Alantern\?list=films-first/)
  await page.goto('/#/playlist/mix')
  await expect(page.locator('.pli')).toHaveCount(3)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(now(page)).toHaveText('Low Water')
  await heard(page)
  await bar(page, 'Next track').click()
  await expect(now(page)).toHaveText('Kelp Hymn')
  await page.getByRole('link', { name: 'Play The Lantern Keepers' }).click()
  await expect(page.locator('.playshell video')).toBeVisible()
  await expect(page.locator('.mbar')).toHaveCount(0)
  expect(await sound(page)).toBe(false)
  // a track can be put in a playlist
  await open(page, tr(TIDES, 3))
  await page.getByRole('button', { name: 'Add to playlist' }).click()
  await page.getByRole('dialog', { name: 'Add to playlist' }).getByRole('button', { name: /^Mixed/ }).click()
  await toast(page, /Added .*Lantern Song/)
  const lists = await (await page.request.get('/api/lists')).json()
  expect(lists.playlists.find((p: any) => p.id === 'mix').items.map((c: any) => c.ref)).toEqual([...items, tr(TIDES, 3)])
})

test('search finds artists, albums and tracks, and a track artist is not a person', async ({ page, csp }) => {
  await page.goto('/#/search?q=salt')
  await expect(page.locator('.grid .card b').filter({ hasText: 'The Salt Choir' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Tracks' })).toHaveCount(0)
  const cards = await page.locator('.grid .card b').allTextContents()
  expect(cards.indexOf('The Salt Choir')).toBeGreaterThan(-1)
  expect(cards.indexOf('The Salt Choir')).toBeLessThan(cards.indexOf('Salt Light'))
  await page.getByRole('searchbox', { name: 'Search' }).fill('low')
  await expect(page.getByRole('heading', { name: 'Tracks' })).toBeVisible()
  await expect(page.locator('.trk')).toHaveCount(1)
  await page.locator('.trk-go').click()
  await expect(now(page)).toHaveText('Low Water')
  const found = await (await page.request.get('/api/search?q=idris')).json()
  expect(found.people.map((p: any) => p.name)).toEqual(['Idris Vale'])
  expect(found.people[0].items.every((c: any) => c.kind !== 'track')).toBe(true)
  await page.getByRole('searchbox', { name: 'Search' }).fill('idris')
  await expect(page.getByRole('heading', { name: 'Idris Vale' })).toBeVisible()
  await expect(page.getByText('Two Rivers')).toHaveCount(0)
})

test('home has a row for new music, and the hero is never music', async ({ page, csp }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Recently added music' })).toBeVisible()
  const row = page.locator('section.row', { has: page.getByRole('heading', { name: 'Recently added music' }) })
  await expect(row.locator('.card')).toHaveCount(4)
  await expect(page.locator('.hero a[href*="saltchoir"]')).toHaveCount(0)
  const from = page.locator('section.row', { has: page.getByRole('heading', { name: 'From ~pel' }) })
  await expect(from.getByText('Cold Harbor')).toBeVisible()
  await expect(from.getByText('Ines Park')).toHaveCount(0)
})

test('a profile with an age limit gets no unrated music', async ({ page, csp }) => {
  await page.request.post('/api/profile', { headers: H, data: { id: 'kid', pin: '1234' } })
  const libs = await (await page.request.get('/api/libraries')).json()
  expect(libs.find((l: any) => l.ref === '~fed:music').count).toBe(1)
  await page.goto('/#/lib/' + enc('~fed:music'))
  await expect(page.locator('.card')).toHaveCount(1)
  await expect(page.locator('.card b')).toHaveText('Marguerite Vale')
  expect((await page.request.get('/api/items/' + enc('~fed:saltchoir'))).status()).toBe(404)
})

test('a friend allows one stream, so the next track opens only after the last is closed', async ({ page, csp }) => {
  await play(page, '~pel:ines_harbor_2023')
  await expect(now(page)).toHaveText('Frost Pier')
  await bar(page, 'Next track').click()
  await expect(now(page)).toHaveText('Iron Tide')
  await heard(page)
  expect(await peak(page)).toBe(1)
  await expect(page.getByRole('status').filter({ hasText: 'Could not play' })).toHaveCount(0)
})

test('the position inside a track is not kept, and a finished track is watched', async ({ page, csp }) => {
  await play(page)
  await page.evaluate(() => { document.querySelector('audio')!.currentTime = 3 })
  await bar(page, 'Pause').click()
  await page.waitForTimeout(300)
  const home = await (await page.request.get('/api/home')).json()
  expect(home.rows.flatMap((r: any) => r.items).filter((c: any) => c.kind === 'track')).toEqual([])
  const h = await (await page.request.get('/api/history')).json()
  expect(h.filter((x: any) => x.item.kind === 'track')).toEqual([])
  await bar(page, 'Play').click()
  await near(page)
  await expect(now(page)).toHaveText('Kelp Hymn')
  const h2 = await (await page.request.get('/api/history')).json()
  expect(h2.filter((x: any) => x.item.kind === 'track').map((x: any) => [x.item.ref, x.done])).toEqual([[tr(TIDES, 1), true]])
})

test('the owner can make a music library', async ({ page, csp }) => {
  await page.goto('/#/owner/libraries')
  await page.getByRole('button', { name: 'Add a library' }).click()
  const dlg = page.getByRole('dialog', { name: 'Add a library' })
  await dlg.getByLabel('Name').fill('Records')
  await dlg.getByRole('radio', { name: 'Music' }).click()
  await dlg.getByRole('button', { name: /Add folder|Choose folder|Add a folder/ }).first().click().catch(() => {})
  const made = await page.request.post('/api/admin/libraries', { headers: H, data: { name: 'Vinyl', kind: 'music', paths: ['/media/music/Pop'] } })
  expect(made.ok()).toBe(true)
  await page.goto('/#/owner/libraries')
  await expect(page.locator('h3', { hasText: 'Vinyl' }).locator('.chip')).toHaveText('Music')
  const bad = await page.request.post('/api/admin/libraries', { headers: H, data: { name: 'X', kind: 'podcast', paths: ['/media/music/Folk'] } })
  expect(bad.status()).toBe(400)
})

test('the bar is named for a screen reader, and keeps still when asked', async ({ page, csp }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await play(page)
  const unnamed = await page.locator('.mbar').evaluate(b => [...b.querySelectorAll<HTMLElement>('button, a, [role=slider]')].filter(e => !(e.getAttribute('aria-label') || e.textContent?.trim())).map(e => e.outerHTML.slice(0, 60)))
  expect(unnamed).toEqual([])
  await expect(page.getByRole('slider', { name: 'Seek' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Now playing Low Water by The Salt Choir/ })).toBeVisible()
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
})

test('the bar never covers the page or a message', async ({ page, csp }) => {
  await play(page)
  await open(page, '~fed:various_mixtape_2020')
  await page.getByRole('button', { name: 'Play next', exact: true }).click()
  const box = (s: string) => page.locator(s).first().boundingBox()
  const b = (await box('.mbar'))!, t = (await box('.toast'))!
  expect(t.y + t.height).toBeLessThanOrEqual(b.y)
  // the page may still grow while its rows arrive, so go to its end again
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    const last = await page.locator('main > *').last().boundingBox()
    expect(last!.y + last!.height).toBeLessThanOrEqual(b.y + 1)
  }).toPass({ timeout: 5000 })
  const nav = await page.locator('.top nav').boundingBox()
  if (nav && nav.y > 400) expect(b.y + b.height).toBeLessThanOrEqual(nav.y + 1)
  const vh = page.viewportSize()!.height
  expect(b.y + b.height).toBeLessThanOrEqual(vh)
})

test('the owner can give an album a rating', async ({ page }) => {
  await open(page, TIDES)
  await page.getByRole('button', { name: 'Edit details' }).click()
  await page.getByRole('dialog').getByLabel('Age rating').fill('PG')
  // a Save before the answer to who sees more is asked about, so the answer is waited for
  await expect(page.getByRole('dialog').getByText(/No profile or friend sees more|will see \d+ more|will no longer see/).first()).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  // a rating can open the album to a profile, and that is asked about once more
  const sure = page.getByRole('alertdialog', { name: 'This lets people see more' })
  await expect(sure.or(page.locator('.info .chip', { hasText: 'PG' }))).toBeVisible()
  if (await sure.isVisible()) await sure.getByRole('button', { name: 'Save and let them see it' }).click()
  await expect(page.locator('.info .chip', { hasText: 'PG' })).toBeVisible()
})

test('the queue dialog stays shut after the last track was removed in it', async ({ page, csp }) => {
  await play(page)
  await bar(page, 'Queue').click()
  const dialog = page.getByRole('dialog', { name: 'Queue' })
  const left = dialog.locator('li')
  for (let n = await left.count(); n; n--) { await left.first().getByRole('button', { name: /^Remove / }).click(); await expect(left).toHaveCount(n - 1) }
  await expect(dialog).toHaveCount(0)
  await play(page)
  await expect(dialog).toHaveCount(0)
})

test('Shuffle does not always start with the first track', async ({ page, csp }) => {
  await page.addInitScript(() => { Math.random = () => 0.99 })
  await page.goto('/#/i/' + enc('~fed:vale_lanterns_2021'))
  await page.getByRole('button', { name: 'Shuffle', exact: true }).click()
  await expect(now(page)).toHaveText('Small Boat')
})

test('a message does not cover the buttons of the queue', async ({ page }) => {
  await owner(page)
  await play(page)
  await page.getByRole('button', { name: 'Play next', exact: true }).click()
  const toast = page.locator('.toast')
  await expect(toast).toBeVisible()
  await bar(page, 'Queue').click()
  const t = (await toast.boundingBox())!, c = (await dlg(page).getByRole('button', { name: 'Close', exact: true }).boundingBox())!
  expect(t.y + t.height).toBeLessThan(c.y)
})
