// Measures the real client on the real gateway, with an invented catalog of any size on a fake ship.
//   scripts/capped node scripts/e2e/speed.mjs [titles] [phone|laptop|tv] [slow]
// Prints one line of JSON. "slow" is a CPU 4 times slower, 1.6 Mbit/s and 150 ms, or 10 Mbit/s once a film plays.
// Build the client first. The clips and artwork are kept in ~/.cache/kinora-speed.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, loadavg } from 'node:os'
import { join } from 'node:path'
import { start } from '../../gateway/main.js'
import { FakeShip } from '../../gateway/testing/fake-ship.js'
import { ROOT, browser } from './lib.mjs'

const N = Number(process.argv[2] ?? 100), size = process.argv[3] ?? 'laptop', slow = process.argv[4] === 'slow'
const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  laptop: { viewport: { width: 1440, height: 900 } },
  tv: { viewport: { width: 1920, height: 1080 } },
}
if (!(N > 0) || !SIZES[size]) throw new Error('usage: speed.mjs [titles] [phone|laptop|tv] [slow]')

const cache = join(homedir(), '.cache/kinora-speed'), clips = join(cache, 'Films')
const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...a])
mkdirSync(cache, { recursive: true })
for (let i = 0; i < 24; i++) {
  const f = join(cache, `poster${i}.jpg`)
  if (!existsSync(f)) ff('-f', 'lavfi', '-i', `mandelbrot=s=1000x1500:start_scale=${3 - i / 10}`, '-frames:v', '1', '-q:v', '3', f)
}
const clip = (name, ext, ...codec) => {
  const dir = join(clips, name)
  if (existsSync(dir)) return
  const tmp = join(cache, `tmp.${ext}`)
  ff('-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=24', '-f', 'lavfi', '-i', 'sine=440', '-t', '600', ...codec, tmp)
  mkdirSync(dir, { recursive: true })
  execFileSync('mv', [tmp, join(dir, `${name}.${ext}`)])
}
clip('Copied Film (2001)', 'mkv', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-b:v', '5M', '-maxrate', '6M', '-bufsize', '12M', '-g', '96', '-c:a', 'aac')
clip('Converted Film (2002)', 'mkv', '-c:v', 'mpeg2video', '-b:v', '12M', '-g', '24', '-c:a', 'ac3')

// The catalog: N films, and a tenth as many episodes in shows of ten.
const fake = await FakeShip.start()
const pad = (i) => String(i).padStart(8, '0'), tag = (i) => i.toString(16).padStart(12, '0')
const A = ['Harbor', 'Silent', 'Winter', 'Golden', 'Broken', 'Distant', 'Paper', 'Iron', 'Hollow', 'Crimson', 'Quiet', 'Northern']
const B = ['Lights', 'Road', 'Valley', 'Garden', 'Storm', 'River', 'Letters', 'Station', 'Orchard', 'Signal', 'Tide', 'Crossing']
const G = ['Drama', 'Comedy', 'Thriller', 'Horror', 'Family', 'Mystery', 'Western', 'Romance']
const item = (id, i, o) => ({
  id, lib: 'films', kind: 'movie', parent: null, index: null, title: `${A[i % 12]} ${B[Math.floor(i / 12) % 12]} ${i}`, sort: `${A[i % 12]} ${B[Math.floor(i / 12) % 12]} ${pad(i)}`.toLowerCase(),
  year: 1940 + (i * 7) % 85, rating: ['G', 'PG', 'PG-13', 'R'][i % 4], labels: [], genres: [G[i % 8], G[(i * 3 + 1) % 8]], collections: i % 40 ? [] : [`${B[i % 12]} Collection`],
  people: Array.from({ length: 10 }, (_, k) => ({ name: `${A[(i + k) % 12]} Person ${(i * 13 + k * 101) % 4000}`, role: `Role ${k}`, job: k ? 'actor' : 'director' })),
  studio: `Studio ${i % 50}`, tagline: 'An invented film.', summary: 'A film that does not exist, with a plot of the usual length. '.repeat(5), aired: '', duration: 5400000 + (i % 60) * 60000, height: 1080,
  added: 1.7e12 + i * 6e5, art: { poster: tag(i + 1) }, ...o,
})
fake.data.libs = { films: { name: 'Films', kind: 'movie' }, tv: { name: 'TV', kind: 'show' } }
for (let i = 0; i < N; i++) fake.data.items.set(`film${pad(i)}`, item(`film${pad(i)}`, i))
for (let s = 0; s < Math.ceil(N / 100); s++) {
  const show = `show${pad(s)}`, sea = `seas${pad(s)}`, o = { lib: 'tv', people: [] }
  fake.data.items.set(show, item(show, s, { ...o, kind: 'show', title: `Show ${s}` }))
  fake.data.items.set(sea, item(sea, s, { ...o, kind: 'season', parent: show, index: 1, title: 'Season 1' }))
  for (let e = 1; e <= 10; e++) fake.data.items.set(`epis${pad(s * 10 + e)}`, item(`epis${pad(s * 10 + e)}`, s, { ...o, kind: 'episode', parent: sea, index: e, title: `Part ${e}` }))
}
for (let i = 0; i < Math.min(N, 12); i++) (fake.data.watch.owner ??= {})[`~fed:film${pad(i)}`] = { pos: 9e5, duration: 54e5, done: false, plays: 0, at: 1.7e12 + i }

const data = mkdtempSync(join(cache, 'gw-')), port = 20000 + process.pid % 20000
const app = await start({ ship: fake.url, port, host: '127.0.0.1', data, scanMinutes: 0 }, { log: process.env.LOG ? console.error : () => {} })
const web = await browser(), out = { titles: N, size, slow, load: Math.round(loadavg()[0] * 10) / 10 }
try {
  const put = app.ctx.db.prepare('INSERT INTO art (iid, kind, tag, path) VALUES (?, ?, ?, ?)')
  app.ctx.db.exec('BEGIN')
  for (let i = 0; i < N; i++) put.run(`film${pad(i)}`, 'poster', tag(i + 1), join(cache, `poster${i % 24}.jpg`))
  app.ctx.db.exec('COMMIT')

  const url = `http://127.0.0.1:${port}`
  const cx = await web.newContext(SIZES[size])
  const X = { 'X-Kinora': '1' }, post = async (p, d) => { const r = await cx.request.post(url + p, { headers: X, data: d }); if (!r.ok()) throw new Error(`${p} ${r.status()} ${await r.text()}`); return r }
  await post('/api/login', { code: fake.code, name: 'speed' })
  for (let i = 0; !app.ctx.mirror.up; i++) { if (i > 300) throw new Error('the mirror did not come up'); await new Promise((r) => setTimeout(r, 100)) }
  await post('/api/profile', { id: 'owner' })
  await post('/api/admin/libraries', { name: 'Clips', kind: 'movie', paths: [clips] })
  let films = []
  for (let i = 0; films.length < 2; i++) {
    if (i > 100) throw new Error('the clips were not scanned')
    await new Promise((r) => setTimeout(r, 200))
    films = (await (await cx.request.get(url + '/api/items?lib=' + encodeURIComponent('~fed:clips'))).json()).items ?? []
  }

  await cx.addInitScript((tv) => {
    if (tv) localStorage.setItem('kinora.layout', 'tv')
    window.m = { taps: [], jump: 0, long: [] }
    const see = (type, f, o) => new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({ type, buffered: true, ...o })
    see('event', (e) => { if (e.interactionId) m.taps.push(e.duration) }, { durationThreshold: 16 })
    see('layout-shift', (e) => { if (!e.hadRecentInput) m.jump += e.value })
    see('longtask', (e) => m.long.push(Math.round(e.duration)))
    // The time until something is painted, from now or from the start of the page.
    window.until = (sel, from = performance.now()) => new Promise((ok) => {
      const look = () => {
        const el = document.querySelector(sel)
        if (el && el.getClientRects().length) requestAnimationFrame(() => setTimeout(() => ok(Math.round(performance.now() - from))))
        else requestAnimationFrame(look)
      }
      look()
    })
  }, size === 'tv')
  const page = await cx.newPage(), cdp = await cx.newCDPSession(page)
  const line = (mbit, ms) => cdp.send('Network.emulateNetworkConditions', { offline: false, latency: ms, downloadThroughput: mbit * 125000, uploadThroughput: mbit * 125000 / 2 })
  await cdp.send('Network.enable')
  if (slow) { await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); await line(1.6, 150) }
  const CARD = '#main a.card', reset = () => page.evaluate(() => { m.taps = []; m.jump = 0; m.long = [] })
  const read = (name) => page.evaluate(() => ({ tap: Math.max(0, ...m.taps), jump: Math.round(m.jump * 1000) / 1000, long: Math.max(0, ...m.long) })).then((r) => { out[name] = { ...out[name], ...r }; return reset() })
  // Starts the clock in the page, then acts. The new address must come first, so the old page does not count as the new one.
  const timed = async (sel, act) => {
    const h = await page.evaluateHandle((s) => {
      const box = {}
      let t = performance.now() // or the press itself, without the time playwright needs to make it
      for (const k of ['pointerdown', 'keydown']) addEventListener(k, () => { t = performance.now() }, { once: true, capture: true })
      const n = new Promise((r) => addEventListener('hashchange', () => r(), { once: true }))
      box.p = n.then(() => new Promise((r) => requestAnimationFrame(r))).then(() => until(s, t))
      return box
    }, sel)
    await act()
    return page.evaluate((b) => b.p, h)
  }
  const press = (l) => (size === 'phone' ? l.tap() : size === 'tv' ? l.focus().then(() => page.keyboard.press('Enter')) : l.click())

  // First load, with an empty cache and then with a full one.
  await page.goto(url, { waitUntil: 'commit' })
  out.first = { cards: await page.evaluate((s) => until(s, 0), CARD) }
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)
  Object.assign(out.first, await page.evaluate(() => {
    const r = performance.getEntriesByType('resource')
    return { paint: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1), kb: Math.round(r.reduce((a, e) => a + e.transferSize, 0) / 1024), requests: r.length }
  }))
  await read('first')
  await page.reload({ waitUntil: 'commit' })
  out.again = { cards: await page.evaluate((s) => until(s, 0), CARD) }
  await page.waitForLoadState('networkidle')
  await read('again')

  // Page changes.
  out.pages = { library: await timed('#main .grid a.card', () => press(page.locator('header nav a', { hasText: 'Films' }).first())) }
  await page.waitForLoadState('networkidle')
  out.pages.title = await timed('#main .actions .btn', () => press(page.locator(CARD).nth(3)))
  await page.waitForLoadState('networkidle')
  out.pages.back = await timed('#main .grid a.card', () => page.goBack())
  await page.waitForTimeout(300)
  await read('pages')

  // Scrolling, with the pages that load on the way.
  await page.evaluate(() => {
    m.frames = []; let last = performance.now()
    const f = (t) => { m.frames.push(t - last); last = t; if (m.frames) requestAnimationFrame(f) }
    requestAnimationFrame((t) => { last = t; requestAnimationFrame(f) })
  })
  const { width, height } = SIZES[size].viewport
  for (let i = 0; i < 8; i++) await cdp.send('Input.synthesizeScrollGesture', { x: width / 2, y: height / 2, yDistance: -2500, speed: 4000, gestureSourceType: size === 'phone' ? 'touch' : 'mouse' })
  out.scroll = await page.evaluate(() => {
    const f = m.frames.slice(1).sort((a, b) => a - b); m.frames = null
    return { worst: Math.round(f.at(-1)), p99: Math.round(f[Math.floor(f.length * 0.99)]), over50: f.filter((x) => x > 50).length, frames: f.length, cards: document.querySelectorAll('#main a.card').length }
  }).catch((e) => ({ error: e.message }))
  await read('scroll')

  // Search: the reply to each letter, and the results after the last one.
  await timed('input[type=search]', () => page.evaluate(() => { location.hash = '#/search' }))
  await page.locator('input[type=search]').focus()
  await page.keyboard.type('silent roa', { delay: 90 })
  await page.evaluate(() => { m.p = new Promise((ok) => { const t = performance.now(); const look = () => (/Silent Road/.test(document.querySelector('#main a.card')?.textContent) && !document.querySelector('.sk-card') && location.hash.endsWith('road') ? ok(Math.round(performance.now() - t)) : requestAnimationFrame(look)); look() }) })
  await page.keyboard.type('d')
  out.search = { results: await Promise.race([page.evaluate(() => m.p), new Promise((r) => setTimeout(r, 20000, -1))]) }
  await read('search')

  // Films: the first picture, and a jump far past what is loaded.
  if (slow) await line(10, 150)
  for (const f of films) {
    const name = f.title.split(' ')[0].toLowerCase()
    await page.evaluate((r) => { location.hash = '#/i/' + encodeURIComponent(r) }, f.ref)
    const play = page.locator('#main .actions a.primary')
    await play.waitFor()
    await reset()
    await page.evaluate(() => {
      m.p = new Promise((ok) => { const look = () => { const v = document.querySelector('video'); v && v.readyState >= 3 && v.currentTime > 0 ? ok(performance.now()) : requestAnimationFrame(look) }; look() })
      addEventListener('click', () => { m.t = performance.now() }, { once: true, capture: true })
    })
    await press(play)
    const wait = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 40000, -1))])
    const o = out[name] = { start: await wait(page.evaluate(() => m.p.then((t) => Math.round(t - m.t)))) }
    if (o.start < 0) continue
    await page.waitForTimeout(1500)
    for (const [k, to] of [['near', 0.02], ['far', 0.7], ['back', 0.3]]) {
      o[k] = await wait(page.evaluate((f) => new Promise((ok) => {
        const v = document.querySelector('video'), t = performance.now(), to = f * 600
        v.currentTime = to
        const look = () => (!v.seeking && v.readyState >= 3 && v.currentTime > to ? ok(Math.round(performance.now() - t)) : requestAnimationFrame(look))
        requestAnimationFrame(look)
      }), to))
      await page.waitForTimeout(500)
    }
    await read(name)
  }
} finally {
  console.log(JSON.stringify(out))
  await web.close()
  await app.stop()
  await fake.stop()
  rmSync(data, { recursive: true, force: true })
}
