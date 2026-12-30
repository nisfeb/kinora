// M2 gate: watch a film that exists only on ~fed in a browser signed in to
// ~pel. Needs: fleet up kinora-pair, scripts/deploy.sh fed pel, npm run build
// in client/. M2_SHIPS=0 leaves out the ship restarts.
import { execFileSync } from 'node:child_process'
import { statSync, globSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Gateway, addLibraries, browser, page, playing, seek, shown, p95, report, sleep, until } from './lib.mjs'

const FLEET = process.env.FLEET || join(homedir(), 'software/personal/hoon-development/fleet/fleet')
const PIERS = join(homedir(), 'fleet/piers')
const CAPS = { h264: 5.1, aac: true, opus: true, vp9: true, av1: true, maxHeight: 2160 }
const LIMITS = { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: false, height: null, streams: 4, until: null }
const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel'), b = await browser()
const logSize = s => globSync(join(PIERS, s, '.urb/log/*/data.mdb')).reduce((n, f) => n + statSync(f).size, 0)

function restartShip(s) {
  const pid = execFileSync('pgrep', ['-f', `work --snap-dir ${join(PIERS, s)} `]).toString().trim()
  const king = execFileSync('ps', ['-o', 'ppid=', '-p', pid]).toString().trim()
  process.kill(Number(king), 'SIGTERM')
  return until('the ship stopped', () => { try { process.kill(Number(king), 0); return false } catch { return true } }, 60000)
    .then(() => execFileSync(FLEET, ['up', 'kinora-pair'], { env: { ...process.env, FLEET_WHO: 'kinora-loop' }, stdio: 'ignore' }))
}

