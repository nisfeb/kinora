// Helpers for the end-to-end gates: real ships (fleet set kinora-pair), real
// gateways, a real browser. Playwright comes from client/node_modules.
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync, openSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
export const MEDIA = process.env.KINORA_FIXTURES || join(homedir(), '.cache/kinora-fixtures')
export const DATA = join(homedir(), '.cache/kinora-e2e')
export const SHIPS = { fed: { eyre: 8180, port: 8480 }, pel: { eyre: 8181, port: 8481 }, dur: { eyre: 8175, port: 8482 } }
const VERE = process.env.VERE || join(homedir(), 'software/vere-v4.6-mdnsfix-linux-x86_64')
export const sleep = ms => new Promise(r => setTimeout(r, ms))

// Runs a strand on a test ship over conn.sock and returns what it printed.
// strandio is in scope. The text must have no single quotes: see `cord`.
export function thread(ship, hoon) {
  return execFileSync('bash', ['-c',
    `printf '%s\\n' "$1" | "$2" eval --jam -n 2>/dev/null | socat -T 300 -,ignoreeof UNIX-CONNECT:"$3/.urb/conn.sock" | "$2" eval --cue -n 2>/dev/null | tail -1`,
    '-', `[0 %fyrd [%base %khan-eval %noun [%ted-eval '${hoon}']]]`, VERE, join(homedir(), 'fleet/piers', ship)]).toString()
}
// A cord as a hex atom, so no quoting is needed.
export const cord = s => s ? '0x' + Buffer.from(s).reverse().toString('hex').replace(/^0+/, '').replace(/\B(?=(.{4})+$)/g, '.') : '0'
// The test ship's +code. Never printed.
export function code(ship) {
  const m = thread(ship, '=/  m  (strand ,vase)  ;<  =bowl  bind:m  get-bowl  ;<  c=@p  bind:m  (scry @p [%j %code (scot %p our.bowl) ~])  (pure:m !>((scot %p c)))').match(/~([a-z]{6}(-[a-z]{6}){3})/)
  if (!m) throw new Error(`~${ship} did not answer`)
  return m[1]
}

