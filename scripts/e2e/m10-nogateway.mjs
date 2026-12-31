// M10 gate: no gateway. The ships serve the app, and the Vere with the media
// driver reads the films. Needs: ~/.cache/kinora-e2e/vere.env with KINORA_VERE
// (that Vere) and KINORA_MEDIA (the Movies fixtures), fleet up kinora-pair,
// scripts/deploy.sh fed pel. ~fed has the films and ~pel is the friend.
// LONG=1 also keeps a friend's film open for 5 minutes, past every timer.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { MEDIA, SHIPS, browser, code, playing, report, seek, shown, sleep, until } from './lib.mjs'

const r = report(), b = await browser(), MOVIES = join(MEDIA, 'Movies')
const must = (ok, what) => { if (!ok) throw new Error(what) }
const LONG = process.env.LONG && join(MOVIES, 'Kept Open (2006)/Kept Open (2006).mp4')
const copies = (ship, file) => execFileSync('find', [join(homedir(), 'fleet/piers', ship), '-type', 'f', '-size', statSync(file).size + 'c']).length
const LIMITS = { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: false, height: null, streams: null, until: null }

// A page of a ship's own app, signed in, and the API behind it.
async function open(ship) {
  const url = `http://127.0.0.1:${SHIPS[ship].eyre}`, app = url + '/apps/kinora/'
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } })
  const s = await ctx.request.post(url + '/~/login', { form: { password: code(ship) }, maxRedirects: 0 })
  must(s.status() < 400, `login on ~${ship}: ${s.status()}`)
  const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message))
  await p.goto(app)
  const req = async (method, path, data) => {
    const x = await ctx.request.fetch(app + 'api' + path, { method, headers: { 'X-Kinora': '1' }, data })
    if (!x.ok()) throw new Error(`${method} ${path}: ${x.status()} ${(await x.text()).slice(0, 200)}`)
    return x.json()
  }
  return { url, app, ctx, p, req, get: x => req('GET', x) }
}
const btn = (at, name) => at.getByRole('button', { name, exact: true }).click()
async function watch(s, ref, at = 0) {
  const got = s.p.waitForResponse(x => x.url().endsWith('/api/play') && x.request().method() === 'POST', { timeout: 40000 })
  await s.p.goto(`${s.app}#/play/${encodeURIComponent(ref)}?at=${at}`)
  const x = await got, j = await x.json()
  must(x.ok(), `${x.status()} ${j.message}`)
  return j
}
const stop = async s => { await s.p.goto(s.app + '#/'); await sleep(300); must(!s.p.errors.length, s.p.errors[0]) }