try {
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  const f = await fed.owner(), c = await pel.owner()
  await addLibraries(f)
  let items = []
  const by = t => { const i = items.find(x => x.title === t); if (!i) throw new Error(`no item ${t}`); return i }

  await r.check('share, accept, and see the films', async () => {
    await f.del('/api/admin/shares/~pel', { raw: true })
    await until('no share', async () => !(await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'live'))
    await f.put('/api/admin/shares/~pel', { limits: LIMITS, comet: false })
    await until('an invite', async () => (await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited'))
    await c.post('/api/admin/friends/~fed', { accept: true })
    items = await until('items', async () => { const l = await c.get('/api/items?limit=100'); return l.total >= 9 && l.items })
    if (!items.every(i => i.from === '~fed')) throw new Error('an item is not from ~fed')
    if ((await c.get('/api/admin/libraries')).length) throw new Error('~pel has files of its own')
    return `${items.length} titles`
  })
  const watch = async (title) => { const p = await page(b, pel, c); await p.goto(`${pel.url}/#/play/${encodeURIComponent(by(title).ref)}?at=0`); return p }

  await r.check('artwork from the friend', async () => {
    const p = await page(b, pel, c)
    await p.getByText('Harbor Lights').first().waitFor({ timeout: 10000 })
    const n = await until('posters', () => p.evaluate(() => { const l = [...document.images].filter(i => i.src.includes('/api/art/')); return l.length > 3 && l.every(i => i.complete && i.naturalWidth > 0) && l.length }), 20000)
    await p.context().close()
    return `${n} pictures`
  })

  const first = [], seeks = []
  await r.check('20 runs: first frame and seeks', async () => {
    for (let i = 0; i < 20; i++) {
      const p = await page(b, pel, c), t = Date.now(), at = 100 + i * 50
      try {
        await p.goto(`${pel.url}/#/play/${encodeURIComponent(by('Long Road').ref)}?at=${at * 1000}`)
        let s
        await until('first frame', async () => { s = await shown(p); return s && s.ready >= 2 && Math.abs(s.frame - at) < 1.5 && Math.abs(s.time - at) < 1.5 }, 20000, 20)
          .catch(async e => { throw new Error(`run ${i}: ${e.message}: ${JSON.stringify(s)} ${(await p.locator('body').innerText()).slice(0, 200)}`) })
        first.push(Date.now() - t)
        seeks.push(await seek(p, (at + 577) % 1190))
        if (i === 0) await playing(p)
        if (p.errors.length) throw new Error(p.errors[0])
      } finally { await p.context().close() }
    }
    const a = p95(first), z = p95(seeks)
    if (a > 2500 || z > 1500) throw new Error(`p95 first ${a} ms, seek ${z} ms: ${first} / ${seeks}`)
    return `p95 first frame ${a} ms, seek ${z} ms`
  })
  await r.check('every film plays across ships', async () => {
    for (const t of ['Harbor Lights', 'Night Ferry', 'Glass Garden', 'Quiet Storm', 'No Info Here']) {
      const p = await watch(t)
      try { await playing(p); await seek(p, 15); await playing(p) } catch (e) { throw new Error(`${t}: ${e.message}`) } finally { await p.context().close() }
    }
  })

  // through the whole film as fast as it comes, over HTTP
  const whole = async (n0 = 0) => {
    const s = await c.post('/api/play', { ref: by('Long Road').ref, caps: CAPS, at: 0 })
    let bytes = 0
    for (let n = n0; n < s.play.segs.length; n++) {
      const x = await c.get(`/api/play/${s.id}/${n}.m4s`, { raw: true })
      if (x.status !== 200) throw new Error(`segment ${n} of ${s.play.segs.length}: ${x.status}`)
      bytes += (await x.arrayBuffer()).byteLength
      if (n % 5 === 0) await c.post(`/api/play/${s.id}/progress`, { pos: Math.round(n * s.play.duration / s.play.segs.length), state: 'paused' })
    }
    await c.del(`/api/play/${s.id}`)
    return { n: s.play.segs.length, bytes, hours: s.play.duration / 3.6e6 }
  }
  await r.check('event logs grow less than 5 MB an hour', async () => {
    const at = [logSize('fed'), logSize('pel')], w = await whole()
    const mb = [logSize('fed') - at[0], logSize('pel') - at[1]].map(x => x / w.hours / 1e6)
    if (Math.max(...mb) > 5) throw new Error(`${mb.map(x => x.toFixed(1))} MB an hour`)
    return `~fed ${mb[0].toFixed(2)}, ~pel ${mb[1].toFixed(2)} MB an hour, for ${(w.bytes / 1e6).toFixed(0)} MB of film`
  })
  await r.check('a long film in 1-second segments', async () => {
    await fed.stop(); process.env.KINORA_SEG_MS = '1000'; await fed.start()
    try {
      await until('~fed is up', async () => (await f.get('/api/me')).state === 'ok')
      const t = Date.now(), w = await whole()
      if (w.n < 1190) throw new Error(`only ${w.n} segments`)
      return `${w.n} segments in ${Date.now() - t} ms`
    } finally { delete process.env.KINORA_SEG_MS; await fed.stop(); await fed.start(); await until('~fed is up', async () => (await f.get('/api/me')).state === 'ok') }
  })

  // Playing at 100 s, something restarts, and the picture must go on past what was buffered.
  const through = (name, restart) => r.check(`goes on after a restart: ${name}`, async () => {
    const p = await watch('Long Road')
    try {
      await playing(p); await seek(p, 100)
      const t = Date.now()
      await restart()
      const down = Date.now() - t
      await p.evaluate(() => { window.__player.currentTime = 400 }) // nothing there is buffered
      await until('plays at 400 s', async () => { const s = await shown(p); return s && !s.paused && s.time > 401 && Math.abs(s.time - s.frame) < 1.5 }, 90000)
      if (p.errors.length) throw new Error(p.errors[0])
      return `restart took ${down} ms, played again after ${Date.now() - t - down} ms more`
    } finally { await p.context().close() }
  })
  await through('host gateway', async () => { await fed.stop(); await fed.start() })
  await through('host gateway, killed', async () => { await fed.stop('SIGKILL'); await fed.start() })
  await through('viewer gateway', async () => { await pel.stop(); await pel.start() })
  if (process.env.M2_SHIPS !== '0') {
    await through('host ship', () => restartShip('fed'))
    await through('viewer ship', () => restartShip('pel'))
  }

  await r.check('taking the share back stops the film', async () => {
    const p = await watch('Long Road')
    try {
      await playing(p); await seek(p, 300); await sleep(1000)
      const s = await c.post('/api/play', { ref: by('Long Road').ref, caps: CAPS, at: 0 })
      const t = Date.now()
      await f.del('/api/admin/shares/~pel')
      await until('no new segment', async () => (await c.get(`/api/play/${s.id}/150.m4s`, { raw: true })).status >= 400, 5000)
      const cut = Date.now() - t
      await until('the picture stops', () => p.evaluate(() => !window.__player || window.__player.paused || window.__player.ended || !window.__player.currentSrc), 40000)
      const stop = Date.now() - t
      if (stop > 35000) throw new Error(`it stopped after ${stop} ms`)
      const left = await c.get('/api/items?limit=100')
      if (left.total) throw new Error(`${left.total} items are still listed`)
      return `no segment after ${cut} ms, playback stopped after ${stop} ms`
    } finally { await p.context().close() }
  })
} finally { await b.close(); await Promise.all([fed.stop(), pel.stop()]) }
process.exit(r.done())
