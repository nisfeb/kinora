// M5 gate: the whole client on real ships, at phone, desktop and TV size. ~pel
// watches films shared by ~fed. The TV run uses arrow keys, Enter and Back
// alone, apart from typing text. M5_ONLY=phone|desktop|tv, M5_SHOTS=<dir>.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DATA, Gateway, addLibraries, browser, code, page, playing, report, shown, sleep, until } from './lib.mjs'

const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 }, tv: { width: 1920, height: 1080 } }
const SHOTS = process.env.M5_SHOTS || join(DATA, 'shots-m5')
const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel')
const must = (ok, what) => { if (!ok) throw new Error(what) }
mkdirSync(SHOTS, { recursive: true })
let b

// Walks the focus to an element as a person with a remote would: toward it,
// and sideways when that way is shut.
async function walk(p, loc) {
  await loc.waitFor({ timeout: 15000 })
  const el = await loc.elementHandle(), seen = new Map()
  for (let i = 0; i < 80; i++) {
    const s = await el.evaluate(t => {
      const a = document.activeElement, box = e => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.right, q.bottom] }
      if (a === t) return { there: true }
      if (!a || a === document.body) return { lost: true }
      const [l, u, x, d] = box(a), [L, U, X, D] = box(t)
      return { key: [l, u + scrollY, a.tagName, a.textContent.slice(0, 30)].join(), dx: (L + X - l - x) / 2, dy: (U + D - u - d) / 2, row: U < d && D > u, col: L < x && X > l }
    })
    if (s.there) return
    if (s.lost) { await p.keyboard.press('ArrowDown'); await sleep(60); continue }
    const v = s.dy > 0 ? 'ArrowDown' : 'ArrowUp', h = s.dx > 0 ? 'ArrowRight' : 'ArrowLeft'
    const want = s.row ? [h, v, 'ArrowDown', 'ArrowUp'] : [v, h, 'ArrowRight', 'ArrowLeft']
    const n = seen.get(s.key) ?? 0; seen.set(s.key, n + 1)
    await p.keyboard.press(want[n % 4]); await sleep(60)
  }
  throw new Error(`the arrow keys do not reach ${loc}`)
}

