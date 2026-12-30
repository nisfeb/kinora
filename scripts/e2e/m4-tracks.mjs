// M4 gate: every fixture plays at home and from the other ship, as it comes
// and transcoded. After five random seeks in each, the picture, the clock and
// the sound agree. Then the menus: quality, audio, subtitles and versions.
// Needs what the M2 gate needs. M4_ONLY=fed or pel runs one side, M4_TEST=<regex> some checks.
import { Gateway, addLibraries, browser, page, playing, seek, shown, sound, report, until } from './lib.mjs'
const LIMITS = { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: false, height: null, streams: null, until: null }
const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel'), b = await browser()
const must = (ok, what) => { if (!ok) throw new Error(what) }

async function inSync(p, what) {
  const s = await until(`sound ${what}`, async () => { const x = await sound(p, 2.5); return x.blips && x }, 15000)
  must(Math.abs(s.off) < 0.15, `${what}: sound is ${Math.round(s.off * 1000)} ms off`)
  return s
}
// The menus hide while a film plays, so the mouse moves first.
async function pick(p, menu, label) {
  await p.mouse.move(300, 300); await p.mouse.move(320, 310)
  await p.getByRole('button', { name: menu, exact: true }).click()
  await p.getByRole('menuitemradio', { name: label }).first().click()
}
const cue = p => p.evaluate(() => [...window.__player.textTracks].filter(t => t.mode === 'showing').flatMap(t => [...t.activeCues ?? []].map(c => c.text)).join(' '))
// the white frame of the burned-in fixture subtitle
const burned = p => p.evaluate(() => {
  const v = window.__player, c = document.createElement('canvas'); c.width = 1280; c.height = 720
  const g = c.getContext('2d'); g.drawImage(v, 0, 0, 1280, 720)
  return [460, 560, 640, 760, 820].every(x => { const d = g.getImageData(x, 602, 1, 1).data; return d[0] + d[1] + d[2] > 600 })
})

