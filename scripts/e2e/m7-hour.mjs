// M7 gate: an hour of a friend's film in a browser, in real time. Long Road is
// 20 minutes, so it plays M7_PLAYS times (3). Watches the picture, both event
// logs, memory, grants and caches. Needs what the M2 gate needs.
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Gateway, addLibraries, browser, page, playing, report, shown, sleep, until } from './lib.mjs'

const PLAYS = Number(process.env.M7_PLAYS) || 3, PIERS = join(homedir(), 'fleet/piers')
const LIMITS = { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: false, height: null, streams: 1, until: null }
const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel'), b = await browser()
const must = (ok, what) => { if (!ok) throw new Error(what) }
const size = fs => fs.reduce((n, f) => n + (statSync(f, { throwIfNoEntry: false })?.size ?? 0), 0)
const logSize = s => size(globSync(join(PIERS, s, '.urb/log/*/data.mdb')))
const rss = pid => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024
const serf = s => Number(execFileSync('pgrep', ['-f', `work --snap-dir ${join(PIERS, s)} `]).toString())
const MB = x => Math.round(x / 1e6)

try {
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  const f = await fed.owner(), c = await pel.owner()
  await addLibraries(f)
  await f.del('/api/admin/shares/~pel', { raw: true })
  await until('no share', async () => !(await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'live'))
  await f.put('/api/admin/shares/~pel', { limits: LIMITS, comet: false })
  await until('an invite', async () => (await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited'))
  await c.post('/api/admin/friends/~fed', { accept: true })
  const film = await until('the film', async () => (await c.get('/api/items?limit=100')).items.find(i => i.title === 'Long Road'))

  await sleep(5000)
  const look = () => ({
    at: Date.now(), log: { fed: logSize('fed'), pel: logSize('pel') },
    rss: { 'gateway fed': rss(fed.proc.pid), 'gateway pel': rss(pel.proc.pid), 'ship fed': rss(serf('fed')), 'ship pel': rss(serf('pel')) },
    cache: { fed: size(globSync(join(fed.data, 'cache/**/*'))), pel: size(globSync(join(pel.data, 'cache/**/*'))) },
  })
  const first = look(), seen = []
  let waits = 0
  await r.check(`${PLAYS} times the whole film in real time`, async () => {
    for (let n = 0; n < PLAYS; n++) {
      const p = await page(b, pel, c)
      try {
        await p.goto(`${pel.url}/#/play/${encodeURIComponent(film.ref)}?at=0`)
        await playing(p)
        await p.evaluate(() => { window.__waits = 0; window.__player.addEventListener('waiting', () => { window.__waits++ }) })
        let last = -1, still = 0
        for (;;) {
          await sleep(10000)
          const s = await shown(p)
          must(s && !s.error, `play ${n + 1}: the player is gone after ${last} s: ${(await p.locator('body').innerText()).slice(0, 200)}`)
          if (s.time > 1190) break
          must(!s.paused && Math.abs(s.time - s.frame) < 1.5, `play ${n + 1}: ${JSON.stringify(s)}`)
          still = s.time > last + 8 ? 0 : still + 1
          must(still < 2, `play ${n + 1} stands still at ${s.time}`)
          last = s.time
          if (!seen.length || Date.now() - seen.at(-1).at > 120000) {
            const k = look(); seen.push(k)
            console.log(`      play ${n + 1} at ${Math.round(s.time)} s, logs +${((k.log.fed - first.log.fed) / 1e6).toFixed(1)} +${((k.log.pel - first.log.pel) / 1e6).toFixed(1)} MB, memory ${Object.values(k.rss).map(Math.round).join(' ')} MB, caches ${MB(k.cache.fed)} ${MB(k.cache.pel)} MB`)
          }
        }
        waits += await p.evaluate(() => window.__waits)
        must(!p.errors.length, p.errors[0])
      } finally { await p.context().close() }
      await sleep(3000)
    }
    must(waits <= PLAYS * 2, `the player waited ${waits} times`)
    return `the player waited ${waits} times`
  })
  const end = look(), hours = (end.at - first.at) / 3.6e6
  await r.check('an hour adds less than 5 MB to either event log', async () => {
    const mb = ['fed', 'pel'].map(s => (end.log[s] - first.log[s]) / 1e6 / hours)
    must(Math.max(...mb) < 5, `${mb.map(x => x.toFixed(2))} MB an hour`)
    return `~fed ${mb[0].toFixed(2)}, ~pel ${mb[1].toFixed(2)} MB an hour, over ${(hours * 60).toFixed(0)} minutes`
  })
  await r.check('memory levels off', async () => {
    // the first quarter is for warming up
    const q = seen.slice(Math.floor(seen.length / 4)), half = q.length >> 1, mean = (l, k) => l.reduce((n, x) => n + x.rss[k], 0) / l.length
    const out = Object.keys(end.rss).map(k => [k, mean(q.slice(0, half), k), mean(q.slice(half), k)])
    for (const [k, a, z] of out) must(z < a * 1.25 + 60, `${k} grew from ${Math.round(a)} to ${Math.round(z)} MB`)
    return out.map(([k, a, z]) => `${k} ${Math.round(a)} to ${Math.round(z)}`).join(', ') + ' MB'
  })
  await r.check('the stream leaves nothing behind', async () => {
    await until('no stream is open', async () => !(await f.get('/api/admin/streams')).length, 200000, 2000)
    const left = MB(look().cache.pel)
    must(left < 50, `${left} MB are still in the viewer's cache`)
    return `${left} MB in the viewer's cache`
  })
} finally { await b.close(); await Promise.all([fed.stop(), pel.stop()]) }
process.exit(r.done())