export class Gateway {
  constructor(ship) { this.ship = ship; Object.assign(this, SHIPS[ship]); this.url = `http://127.0.0.1:${this.port}`; this.data = join(DATA, ship) }
  async start({ fresh = false } = {}) {
    if (fresh) rmSync(this.data, { recursive: true, force: true })
    mkdirSync(this.data, { recursive: true, mode: 0o700 })
    const cfg = join(DATA, `${this.ship}.json`)
    writeFileSync(cfg, JSON.stringify({ ship: `http://127.0.0.1:${this.eyre}`, port: this.port, host: '127.0.0.1', data: this.data, tmdbKey: '' }), { mode: 0o600 })
    const log = openSync(join(DATA, `${this.ship}.log`), 'a')
    this.proc = spawn(process.execPath, [join(ROOT, 'gateway/main.js'), cfg], { stdio: ['ignore', log, log] })
    for (let i = 0; i < 100; i++) {
      if (this.proc.exitCode !== null) throw new Error(`gateway ${this.ship} exited, see ${DATA}/${this.ship}.log`)
      try { await fetch(this.url + '/api/me'); return this } catch { await sleep(100) }
    }
    throw new Error(`gateway ${this.ship} did not start`)
  }
  async stop(sig = 'SIGTERM') {
    if (!this.proc || this.proc.exitCode !== null) return
    const gone = new Promise(r => this.proc.once('exit', r)); this.proc.kill(sig); await gone
  }
  // An API client with its own cookie. Throws on an error unless raw.
  client() {
    const gw = this
    const c = {
      cookie: '',
      async req(method, path, body, { raw = false } = {}) {
        const h = { 'X-Kinora': '1' }
        if (c.cookie) h.Cookie = c.cookie
        if (body !== undefined) h['Content-Type'] = 'application/json'
        const r = await fetch(gw.url + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
        const set = r.headers.getSetCookie().find(x => x.startsWith('kinora='))
        if (set) c.cookie = set.split(';')[0]
        if (raw) return r
        const text = await r.text()
        if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`)
        return text ? JSON.parse(text) : null
      },
      get: (p, o) => c.req('GET', p, undefined, o),
      post: (p, b = {}, o) => c.req('POST', p, b, o),
      put: (p, b = {}, o) => c.req('PUT', p, b, o),
      del: (p, o) => c.req('DELETE', p, undefined, o),
    }
    return c
  }
  async owner() {
    const c = this.client()
    await c.post('/api/login', { code: code(this.ship), name: 'e2e' })
    let me
    await until('owner', async () => { me = await c.get('/api/me'); return me.state === 'ok' && me.owner }, 15000).catch(e => { throw new Error(`${e.message}: ${JSON.stringify(me)}`) })
    return c
  }
}

export async function until(what, f, ms = 30000, every = 250) {
  const t = Date.now(); let last
  while (Date.now() - t < ms) {
    try { const v = await f(); if (v) return v } catch (e) { last = e }
    await sleep(every)
  }
  throw new Error(`timed out: ${what}${last ? ` (${last.message})` : ''}`)
}

// The fixture libraries on a gateway, scanned.
export async function addLibraries(c) {
  const have = await c.get('/api/admin/libraries')
  for (const [name, kind, dir] of [['Movies', 'movie', 'Movies'], ['TV', 'show', 'TV']])
    if (!have.some(l => l.name === name && l.paths.length)) await c.post('/api/admin/libraries', { name, kind, paths: [join(MEDIA, dir)] })
  await until('a free scanner', () => c.post('/api/admin/scan', {}), 120000) // a new library is scanned at once
  await sleep(500)
  await until('scan', async () => !(await c.get('/api/admin/scan')).running, 120000)
  return until('items', async () => { const r = await c.get('/api/items?limit=100'); return r.total >= 9 && r.items })
}

export async function browser() {
  const { chromium } = createRequire(join(ROOT, 'client/package.json'))('playwright')
  return chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
}
// A page signed in with an API client's cookie.
export async function page(b, gw, c, viewport = { width: 1280, height: 720 }) {
  const ctx = await b.newContext({ viewport })
  const [name, value] = c.cookie.split(/=(.*)/s)
  await ctx.addCookies([{ name, value, url: gw.url, httpOnly: true, sameSite: 'Strict' }])
  const p = await ctx.newPage()
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message))
  await p.goto(gw.url + '/')
  return p
}

// What the video element shows: its time, and the frame number painted into
// the fixture (16 squares along the top, bit 15 at the left, 24 fps).
export const shown = p => p.evaluate(() => {
  const v = window.__player
  if (!v || !v.videoWidth) return null
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight
  const g = c.getContext('2d'); g.drawImage(v, 0, 0)
  let n = 0
  for (let i = 0; i < 16; i++) {
    const d = g.getImageData(Math.floor((i + 0.5) * c.width / 16), Math.floor(c.width / 32), 1, 1).data
    n = n * 2 + (0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2] > 128 ? 1 : 0)
  }
  return { now: Date.now(), time: v.currentTime, frame: n / 24, paused: v.paused, ready: v.readyState, width: c.width, height: c.height, error: v.error && v.error.message }
})
// Playing at about `at` seconds: the clock and the picture agree and both move.
export async function playing(p, at = null, ms = 20000) {
  const a = await until(`frame at ${at}`, async () => {
    const s = await shown(p)
    return s && s.ready >= 2 && !s.paused && s.time > 0.05 && Math.abs(s.frame - s.time) < 1 && (at === null || Math.abs(s.time - at) < 1 + (s.time > at ? 2 : 0)) && s
  }, ms, 30).catch(async e => { throw new Error(`${e.message}: ${JSON.stringify(await shown(p))} ${(await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`) })
  const z = await until('time moves', async () => { const s = await shown(p); return s && s.time > a.time + 0.7 && s.frame > a.frame + 0.5 && s }, 10000, 100)
  if (Math.abs(z.frame - z.time) > 1) throw new Error(`picture ${z.frame} and clock ${z.time} disagree`)
  return a
}
// Seeks and returns the milliseconds until the right picture is on screen.
export async function seek(p, at) {
  const t = Date.now()
  await p.evaluate(x => { window.__player.currentTime = x }, at)
  await until(`seek to ${at}`, async () => { const s = await shown(p); return s && s.ready >= 2 && Math.abs(s.time - at) < 1.5 && Math.abs(s.frame - at) < 1.5 }, 20000, 20)
  return Date.now() - t
}
export const p95 = xs => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]

export function report() {
  const rows = []
  return {
    async check(name, f) {
      const t = Date.now()
      try { const v = await f(); rows.push([true, name]); console.log(`ok    ${name}${v === undefined ? '' : `: ${v}`} (${Date.now() - t} ms)`); return v }
      catch (e) { rows.push([false, name]); console.log(`FAIL  ${name}: ${e.message.split('\n')[0]} ${/waiting for .*/.exec(e.message)?.[0] ?? ''}`) }
    },
    done() { const bad = rows.filter(r => !r[0]).length; console.log(`${rows.length - bad} of ${rows.length} passed`); return bad ? 1 : 0 },
  }
}
// What the fixture's sound says over `secs` seconds: how far its blip at each
// whole second is from the player's clock, and which tone it plays (Hz).
export const sound = (p, secs = 3) => p.evaluate(async secs => {
  const v = window.__player, ac = window.__ac ??= new AudioContext()
  await ac.resume()
  if (!v.__an) { v.__an = ac.createAnalyser(); v.__an.fftSize = 1024; ac.createMediaElementSource(v).connect(v.__an); v.__an.connect(ac.destination) }
  const buf = new Float32Array(1024), power = hz => {
    let a = 0, b = 0
    for (let i = 0; i < 1024; i++) { const w = 2 * Math.PI * hz * i / ac.sampleRate; a += buf[i] * Math.cos(w); b += buf[i] * Math.sin(w) }
    return Math.hypot(a, b) / 512
  }
  const off = [], tone = { 220: 0, 330: 0 }; let on = true
  for (const end = performance.now() + secs * 1000; performance.now() < end;) {
    await new Promise(r => setTimeout(r, 4))
    v.__an.getFloatTimeDomainData(buf)
    const t = v.currentTime, blip = power(1000) > 0.15
    if (blip && !on) off.push(t - Math.round(t))
    if (!blip && power(1000) < 0.01) for (const hz in tone) tone[hz] += power(+hz)
    on = blip
  }
  off.sort((a, b) => a - b)
  return { blips: off.length, off: off.length ? off[off.length >> 1] : null, tone: tone[220] + tone[330] < 0.01 ? null : tone[220] > tone[330] ? 220 : 330 }
}, secs)