try {
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  const f = await fed.owner(), c = await pel.owner()
  await addLibraries(f)
  await f.put('/api/admin/shares/~pel', { limits: { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: true, height: null, streams: null, until: null }, comet: false })
  const items = await until('the share', async () => {
    if ((await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited')) await c.post('/api/admin/friends/~fed', { accept: true })
    const x = (await c.get('/api/items?limit=200')).items.filter(i => i.ref.startsWith('~fed:'))
    return x.length >= 9 && x
  }, 60000)
  const ref = t => items.find(i => i.title === t).ref
  b = await browser()

  for (const [size, viewport] of Object.entries(SIZES)) {
    if (process.env.M5_ONLY && process.env.M5_ONLY !== size) continue
    const tv = size === 'tv', check = (name, fn) => r.check(`${size}: ${name}`, fn)
    for (const l of (await c.get('/api/lists')).playlists) await c.del(`/api/lists/${l.id}`)
    for (const l of (await c.get('/api/lists')).later) await c.post('/api/later', { ref: l.ref, on: false })
    const old = (await c.get('/api/history')).map(h => h.item.ref)
    if (old.length) await c.post('/api/watched', { refs: old, done: false })
    const p = await page(b, pel, { cookie: 'none=0' }, viewport)
    p.setDefaultTimeout(15000)
    if (tv) { await p.evaluate(() => localStorage.setItem('kinora.layout', 'tv')); await p.reload() }
    let n = 0
    const shot = async name => { await sleep(400); await p.screenshot({ path: join(SHOTS, `${size}-${String(++n).padStart(2, '0')}-${name}.png`) }) }
    // the picture must fit: nothing may stick out at the side
    const fits = async () => must(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'the page is wider than the screen')
    const role = (kind, name, o = {}) => p.getByRole(kind, { name, ...o }).first()
    const tap = async loc => { if (tv) { await walk(p, loc); await p.keyboard.press('Enter') } else await loc.click() }
    const type = async (loc, text) => { if (tv) await walk(p, loc); else await loc.click(); await p.keyboard.press('Control+a'); await p.keyboard.type(text) }
    const back = () => tv ? p.keyboard.press('Escape') : p.goBack()
    const title = t => p.locator('.info h1', { hasText: t }).waitFor()
    const wake = async () => { if (tv) await p.keyboard.press('ArrowUp'); else { await p.mouse.move(100, 200); await p.mouse.move(120, 220) } }
    const menu = async name => { await tap(role('button', 'Profile')); await tap(role('menuitem', name)) }

    await check('sign in and choose a profile', async () => {
      await shot('welcome'); await tap(role('tab', 'I am the owner'))
      await type(p.getByLabel('Access code'), code('pel')); await tap(role('button', 'Sign in'))
      await until('home', async () => {
        const who = p.getByRole('heading', { name: 'Who is watching?' })
        if (await who.count()) await tap(p.locator('main button, .gate button').first())
        return p.locator('.top nav').count()
      })
      await p.locator('.card').first().waitFor(); await shot('home'); await fits()
    })
    await check('browse a library, sort and filter it', async () => {
      await tap(p.locator('.top nav a', { hasText: 'Movies' }).first()); await p.locator('.grid .card').first().waitFor()
      const all = await p.locator('.grid .card').count(); must(all >= 7, `${all} films`)
      await tap(role('button', 'Year')); await shot('filter'); await tap(role('menuitemradio', '1998'))
      await until('one film', async () => await p.locator('.grid .card').count() === 1)
      await shot('library'); await fits()
    })
    await check('open a film and play it from the other ship', async () => {
      await tap(p.locator('.grid .card').first()); await title('Night Ferry'); await shot('film'); await fits()
      await tap(role('link', /^(Play|Resume)/)); const first = await playing(p); await wake(); await shot('player')
      must(first.width > 0, 'no picture')
    })
    await check('subtitles, quality and pause in the player', async () => {
      await wake(); await tap(role('button', 'Subtitles')); await shot('player-menu'); await tap(p.getByRole('menuitemradio').nth(1))
      await until('a subtitle', () => p.evaluate(() => [...window.__player.textTracks].some(t => t.mode !== 'disabled') || !!document.querySelector('.cue, .cues')))
      await wake(); await tap(role('button', 'Quality', { exact: true })); await tap(role('menuitemradio', '480p'))
      await until('480 lines', async () => (await shown(p))?.height <= 480); await playing(p)
      await p.keyboard.press('k'); await until('paused', async () => (await shown(p)).paused); await back(); await title('Night Ferry')
    })
    await check('watchlist and playlists', async () => {
      await tap(role('button', 'Watchlist', { exact: true })); await role('button', 'On watchlist').waitFor()
      await tap(role('button', 'Add to playlist')); await shot('playlist-dialog'); await type(p.getByLabel('New playlist'), 'Friday'); await tap(role('button', 'Create and add'))
      await until('the playlist', async () => (await c.get('/api/lists')).playlists[0]?.items.length === 1)
      await menu('Watchlist'); await p.locator('.grid .card', { hasText: 'Night Ferry' }).waitFor()
      await menu('Playlists'); await tap(role('link', /Friday/)); await p.locator('.pli').first().waitFor(); await shot('playlist'); await fits()
      await tap(role('link', 'Play', { exact: true })); await until('it plays', async () => {
        const again = p.getByRole('dialog', { name: 'Resume' }); if (await again.count()) await tap(again.getByRole('button').first())
        const s = await shown(p); return s && !s.paused && s.time > 0.3
      }); await back()
    })
    await check('a show, its season and an episode', async () => {
      await tap(p.locator('.top nav a', { hasText: 'TV' }).first()); await tap(p.locator('.grid .card', { hasText: 'Tide Pool' })); await title('Tide Pool'); await shot('show'); await fits()
      await tap(p.locator('.card', { hasText: 'Season 1' }).first()); await p.locator('.ep').first().waitFor(); await shot('season'); await fits()
      await tap(p.locator('.ep a.thumb').first()); await playing(p); await wake(); await shot('episode-player')
      await back(); await p.locator('.ep').first().waitFor()
    })
    await check('search and a person', async () => {
      await tap(p.locator('.top nav a[href="#/search"]')); await type(p.locator('main input').first(), 'Tamsin'); await shot('search')
      await tap(role('link', /Tamsin Orrel/)); await p.locator('.grid .card').first().waitFor(); await shot('person'); await fits()
    })
    await check('history and going home', async () => {
      await menu('History'); await p.locator('.pli').first().waitFor(); await shot('history'); await fits()
      await tap(p.locator('.top nav a', { hasText: 'Home' })); await p.locator('.row', { hasText: /Continue/ }).first().waitFor(); await shot('home-later')
    })
    await check('the owner area', async () => {
      await menu('Owner area')
      for (const s of ['Libraries', 'Profiles', 'Sharing', 'Devices', 'Streams', 'Settings', 'Status']) {
        await tap(p.getByRole('navigation', { name: 'Owner sections' }).getByRole('link', { name: s })); await sleep(300); await shot(`owner-${s.toLowerCase()}`); await fits()
      }
    })
    await check('sign out', async () => { await menu('Sign out'); await tap(p.getByRole('dialog').getByRole('button', { name: 'Sign out' })); await role('tab', 'I am the owner').waitFor() })
    await check('no errors in the page', () => must(!p.errors.length, p.errors.join('; ')))
    await p.context().close()
  }
  await f.del('/api/admin/shares/~pel', { raw: true })
} finally { await b?.close(); await Promise.all([fed.stop(), pel.stop()]) }
await sleep(100)
process.exit(r.done())