try {
  if (LONG) {
    mkdirSync(join(LONG, '..'), { recursive: true })
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(MOVIES, 'Long Road (2005)/Long Road (2005).mkv'), '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-movflags', '+faststart', LONG])
  }
  for (const s of ['fed', 'pel']) await r.check(`~${s} has no gateway, and a stranger gets nothing`, async () => {
    const { eyre, port } = SHIPS[s], app = `http://127.0.0.1:${eyre}/apps/kinora/`
    must(await fetch(`http://127.0.0.1:${port}/`).then(() => false, () => true), `a gateway runs on ${port}`)
    must((await fetch(app, { redirect: 'manual' })).status === 303, 'the page was given')
    for (const [m, u] of [['GET', 'home'], ['GET', 'admin/folders'], ['POST', 'admin/scan'], ['POST', 'play']])
      must((await fetch(app + 'api/' + u, { method: m, headers: { 'X-Kinora': '1' }, body: m === 'POST' ? '{}' : undefined })).status === 401, u)
  })
  const f = await open('fed'), c = await open('pel')
  for (const l of await f.get('/admin/libraries')) await f.req('DELETE', '/admin/libraries/' + l.lid)

  await r.check('add a library in the app', async () => {
    const p = f.p; await p.goto(f.app + '#/owner/libraries'); await btn(p, 'Add a library')
    const d = p.getByRole('dialog', { name: 'Add a library' }), pick = p.getByRole('dialog', { name: 'Choose a folder' })
    await d.getByLabel('Name').fill('Films'); await btn(d, 'Add a folder')
    await btn(pick, MOVIES.slice(1)); await pick.getByText(MOVIES, { exact: true }).waitFor(); await btn(pick, 'Use this folder')
    await btn(d, 'Add library'); await d.waitFor({ state: 'hidden' })
    await p.locator('[data-scan=idle]').waitFor({ timeout: 60000 })
    await until('the scan', async () => { const s = await f.get('/admin/scan'); return !s.running && s.seen > 5 }, 60000)
    const s = await f.get('/admin/scan')
    must(s.errors.every(e => e.includes('Broken')), s.errors.join('; ')) // one fixture is not a film
    return `${s.seen} files, ${s.errors.length} unreadable`
  })
  const items = (await f.get('/items?limit=100')).items, by = t => items.find(i => i.title === t)?.ref ?? (() => { throw new Error('no ' + t) })()
  await r.check('the films show', async () => {
    await f.p.goto(f.app + '#/'); await f.p.getByText('Quiet Storm').first().waitFor()
    return items.map(i => i.title).sort().join(', ')
  })
  await r.check('the ship holds no copy', async () => {
    for (const t of ['Quiet Storm (2022)/Quiet Storm (2022).mp4', 'Iron Valley (2010)/Iron Valley (2010).mkv'])
      must(!copies('fed', join(MOVIES, t)), `there is a copy of ${t}`)
  })
  await r.check('a film plays as it is, and seeks', async () => {
    const j = await watch(f, by('Quiet Storm')); must(j.mode === 'direct', j.mode)
    await playing(f.p); const ms = [await seek(f.p, 41), await seek(f.p, 5), await seek(f.p, 30)]; await playing(f.p); await stop(f)
    return `seeks ${ms.join(', ')} ms`
  })
  await r.check('it resumes where it stopped', async () => {
    const w = await until('a position', async () => (await f.get('/items/' + by('Quiet Storm'))).watch)
    must(Math.abs(w.pos - 31500) < 4000, JSON.stringify(w)); return `${w.pos} ms`
  })
  await r.check('a film the browser cannot play is converted', async () => {
    const j = await watch(f, by('Iron Valley')); must(j.mode === 'transcode', j.mode)
    await playing(f.p); const ms = [await seek(f.p, 48), await seek(f.p, 6), await seek(f.p, 30)]; await playing(f.p)
    const s = await shown(f.p); await stop(f)
    return `${s.width}x${s.height}, seeks ${ms.join(', ')} ms`
  })
  await r.check('quick seeks do not hold each other up', async () => {
    await watch(f, by('Long Road')); await playing(f.p)
    const ms = []
    for (const at of [660, 264, 1056]) { ms.push(await seek(f.p, at)); await sleep(300) }
    for (const at of [200, 800, 500]) { await f.p.evaluate(x => { window.__player.currentTime = x }, at); await sleep(150) }
    ms.push(await seek(f.p, 1000))
    await playing(f.p); await stop(f)
    must(Math.max(...ms) < 8000, `seeks ${ms.join(', ')} ms`)
    return `seeks ${ms.join(', ')} ms`
  })
  await r.check('pieces asked for together after a seek all come', async () => {
    const j = await f.req('POST', '/play', { ref: by('Long Road'), at: 0, caps: { h264: 5.1, aac: true, maxHeight: 2160 } })
    const get = async n => { const t = Date.now(), x = await f.ctx.request.get(new URL(n + '.m4s', f.url + j.url).href, { timeout: 40000 }); must(x.ok(), `piece ${n}: ${x.status()}`); return Date.now() - t }
    await get(0)
    const ms = []
    for (const n of [60, 100, 30]) ms.push(...await Promise.all([0, 1, 2].map(async i => { await sleep(20 * i); return get(n + i) })))
    await f.req('DELETE', '/play/' + j.id)
    must(Math.max(...ms) < 8000, `${ms.join(', ')} ms`)
    return `${ms.join(', ')} ms`
  })
  await r.check('a smaller picture', async () => {
    const j = await f.req('POST', '/play', { ref: by('Quiet Storm'), at: 0, height: 360, caps: { h264: 5.1, aac: true, maxHeight: 2160 } })
    must(j.mode === 'transcode', j.mode)
    const m = await (await f.ctx.request.get(f.url + j.url)).text(); must(m.includes('#EXTM3U'), m.slice(0, 80))
    await f.req('DELETE', '/play/' + j.id)
    must((await f.ctx.request.get(f.url + j.url)).status() === 404, 'the address still works after the end')
  })

  await r.check('share with a friend', async () => {
    await f.req('PUT', '/admin/shares/~pel', { limits: LIMITS, comet: false })
    await until('the invitation', async () => (await c.get('/admin/friends')).some(x => x.ship === '~fed'))
    if (!(await c.get('/admin/friends')).some(x => x.ship === '~fed' && x.state === 'live')) await c.req('POST', '/admin/friends/~fed', { accept: true })
    await until('the films', async () => (await c.get('/items?limit=100')).items.some(i => i.ref === by('Quiet Storm')))
    await c.p.reload(); await c.p.getByText('Quiet Storm').first().waitFor()
  })
  await r.check('the friend watches from the other ship', async () => {
    const j = await watch(c, by('Quiet Storm')); must(j.mode === 'direct', j.mode)
    await playing(c.p); const ms = [await seek(c.p, 41), await seek(c.p, 5)]; await playing(c.p); await stop(c)
    return `seeks ${ms.join(', ')} ms`
  })
  await r.check('a film the friend cannot play says why', async () => {
    const e = await watch(c, by('Iron Valley')).then(() => { throw new Error('it played') }, e => e)
    must(/^501 .*converted/.test(e.message), e.message); await stop(c)
  })
  await r.check('the limit of streams holds', async () => {
    const share = streams => f.req('PUT', '/admin/shares/~pel', { limits: { ...LIMITS, streams }, comet: false })
    const play = t => c.req('POST', '/play', { ref: by(t), at: 0, caps: { h264: 5.1, aac: true, maxHeight: 2160 } })
    await share(1); const one = await play('Quiet Storm')
    const e = await play('Harbor Lights (720p)').then(() => { throw new Error('a second film played') }, e => e)
    must(/: 403 .*streams/.test(e.message), e.message)
    await c.req('DELETE', '/play/' + one.id)
    const two = await until('the slot', () => play('Harbor Lights (720p)').catch(() => null)); await c.req('DELETE', '/play/' + two.id)
    await share(null)
  })
  if (LONG) await r.check('a friend keeps a film open for 5 minutes', async () => {
    await watch(c, by('Kept Open')); await playing(c.p)
    for (let i = 1; i <= 10; i++) {
      await sleep(30000); await playing(c.p)
      must(!await c.p.getByRole('alertdialog').count(), `it ended after ${i * 30} s`)
      if (!(i % 2)) console.log(`  still playing after ${i / 2} min`)
    }
    const ms = await seek(c.p, 1200); await playing(c.p)
    const had = copies('pel', LONG); await stop(c)
    await until('the friend to let go of the film', () => !copies('pel', LONG))
    return `far seek ${ms} ms, ${had ? 'a file while it played, none after' : 'no whole file at any time'}`
  })
  await r.check('the end of the share stops the film', async () => {
    await watch(c, by('Harbor Lights (720p)')); await playing(c.p)
    await f.req('DELETE', '/admin/shares/~pel')
    await c.p.getByRole('alertdialog').waitFor({ timeout: 60000 }); await stop(c)
    must(await watch(c, by('Quiet Storm')).then(() => false, () => true), 'it still plays')
  })
  // with no films left the ship is quiet, and a gateway can answer again
  for (const l of await f.get('/admin/libraries')) await f.req('DELETE', '/admin/libraries/' + l.lid)
} finally { await b.close(); if (LONG) rmSync(join(LONG, '..'), { recursive: true, force: true }) }
process.exit(r.done())
