import fs from 'node:fs'
import path from 'node:path'
import { expect, owner, test } from './fixture'

const play = (r: string, at = '') => '/#/play/' + encodeURIComponent(r) + at
const time = (page: any) => page.evaluate(() => (window as any).__player?.currentTime ?? -1)
const pos = async (page: any, r: string) => (await (await page.request.get('/api/items/' + r)).json()).watch?.pos

test.beforeEach(async ({ page }) => { await owner(page) })

test('hls plays, keys work, nothing leaks, no CSP errors', async ({ page, csp }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  const keys = await page.evaluate(async () => {
    const f = document.createElement('iframe'); document.body.append(f)
    const base = new Set(Object.getOwnPropertyNames(f.contentWindow))
    f.remove()
    return Object.getOwnPropertyNames(window).filter(k => !base.has(k))
  })
  expect(keys.filter(k => !/^(webpack|__vite)/.test(k))).toEqual(['__player'])

  await page.keyboard.press('k')
  const paused = await time(page)
  await page.waitForTimeout(600)
  expect(Math.abs((await time(page)) - paused)).toBeLessThan(0.2)
  await page.keyboard.press('k')
  await page.keyboard.press('l')
  await expect.poll(() => time(page)).toBeGreaterThan(paused + 8)
  await page.keyboard.press('m')
  await expect.poll(() => page.evaluate(() => (window as any).__player.muted)).toBe(true)
  expect(csp).toEqual([])
})

test('resume prompt, progress on pause, quality reopen', async ({ page }) => {
  await page.goto(play('~fed:lantern'))
  await page.getByRole('button', { name: /Resume from/ }).click()
  await expect.poll(() => time(page)).toBeGreaterThan(17)
  await page.keyboard.press('k')
  await expect.poll(() => pos(page, '~fed:lantern')).toBeGreaterThan(17000)

  await page.mouse.move(50, 50)
  await page.getByRole('button', { name: 'Quality' }).click()
  await page.getByRole('menuitemradio').nth(1).click()
  await expect.poll(() => time(page)).toBeGreaterThan(17)
})

test('start again from the prompt', async ({ page }) => {
  await page.goto(play('~fed:lantern'))
  await page.getByRole('button', { name: /Start again|beginning/i }).click()
  await expect.poll(() => time(page)).toBeLessThan(6)
})

test('recovers when the session is gone', async ({ page, request, mock }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await request.post(mock.url + '/mock/drop-sessions', { headers: { 'X-Kinora': '1' } })
  const src = () => page.evaluate(() => (window as any).__player.src)
  const old = await src()
  const reopened = page.waitForRequest(r => r.url().endsWith('/api/play') && r.method() === 'POST')
  await page.keyboard.press('k')
  await reopened
  // the old stream is still in the player for a moment
  await expect.poll(async () => { const now = await src(); return !!now && now !== old && await time(page) > 0 }).toBe(true)
  await page.evaluate(() => { (window as any).__player.currentTime = 30 })
  await expect.poll(() => time(page), { timeout: 15000 }).toBeGreaterThan(29)
  await page.keyboard.press('k')
  await expect.poll(() => pos(page, '~fed:vesper'), { timeout: 8000 }).toBeGreaterThan(29000)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})

test('another quality goes on from the same place', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await page.evaluate(() => { (window as any).__player.currentTime = 12.3456 })
  const sent = page.waitForRequest(r => r.url().endsWith('/api/play') && r.method() === 'POST')
  await page.mouse.move(200, 200); await page.mouse.move(220, 210)
  await page.getByRole('button', { name: 'Quality', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '480p' }).click()
  const body = (await sent).postDataJSON()
  expect(body.height).toBe(480)
  expect(Number.isInteger(body.at)).toBe(true)
  await expect.poll(() => time(page), { timeout: 15000 }).toBeGreaterThan(12)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})