try {
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  const f = await fed.owner(), c = await pel.owner()
  await addLibraries(f)
  await f.del('/api/admin/shares/~pel', { raw: true })
  await until('no share', async () => !(await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'live'))
  await f.put('/api/admin/shares/~pel', { limits: LIMITS, comet: false })
  await until('an invite', async () => (await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited'))
  await c.post('/api/admin/friends/~fed', { accept: true })
  const items = await until('items', async () => { const l = await c.get('/api/items?limit=100'); return l.total >= 9 && l.items })
  const ref = t => items.find(x => x.title === t).ref
  const kids = async t => (await f.get(`/api/items/${ref(t)}`)).children
  const eps = async (t, n) => (await f.get(`/api/items/${(await kids(t))[n].ref}`)).children
  const films = [['Harbor Lights', 90], ['Iron Valley', 60], ['Paper Moons', 60], ['Night Ferry', 120], ['Glass Garden', 60], ['Quiet Storm', 60], ['Long Road', 1320], ['No Info Here', 30]].map(([t, d]) => [t, ref(t), d])
    .concat((await eps('Tide Pool', 0)).slice(0, 2).map((e, i) => [`Tide Pool S1E${i + 1}`, e.ref, 40]), (await eps('Low Harbor', 0)).map((e, i) => [`Low Harbor S1E${i + 1}`, e.ref, 40]))

  for (const [side, gw, who] of [['home', fed, f], ['other ship', pel, c]].filter(x => !process.env.M4_ONLY || x[1].ship === process.env.M4_ONLY)) {
    const on = async (what, fn, size) => (!process.env.M4_TEST || what.match(process.env.M4_TEST)) && r.check(`${side}: ${what}`, async () => {
      const p = await page(b, gw, who, size)
      try {
        const out = await fn(p)
        must(!p.errors.length, p.errors[0])
        return out
      } catch (e) {
        throw new Error(`${e.message} | ${JSON.stringify(await shown(p).catch(() => null))} ${(await p.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)}`)
      } finally { await p.context().close() }
    })
    const watch = async (p, x) => { await p.goto(`${gw.url}/#/play/${encodeURIComponent(x)}?at=0`); await playing(p) }
    const seeks = async (p, d) => {
      const ms = []; let worst = 0
      for (let i = 0; i < 5; i++) {
        const at = 1 + Math.random() * (d - 7)
        try { ms.push(await seek(p, at)); await playing(p) } catch (e) { throw new Error(`seek ${i} to ${at.toFixed(2)}: ${e.message}`) }
        const s = await inSync(p, `after a seek to ${at.toFixed(2)}`)
        if (Math.abs(s.off) > Math.abs(worst)) worst = s.off
      }
      return `slowest seek ${Math.max(...ms)} ms, sound within ${Math.round(Math.abs(worst) * 1000)} ms`
    }
    for (const [t, x, d] of films) await on(t, async p => { await watch(p, x); return seeks(p, d) })
    // every kind of source, encoded again at a lower height
    for (const [t, x, d] of films.filter(([t]) => /Harbor Lights|Iron|Paper|Night|Quiet/.test(t))) await on(`${t} at 480p`, async p => {
      await watch(p, x); await seek(p, 20)
      await pick(p, 'Quality', '480p')
      await until('480 lines', async () => { const s = await shown(p); return s?.height === 480 && !s.paused && s.time > 20 && s.time < 40 && Math.abs(s.time - s.frame) < 1 })
      return seeks(p, d)
    })
    await on('another audio track', async p => {
      await watch(p, ref('Night Ferry')); await seek(p, 30)
      must((await inSync(p, 'English')).tone === 220, 'it does not start in English')
      await pick(p, 'Audio', /Espanol|Spanish/)
      await until('Spanish', async () => { const s = await sound(p, 1.5); return s.tone === 330 && s.blips })
      const s = await shown(p); must(s.time > 30 && s.time < 50, `it went to ${s.time}`)
      await seek(p, 90); must((await inSync(p, 'Spanish')).tone === 330, 'a seek lost the track')
    })
    await on('text subtitles, inside the file and beside it', async p => {
      await watch(p, ref('Night Ferry'))
      for (const [label, at, text] of [['English', 2.5, 'Hello, captain.'], [/^(es|Spanish|Espa)/i, 6.5, 'El mar esta quieto.'], [/forced/, 2.5, '[in Spanish] The captain is lying.']]) {
        await pick(p, 'Subtitles', label)
        await seek(p, at)
        await until(`"${text}"`, async () => (await cue(p)) === text, 8000, 50).catch(async e => { throw new Error(`${e.message}, it shows "${await cue(p)}"`) })
      }
      await pick(p, 'Subtitles', 'Off'); await seek(p, 2.5); must(!(await cue(p)), 'Off shows a subtitle')
    })
    await on('image subtitles are drawn into the picture', async p => {
      await watch(p, ref('Glass Garden')); await seek(p, 22)
      must(!(await burned(p)), 'a subtitle shows before it was picked')
      await pick(p, 'Subtitles', /burned/)
      await until('the drawn frame', () => burned(p), 25000)
      await seek(p, 30); must(!(await burned(p)), 'it stays when its time is over')
      await seek(p, 42); must(await until('the third cue', () => burned(p), 5000), 'the third cue')
      await inSync(p, 'with a burned subtitle')
      await pick(p, 'Subtitles', 'Off')
      await until('it goes away', async () => !(await burned(p)) && !(await shown(p)).paused, 20000)
    })
    await on('another version', async p => {
      await watch(p, ref('Harbor Lights')); await seek(p, 30)
      const h = (await shown(p)).height
      await pick(p, 'Version', h === 1080 ? /720p/ : /1080p/)
      await until('the other height', async () => { const s = await shown(p); return s && s.height !== h && s.time > 30 && s.time < 45 && !s.paused && Math.abs(s.time - s.frame) < 1 })
      return `${h} to ${(await shown(p)).height}`
    }, { width: 1920, height: 1080 })
  }
  await f.del('/api/admin/shares/~pel', { raw: true })
} finally { await b.close(); await Promise.all([fed.stop(), pel.stop()]) }
process.exit(r.done())
