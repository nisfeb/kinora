// M9 gate: the skip button on real ships, at home and for a friend's film.
// Needs: fleet up kinora-pair, scripts/deploy.sh fed pel, npm run build in
// client/. Night Ferry has the chapters Intro 0-10, Main 10-100, Credits 100-120.
import { Gateway, addLibraries, browser, page, playing, seek, shown, report, sleep, until } from './lib.mjs'

const LIMITS = { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: false, height: null, streams: 4, until: null }
const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel'), b = await browser()

try {
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  const f = await fed.owner(), c = await pel.owner()
  await addLibraries(f)
  await f.del('/api/admin/shares/~pel', { raw: true })
  await until('no share', async () => !(await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'live'))
  await f.put('/api/admin/shares/~pel', { limits: LIMITS, comet: false })
  await until('an invite', async () => (await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited'))
  await c.post('/api/admin/friends/~fed', { accept: true })

  for (const [where, gw, who] of [['at home', fed, f], ['from the friend', pel, c]])
    await r.check(`skip intro ${where}`, async () => {
      const film = await until('the film', async () => (await who.get('/api/items?limit=100')).items.find(i => i.title === 'Night Ferry'))
      if (gw === pel && film.from !== '~fed') throw new Error('the film is not the friend\'s')
      const p = await page(b, gw, who), btn = p.locator('.skipbtn')
      try {
        await p.goto(`${gw.url}/#/play/${encodeURIComponent(film.ref)}?at=0`)
        await playing(p, 0)
        await btn.waitFor({ timeout: 5000 })
        const label = await btn.innerText()
        if (!/Skip intro/.test(label)) throw new Error(`the button says ${label}`)
        await btn.click()
        const s = await playing(p, 10)
        if (s.time < 9.9) throw new Error(`landed at ${s.time}`)
        await btn.waitFor({ state: 'detached', timeout: 3000 })
        // a film has nothing after it, so its credits are left alone
        await seek(p, 105); await sleep(1500)
        const z = await shown(p)
        if (z.time < 100 || z.time > 119) throw new Error(`the credits check ran at ${z.time}`)
        if (await btn.count()) throw new Error('a film offers to skip its credits')
        if (p.errors.length) throw new Error(p.errors[0])
        return `landed at ${s.time.toFixed(1)} s`
      } finally { await p.context().close() }
    })
} finally { await b.close(); await Promise.all([fed.stop(), pel.stop()]) }
process.exit(r.done())