test('a revoked share shows an error with retry', async ({ page, request, mock }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await request.post(mock.url + '/mock/revoke', { headers: { 'X-Kinora': '1' } })
  await page.keyboard.press('k')
  await expect(page.getByRole('alertdialog', { name: 'Playback problem' })).toBeVisible()
  // asking again cannot give the share back, so the way out is the one button
  await expect(page.getByRole('button', { name: /retry|try again/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Go back' })).toBeFocused()
})

const refuse = (page: any, status: number, body: object) =>
  page.route('**/api/play', (r: any) => (r.request().method() === 'POST' ? r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }) : r.fallback()))

test('a title that is gone from another ship says so and offers no retry, a server error does', async ({ page }) => {
  await refuse(page, 404, { error: 'missing', message: 'There is no such title.' })
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect(page.getByRole('alert')).toHaveText('This is not shared with you any more.')
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await page.unroute('**/api/play')
  await refuse(page, 500, { error: 'error', message: 'Something broke.' })
  await page.goto(play('~fed:orchard', '?at=0'))
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('a plain file whose first request fails ends in a dialog and not in a spinner', async ({ page }) => {
  await page.route('**/api/play/*/file', r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"missing","message":"gone"}' }))
  await page.goto(play('~fed:orchard', '?at=0'))
  await expect(page.getByRole('alertdialog', { name: 'Playback problem' })).toBeVisible({ timeout: 15000 })
})

test('three network drops that each recovered do not end the film', async ({ page }) => {
  // a stand-in for hls.js, so that a drop does not take a minute
  await page.route('**/assets/hls.light-*.js', r => r.fulfill({ contentType: 'text/javascript', body: `export default class H {
    static isSupported() { return true }
    static Events = { ERROR: 'e', FRAG_LOADED: 'f' }
    static ErrorTypes = { NETWORK_ERROR: 'n', MEDIA_ERROR: 'm' }
    constructor() { this.h = {}; this.loads = 0; window.__hls = this }
    on(e, f) { this.h[e] = f } loadSource() {} attachMedia() {} recoverMediaError() {} destroy() {}
    startLoad() { this.loads++ }
  }` }))
  await page.goto(play('~fed:vesper', '?at=0'))
  await page.waitForFunction(() => (window as any).__hls)
  for (let i = 1; i <= 3; i++) {
    await page.evaluate(() => { const h = (window as any).__hls; h.h.e(null, { type: 'n', fatal: true }) })
    await expect.poll(() => page.evaluate(() => (window as any).__hls.loads)).toBe(i)
    await page.evaluate(() => (window as any).__hls.h.f())
  }
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})

test('a stream that always fails to decode ends in a dialog', async ({ page }) => {
  await page.route('**/assets/hls.light-*.js', r => r.fulfill({ contentType: 'text/javascript', body: `export default class H {
    static isSupported() { return true }
    static Events = { ERROR: 'e', FRAG_LOADED: 'f', FRAG_BUFFERED: 'b' }
    static ErrorTypes = { NETWORK_ERROR: 'n', MEDIA_ERROR: 'm' }
    constructor() { this.h = {}; this.rec = 0; window.__hls = this }
    on(e, f) { this.h[e] = f } loadSource() {} attachMedia() {} startLoad() {} destroy() {}
    recoverMediaError() { this.rec++ }
  }` }))
  await page.goto(play('~fed:vesper', '?at=0'))
  await page.waitForFunction(() => (window as any).__hls)
  for (let i = 0; i < 6; i++) await page.evaluate(() => { const h = (window as any).__hls; h.h.f(); h.h.e(null, { type: 'm', fatal: true }) })
  expect(await page.evaluate(() => (window as any).__hls.rec)).toBe(2)
  await expect(page.getByRole('alertdialog')).toBeVisible()
})

for (const slow of [1, 6]) test(`a damaged part of the film ends in a dialog and is not asked for without end (CPU ${slow} times slower)`, async ({ page }) => {
  // a slow device takes another way: the media source closes, and hls.js opens it again by itself
  if (slow > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow })
  const bad = Buffer.from(fs.readFileSync(path.resolve('mock/media/hls/1.m4s')))
  bad.fill(0, bad.indexOf('mdat') + 8)
  let hits = 0
  await page.route('**/api/play/*/1.m4s', r => { hits++; return r.fulfill({ contentType: 'video/mp4', body: bad }) })
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect(page.getByRole('alertdialog')).toBeVisible({ timeout: 20000 })
  expect(hits).toBeLessThan(12)
})

test('Escape leaves from the Resume dialog, the error dialog and the controls', async ({ page }) => {
  await page.goto('/#/')
  await page.goto(play('~fed:lantern'))
  await expect(page.getByRole('dialog', { name: 'Resume' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/#\/play\//)
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await page.mouse.move(50, 50)
  await page.getByRole('button', { name: 'Back 10 seconds' }).focus()
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/#\/play\//)
  await refuse(page, 404, { error: 'missing', message: 'gone' })
  await page.goto(play('~fed:lantern', '?at=0'))
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/#\/play\//)
})

test('Escape closes the Up next card and stays in the player', async ({ page }) => {
  await page.goto(play('~fed:harbors1e2', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await page.evaluate(() => { (window as any).__player.currentTime = 39 })
  const card = page.getByRole('dialog', { name: 'Up next' })
  await expect(card).toBeVisible({ timeout: 10000 })
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  expect(page.url()).toContain('/play/')
})

test('the controls say what is chosen, and so does the video', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  await expect(page.locator('video')).toHaveAttribute('aria-label', /\S/)
  const speed = page.getByRole('button', { name: 'Speed', exact: true })
  await expect(speed).toHaveAttribute('aria-description', 'Normal')
  await speed.click()
  await page.getByRole('menuitemradio', { name: '2\u00d7' }).click()
  await expect(speed).toHaveAttribute('aria-description', '2\u00d7')
  await expect(speed).toContainText('2\u00d7')
})

test('every menu of the player opens inside the screen', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  const n = await page.locator('.buttons .trigger').count(), w = page.viewportSize()!.width
  expect(n).toBeGreaterThan(3)
  for (let i = 0; i < n; i++) {
    const b = page.locator('.buttons .trigger').nth(i)
    if (await b.isDisabled()) continue
    await b.click()
    // boundingBox moves while the menu pops open, so ask until it rests
    await expect.poll(async () => { const m = (await page.getByRole('menu').boundingBox())!; return m.x >= 0 && m.x + m.width <= w && m.y >= 0 }, { message: await b.getAttribute('aria-label') ?? '' }).toBe(true)
    await expect(page.locator('.menu :focus')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
})

test('full screen stays at the right edge when it is alone on a second line', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'one line has room for all')
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  // without these three the first line is full with all but the last
  await page.evaluate(() => document.querySelectorAll<HTMLElement>('.buttons > *').forEach(e => { if (e.querySelector('[aria-label=Version], [aria-label=Chapters], [aria-label=Speed]')) e.style.display = 'none' }))
  const row = (await page.locator('.buttons').boundingBox())!, b = (await page.getByRole('button', { name: 'Full screen' }).boundingBox())!
  expect(b.y).toBeGreaterThan(row.y + 40)
  expect(Math.abs(row.x + row.width - b.x - b.width)).toBeLessThan(2)
})

test('a tap on the video of a phone hides the controls and does not pause', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a pointer click pauses')
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.touchscreen.tap(195, 300)
  await expect(page.locator('.playshell[data-hide]')).toHaveCount(1)
  expect(await page.evaluate(() => (window as any).__player.paused)).toBe(false)
})

test('the page of a film with a place offers Resume at once and From the start, also after a second viewing', async ({ page }) => {
  let watch: object = { pos: 30000, duration: 60000, done: false }
  await page.route('**/api/items/~fed*lantern', async r => { const j = await (await r.fetch()).json(); await r.fulfill({ json: { ...j, watch } }) })
  await page.goto('/#/i/' + encodeURIComponent('~fed:lantern'))
  const resume = page.getByRole('link', { name: /^Resume/ })
  await expect(resume).toHaveAttribute('href', /\?at=30000$/)
  await expect(page.getByRole('link', { name: 'From the start' })).toHaveAttribute('href', /\?at=0$/)
  await resume.click()
  await expect(page.getByRole('dialog', { name: 'Resume' })).toHaveCount(0)
  await expect.poll(() => time(page)).toBeGreaterThan(29)
  watch = { pos: 30000, duration: 60000, done: true }
  await page.goto('/#/')
  await expect(page.getByRole('heading', { name: 'The Lantern Keepers', level: 1 })).toHaveCount(0) // else both changes can come before one paint
  await page.goto('/#/i/' + encodeURIComponent('~fed:lantern'))
  await expect(page.getByRole('link', { name: /^Resume/ })).toBeVisible()
  watch = { pos: 59000, duration: 60000, done: true }
  await page.goto('/#/')
  await expect(page.getByRole('heading', { name: 'The Lantern Keepers', level: 1 })).toHaveCount(0) // else both changes can come before one paint
  await page.goto('/#/i/' + encodeURIComponent('~fed:lantern'))
  await expect(page.getByRole('link', { name: 'Play', exact: true })).toBeVisible()
})

test('the place to resume is the fresh one and not the one of the cache', async ({ page }) => {
  await page.goto('/#/i/' + encodeURIComponent('~fed:lantern')) // fills the cache with the place of 17 s
  await expect(page.getByRole('link', { name: /^Resume/ })).toBeVisible()
  await page.route('**/api/items/~fed*lantern', async r => { const j = await (await r.fetch()).json(); await new Promise(ok => setTimeout(ok, 700)); await r.fulfill({ json: { ...j, watch: null } }) })
  await page.evaluate(() => { location.hash = '#/play/' + encodeURIComponent('~fed:lantern') })
  await expect.poll(() => time(page), { timeout: 10000 }).toBeGreaterThan(1)
  await expect(page.getByRole('dialog', { name: 'Resume' })).toHaveCount(0)
})

for (const [kind, ref] of [['hls', '~fed:vesper'], ['a plain file', '~fed:orchard']])
  test(`a stream that the owner stopped stays stopped: ${kind}`, async ({ page, request, mock }) => {
    await page.goto(play(ref, '?at=0'))
    await expect.poll(() => time(page)).toBeGreaterThan(1)
    let opens = 0
    page.on('request', r => { if (r.url().endsWith('/api/play') && r.method() === 'POST') opens++ })
    await request.post(mock.url + '/mock/stop', { headers: { 'X-Kinora': '1' } })
    await page.evaluate(k => { const v = (window as any).__player; if (k === 'hls') v.currentTime = 36; else v.src += '?again' }, kind)
    await expect(page.getByRole('alertdialog', { name: 'Playback problem' })).toBeVisible({ timeout: 10000 })
    await page.waitForTimeout(3000)
    expect(opens).toBe(0)
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => time(page), { timeout: 10000 }).toBeGreaterThan(1)
    expect(opens).toBe(1)
  })

test('direct play and next episode countdown', async ({ page }) => {
  await page.goto(play('~fed:orchard', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await page.goto(play('~fed:harbors1e2', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await page.keyboard.press('f')
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await page.evaluate(() => { (window as any).__player.currentTime = 39 })
  await expect(page.getByRole('dialog', { name: 'Up next' })).toBeVisible({ timeout: 10000 })
  await expect(page.getByRole('dialog', { name: 'Up next' })).toContainText(/Up next in \d+ s/)
  await page.getByRole('button', { name: 'Play now' }).click()
  await expect(page).toHaveURL(/harbors1e3/)
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  expect(await page.evaluate(() => !!document.fullscreenElement), 'the next one stays in full screen').toBe(true)
  await page.evaluate(() => { location.hash = '#/' })
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false)
})

test('a reload in a film that was started from the beginning keeps the place', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await expect(page).not.toHaveURL(/at=/)
  await page.evaluate(() => { (window as any).__player.currentTime = 20 })
  await expect.poll(() => time(page)).toBeGreaterThan(20.5)
  await page.reload()
  await page.getByRole('button', { name: /^Resume/ }).click()
  await expect.poll(() => time(page)).toBeGreaterThan(19)
})

test('a jump while the film still loads does not lose the place', async ({ page }) => {
  let go = () => {}
  const wait = new Promise<void>(ok => { go = ok })
  await page.route(/\.m4s$|init\.mp4$|\/file$/, async r => { await wait; await r.continue() })
  await page.goto(play('~fed:lantern', '?at=17000'))
  await page.waitForRequest(/init\.mp4$|\/file$/)
  await page.keyboard.press('l')
  await page.waitForTimeout(300)
  const from = page.evaluate(() => new Promise<number>(ok => { const v = (window as any).__player; v.addEventListener('playing', () => ok(v.currentTime), { once: true }) }))
  go()
  expect(await from).toBeGreaterThan(16.5)
})

test('the lock screen can jump in a film', async ({ page }) => {
  await page.addInitScript(() => {
    const ms = navigator.mediaSession, set = ms.setActionHandler.bind(ms), seen: Record<string, any> = {}
    ;(window as any).__keys = seen
    ms.setActionHandler = (a: MediaSessionAction, h: any) => { if (h) seen[a] = h; else delete seen[a]; set(a, h) }
  })
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.evaluate(() => (window as any).__keys.seekforward({}))
  await expect.poll(() => time(page)).toBeGreaterThan(10)
  await page.evaluate(() => (window as any).__keys.seekto({ seekTime: 2 }))
  await expect.poll(() => time(page)).toBeLessThan(8)
})

test('leaving while a resumed film still loads keeps the place', async ({ page }) => {
  const sent: number[] = []
  page.on('request', r => { if (/\/progress$/.test(r.url())) sent.push(r.postDataJSON().pos) })
  await page.route(/\.m4s$|init\.mp4$|\/file$/, () => {}) // never answered
  await page.goto('/#/item/' + encodeURIComponent('~fed:lantern'))
  await page.goto(play('~fed:lantern', '?at=17000'))
  await page.waitForRequest(/init\.mp4$|\/file$/)
  await page.waitForTimeout(500)
  await page.evaluate(() => { location.hash = '#/' })
  await expect.poll(() => sent.length).toBeGreaterThan(0)
  expect(sent.every(p => p === 17000)).toBe(true)
})

test('the Back key of a TV remote closes a menu and stays in the player', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  await page.getByRole('button', { name: 'Speed' }).click()
  await expect(page.getByRole('menuitemradio', { name: 'Normal' })).toBeFocused()
  await page.evaluate(() => {
    const e = new KeyboardEvent('keydown', { key: 'XF86Back', bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(e)
  })
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(page.url()).toContain('/play/')
})

test('a text subtitle chosen while a burned-in one is on shows, and Off stays off', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  const choose = async (menu: string, name: string | RegExp) => {
    await page.mouse.move(200, 200); await page.mouse.move(220, 210)
    await page.getByRole('button', { name: menu, exact: true }).click()
    await page.getByRole('menuitemradio', { name }).click()
  }
  const reopen = async (menu: string, name: string | RegExp) => {
    const sent = page.waitForResponse(r => r.url().endsWith('/api/play') && r.request().method() === 'POST')
    await choose(menu, name)
    await sent
    await expect.poll(() => time(page), { timeout: 15000 }).toBeGreaterThan(0.5)
    await expect(page.locator('.playshell .waiting')).toHaveCount(0)
  }
  const showing = () => page.evaluate(() => [...document.querySelectorAll('track')].filter(t => t.track.mode === 'showing').map(t => t.dataset.n))
  await reopen('Subtitles', /burned in/)
  expect(await showing()).toEqual([])
  await reopen('Subtitles', /FRA/)
  await expect.poll(showing).toEqual(['3'])
  await reopen('Subtitles', /burned in/)
  await expect.poll(showing).toEqual([])
  await reopen('Subtitles', 'Off')
  await reopen('Quality', '480p')
  expect(await showing()).toEqual([])
})

// What the browser says it can play is what the gateway copies and what it converts.
const SUPPORTED = /^video\/mp4; codecs="(avc1\.64002a|avc1\.640029|avc1\.640028|avc1\.64001f|mp4a\.40\.2|opus|av01\.0\.08M\.08)"$/
for (const [w, h, dpr, maxHeight] of [[1366, 768, 1, 768], [1440, 900, 1, 900], [390, 844, 3, 1170], [3840, 2160, 2, 2160], [320, 200, 1, 480]]) {
  test(`the client reports its codecs and a screen of ${w}x${h} at ${dpr}x`, async ({ page }) => {
    await page.addInitScript(({ w, h, dpr, supported }) => {
      MediaSource.isTypeSupported = (t: string) => new RegExp(supported).test(t)
      Object.defineProperty(screen, 'width', { get: () => w })
      Object.defineProperty(screen, 'height', { get: () => h })
      Object.defineProperty(window, 'devicePixelRatio', { get: () => dpr })
    }, { w, h, dpr, supported: SUPPORTED.source })
    await page.goto(play('~fed:vesper', '?at=0'))
    await expect.poll(async () => (await page.request.get('/mock/caps')).json()).toBeTruthy()
    const caps = await (await page.request.get('/mock/caps')).json()
    expect(caps).toMatchObject({ h264: 4.2, hevc: false, av1: true, vp9: false, aac: true, opus: true, ac3: false, maxHeight })
  })
}

test('another version of the film starts with its own audio and subtitles', async ({ page }) => {
  const bodies: any[] = []
  page.on('request', r => { if (r.url().endsWith('/api/play') && r.method() === 'POST') bodies.push(r.postDataJSON()) })
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  await page.getByRole('button', { name: /^Version/ }).click()
  await page.getByRole('menuitemradio').nth(1).click()
  await expect.poll(() => bodies.length).toBe(2)
  expect(bodies[1]).toMatchObject({ version: 1, audio: null, sub: null })
})

test('another version keeps the language of the subtitle, not its number', async ({ page }) => {
  let n = 0
  await page.route('**/api/play', async r => {
    if (r.request().method() !== 'POST') return r.continue()
    const res = await r.fetch(), b = await res.json()
    // the other file has the same languages in another order
    if (n++) b.play.subs = [{ n: 2, lang: 'fra', title: 'Francais', forced: false, kind: 'text' }, { n: 3, lang: 'eng', title: 'English', forced: false, kind: 'text' }]
    return r.fulfill({ response: res, json: b })
  })
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  await page.getByRole('button', { name: /^Subtitles/ }).click()
  await page.getByRole('menuitemradio', { name: /English/ }).click()
  await page.getByRole('button', { name: /^Version/ }).click()
  await page.getByRole('menuitemradio').nth(1).click()
  await expect.poll(() => n).toBe(2)
  await expect.poll(() => page.evaluate(() => [...(window as any).__player.querySelectorAll('track')].filter((t: any) => t.track.mode === 'showing').map((t: any) => t.srclang))).toEqual(['eng'])
})

test('C takes a burned in subtitle away when it puts a text one on', async ({ page }) => {
  const bodies: any[] = []
  page.on('request', r => { if (r.url().endsWith('/api/play') && r.method() === 'POST') bodies.push(r.postDataJSON()) })
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  await page.getByRole('button', { name: /^Subtitles/ }).click()
  const opened = page.waitForResponse(r => r.url().endsWith('/api/play'))
  await page.getByRole('menuitemradio', { name: /burned in/ }).click()
  await opened
  await expect(page.getByRole('button', { name: /^Subtitles/ })).toBeEnabled()
  await page.waitForTimeout(300)
  await page.keyboard.press('c')
  await expect.poll(() => bodies.length).toBe(3)
  expect(bodies[2].sub).toBeNull()
})

test('the letter keys work with Caps Lock on', async ({ page }) => {
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.keyboard.press('Shift+M')
  expect(await page.evaluate(() => (window as any).__player.muted)).toBe(true)
})

test('a title that is gone says so and offers no second try', async ({ page }) => {
  await page.goto(play('~fed:nothere'))
  const box = page.getByRole('alertdialog')
  await expect(box).toContainText('not shared with you any more')
  await expect(box.getByRole('button', { name: 'Try again' })).toHaveCount(0)
})

test('the round buttons of the player are 44 px and apart, also on 320 px', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a touch screen')
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  const boxes = await page.locator('.buttons > .btn, .buttons .trigger').evaluateAll(l => l.map(e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, w: r.width, h: r.height } }).filter(b => b.w > 0))
  expect(boxes.length).toBeGreaterThan(6)
  for (const b of boxes) { expect(b.w).toBeGreaterThanOrEqual(43.5); expect(b.h).toBeGreaterThanOrEqual(43.5); expect(b.l).toBeGreaterThanOrEqual(0); expect(b.r).toBeLessThanOrEqual(320) }
  // two on one line are not touching
  for (const a of boxes) for (const b of boxes) if (a !== b && Math.abs(a.t - b.t) < 4 && b.l > a.l) expect(b.l - a.r).toBeGreaterThanOrEqual(4)
})

test('[G30] closing the tab saves the place and stops the stream', async ({ page }) => {
  const seen: { url: string; body: string | null }[] = []
  page.on('request', r => { if (r.method() === 'POST' && /\/api\/play\/[^/]+\/(progress|stop)$/.test(r.url())) seen.push({ url: new URL(r.url()).pathname, body: r.postData() }) })
  await page.goto(play('~fed:vesper', '?at=0'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  seen.length = 0
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect.poll(() => seen.map(s => s.url.split('/').pop()).sort()).toEqual(['progress', 'stop'])
  const p = seen.find(s => s.url.endsWith('/progress'))!
  expect(JSON.parse(p.body!)).toMatchObject({ state: 'paused' })
  expect(JSON.parse(p.body!).pos).toBeGreaterThan(0)
})
