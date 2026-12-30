// M7 gate: killed processes and hostile input. Kills ffmpeg, the gateways and
// both ships while a film plays, then sends junk to every HTTP route, to the
// agent over Ames and to the scanner. Needs what the M2 gate needs.
// M7_KILL=0 leaves out the kills.
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync, chmodSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { DATA, Gateway, MEDIA, ROOT, addLibraries, browser, page, playing, report, seek, shown, sleep, thread, until } from './lib.mjs'

const FLEET = process.env.FLEET || join(homedir(), 'software/personal/hoon-development/fleet/fleet')
const PIERS = join(homedir(), 'fleet/piers')
const CAPS = { h264: 5.1, aac: true, opus: true, vp9: true, av1: true, maxHeight: 2160 }
const LIMITS = { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: false, height: null, streams: null, until: null }
const must = (ok, what) => { if (!ok) throw new Error(what) }
const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel'), b = await browser()
const dir = mkdtempSync(join(tmpdir(), 'kinora-m7-'))
const here = pid => { try { process.kill(pid, 0); return true } catch { return false } }
const isUp = async (c, w) => until(`~${w} is up`, async () => (await c.get('/api/me')).state === 'ok', 60000)

// SIGKILL of the ship's king or its worker. The other half must go by itself.
async function killShip(s, half) {
  const serf = Number(execFileSync('pgrep', ['-f', `work --snap-dir ${join(PIERS, s)} `]).toString())
  const king = Number(execFileSync('ps', ['-o', 'ppid=', '-p', serf]).toString())
  process.kill(half === 'king' ? king : serf, 'SIGKILL')
  await until('the ship is gone', () => !here(king) && !here(serf), 60000)
  execFileSync(FLEET, ['up', 'kinora-pair'], { env: { ...process.env, FLEET_WHO: 'kinora-loop' }, stdio: 'ignore' })
}

try {
  const size = s => statSync(join(DATA, `${s}.log`), { throwIfNoEntry: false })?.size ?? 0, from = { fed: size('fed'), pel: size('pel') }
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  const f = await fed.owner(), c = await pel.owner()
  await addLibraries(f)
  await f.del('/api/admin/shares/~pel', { raw: true })
  await until('no share', async () => !(await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'live'))
  await f.put('/api/admin/shares/~pel', { limits: LIMITS, comet: false })
  await until('an invite', async () => (await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited'))
  await c.post('/api/admin/friends/~fed', { accept: true })
  const items = await until('items', async () => { const l = await c.get('/api/items?limit=100'); return l.total >= 9 && l.items })
  const ref = t => items.find(i => i.title === t).ref

  // ---- kills

  if (process.env.M7_KILL !== '0') {
    await r.check('ffmpeg killed again and again: the film is still whole', async () => {
      const s = await c.post('/api/play', { ref: ref('Harbor Lights'), caps: CAPS, height: 360, at: 0 })
      must(s.play.segs.length > 3, 'no segments')
      let killed = 0
      const killer = setInterval(() => {
        const p = spawnSync('pgrep', ['-P', String(fed.proc.pid), 'ffmpeg']).stdout.toString().trim()
        for (const x of p.split('\n').filter(Boolean)) try { process.kill(Number(x), 'SIGKILL'); killed++ } catch { /* it had ended */ }
      }, 40)
      const parts = []
      try {
        for (let n = -1; n < s.play.segs.length; n++) {
          const get = () => c.get(`/api/play/${s.id}/${n < 0 ? 'init.mp4' : `${n}.m4s`}`, { raw: true })
          let x = await get()
          if (killed > 5) clearInterval(killer)
          for (let i = 0; i < 20 && x.status !== 200; i++) { must(x.status === 503, `segment ${n}: ${x.status}`); await sleep(500); if (i > 2) clearInterval(killer); x = await get() }
          must(x.status === 200, `segment ${n}: ${x.status} for good`)
          parts.push(Buffer.from(await x.arrayBuffer()))
        }
      } finally { clearInterval(killer) }
      await c.del(`/api/play/${s.id}`)
      must(killed, 'no ffmpeg was ever killed')
      const file = join(dir, 'whole.mp4'); writeFileSync(file, Buffer.concat(parts))
      const got = Number(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file]).toString().split(/[,\n]/)[0])
      const want = Math.round(s.play.duration * 24 / 1000)
      must(Math.abs(got - want) <= 2, `${got} pictures and not ${want}`)
      return `${killed} kills, ${got} pictures`
    })

    const through = (name, kill) => r.check(`goes on after SIGKILL: ${name}`, async () => {
      const p = await page(b, pel, c); await p.goto(`${pel.url}/#/play/${encodeURIComponent(ref('Long Road'))}?at=0`)
      try {
        await playing(p); await seek(p, 100)
        const t = Date.now(); await kill(); const down = Date.now() - t
        await p.evaluate(() => { window.__player.currentTime = 400 }) // nothing there is buffered
        await until('plays at 400 s', async () => { const s = await shown(p); return s && !s.paused && s.time > 401 && Math.abs(s.time - s.frame) < 1.5 }, 90000)
        must(!p.errors.length, p.errors[0])
        return `down for ${down} ms, played again after ${Date.now() - t - down} ms more`
      } finally { await p.context().close() }
    })
    await through('viewer gateway', async () => { await pel.stop('SIGKILL'); await pel.start() })
    for (const s of ['fed', 'pel']) for (const half of ['king', 'worker']) await through(`~${s}'s ${half}`, () => killShip(s, half))
  }
  await Promise.all([isUp(f, 'fed'), isUp(c, 'pel')])

  // ---- HTTP

  const routes = ['http', 'routes/admin', 'routes/browse', 'routes/play', 'routes/session'].flatMap(x =>
    [...readFileSync(join(ROOT, `gateway/${x}.js`), 'utf8').matchAll(/(?:\[|\br\()'(GET|POST|PUT|DELETE)', '(\/[^']+)'/g)].map(m => [m[1], (x === 'routes/admin' ? '/api/admin' : '') + m[2]]))
  must(routes.length > 45, `only ${routes.length} routes were found`)
  const PARAMS = ['..%2F..%2F..%2Fetc%2Fpasswd', '%00', '%ff', '%E2%80%AE', '__proto__', 'constructor', "'%20OR%201=1--", '~fed:..%2Fx', '-1', '99999999999999999999', 'a'.repeat(3000)]
  const BODIES = ['', '{', '[]', 'null', '0', '"x"', '{"__proto__":{"owner":true}}', '['.repeat(100000), '{"ref":{"a":1},"refs":[{}],"items":{},"limits":[],"name":{},"paths":[1],"pos":"x","caps":7,"pin":[],"code":{}}',
    JSON.stringify({ ref: 'x'.repeat(9e5) }), JSON.stringify({ limits: { age: 1e300, streams: -1, libs: 'x', until: 'never', height: {} }, name: '\u0000', id: 'owner', lid: null, accept: 1 }), Buffer.from([0xff, 0xfe, 0, 1, 2])]
  const QUERY = '?q=%00&limit=-1&offset=1e9&limit=x&sort=__proto__&lib[]=1&w=99999999&name=%F0%9F%8E%AC&path=..%2F..&cursor=%7B'
  const send = async (cookie, method, path, body) => {
    const x = await fetch(fed.url + path, { method, headers: { 'X-Kinora': '1', 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) }, body: method === 'GET' ? undefined : body, signal: AbortSignal.timeout(20000) })
    if (/event-stream/.test(x.headers.get('content-type'))) x.body.cancel().catch(() => {}); else x.text().catch(() => {})
    return x.status
  }
  await f.del('/api/admin/profiles/kid', { raw: true }) // left by an earlier run
  await until('a new child profile', () => f.post('/api/admin/profiles', { id: 'kid', name: 'Kid', limits: { ...LIMITS, age: 7, unrated: false } }))
  const kid = await fed.owner()
  await until('the child profile', () => kid.post('/api/profile', { id: 'kid' }))
  await until('the child', async () => !(await kid.get('/api/me')).owner)

  await r.check(`junk for each of ${routes.length} routes`, async () => {
    const bad = [], seen = {}
    let n = 0
    for (const [who, cookie] of [['nobody', ''], ['junk cookie', 'kinora=' + 'A'.repeat(43)], ['child', kid.cookie], ['owner', f.cookie]]) {
      for (const [method, path] of routes) {
        if (/logout|login|\/api\/pair$/.test(path)) continue // tried below, for they end a session or are counted
        const urls = path.includes(':') ? PARAMS.map(x => path.replace(/:\w+/g, x)) : [path, path + QUERY]
        const tries = method === 'GET' ? urls.map(u => [u]) : urls.flatMap((u, i) => i < 2 ? BODIES.map(y => [u, y]) : [[u, BODIES[(i * 5) % BODIES.length]]])
        for (const [u, y] of tries) {
          const s = await send(cookie, method, u, y).catch(e => `died: ${e.cause?.code ?? e.message}`); n++
          seen[s] = (seen[s] ?? 0) + 1
          if (typeof s !== 'number' || s === 500) bad.push(`${who} ${method} ${u.slice(0, 80)} ${String(y).slice(0, 60)}: ${s}`)
          if ((who === 'nobody' || who === 'junk cookie') && s < 300 && !/^\/api\/(me|pair)/.test(path)) bad.push(`${who} got ${s} from ${method} ${u.slice(0, 80)}`)
          if (who === 'child' && path.startsWith('/api/admin') && s < 400) bad.push(`a child got ${s} from ${method} ${u.slice(0, 80)}`)
        }
      }
    }
    must(!bad.length, `${bad.length} bad answers: ${bad.slice(0, 6).join(' ; ')}`)
    must({}.owner === undefined && fed.proc.exitCode === null, 'the gateway is gone')
    return `${n} requests, ${Object.entries(seen).map(([k, v]) => `${k}: ${v}`).join(', ')}`
  })
  await r.check('broken HTTP on the socket', async () => {
    const raw = (text, ms = 3000) => new Promise(done => {
      let got = ''
      const s = connect(fed.port, '127.0.0.1', () => s.write(text)); s.setTimeout(ms, () => s.destroy())
      s.on('data', d => { got += d.toString('latin1') }); s.on('error', () => {}); s.on('close', () => done(got))
    })
    const H = 'Host: localhost\r\nConnection: close\r\n'
    for (const path of ['/../../../../etc/passwd', '/%2e%2e/%2e%2e/%2e%2e/etc/passwd', '/assets/..%2f..%2f..%2f..%2fetc%2fpasswd', '//etc/passwd', '/..\\..\\etc\\passwd', '/assets/%00.js'])
      must(!/root:x:/.test(await raw(`GET ${path} HTTP/1.1\r\n${H}\r\n`)), `${path} gave the file`)
    for (const text of ['\x00\xff\xfe junk\r\n\r\n', 'GET / HTTP/9.9\r\n\r\n', `GET / HTTP/1.1\r\nHost: evil.example.com\r\n\r\n`, `GET / HTTP/1.1\r\n${H}X: ${'a'.repeat(70000)}\r\n\r\n`, `POST /api/login HTTP/1.1\r\n${H}X-Kinora: 1\r\nContent-Length: -5\r\n\r\n`, `POST /api/login HTTP/1.1\r\n${H}X-Kinora: 1\r\nTransfer-Encoding: chunked\r\n\r\nzzz\r\n`])
      must(!/^HTTP\/1\.1 (2|5)/.test(await raw(text)), `taken: ${JSON.stringify(text.slice(0, 40))}`)
    // connections that never finish their request must not keep others out
    const slow = Array.from({ length: 300 }, () => { const s = connect(fed.port, '127.0.0.1', () => s.write('GET /api/me HTTP/1.1\r\nHost: loc')); s.on('error', () => {}); return s })
    try { await sleep(500); const t = Date.now(); must((await f.get('/api/me')).owner, 'no answer'); must(Date.now() - t < 1000, `slow: ${Date.now() - t} ms`) } finally { slow.forEach(s => s.destroy()) }
  })
  await r.check('wrong codes are counted and cost nothing else', async () => {
    const st = []
    for (let i = 0; i < 25; i++) st.push(await send('', 'POST', '/api/login', JSON.stringify({ code: 'sampel-sampel-sampel-sampel' })))
    must(st.every(s => s >= 400 && s < 500), `${st}`); must(st.includes(429), `never told to wait: ${st}`)
    must((await f.get('/api/me')).owner, 'the owner was thrown out')
  })

  // ---- Ames

  await r.check('junk pokes and watches from a friend', async () => {
    const poke = (mark, noun) => thread('pel', `=/  m  (strand ,vase)  ;<  ~  bind:m  (poke [~fed %kinora] [%${mark} !>(${noun})])  (pure:m !>(%raw-done))`).includes('raw-done')
    const big = '(rap 3 (reap 1.000.000 %a))'
    const junk = ['~', '0', '[%0 ~]', '[%1 %ask 0x61 %art ~ 0x0]', '[%0 %ask [1 2] %close 0x61]', '[%0 %ask 0x61 %nope 0x61]', `[%0 %ask ${big} %close 0x61]`, `[%0 %ask 0x7a7a %open 0x7331 ${big} %play 0x0]`,
      `[%0 %ask 0x7a79 %art (reap 5.000 0x61) 0x0]`, `[%0 %answer 0x61 %& ${big}]`, '[%0 %answer 0x61 %| %nope]', '[%0 %stop 0x61 %nope]', '(reap 100.000 0)']
    for (const j of junk) for (const m of ['kinora-peer', 'kinora-action']) must(!poke(m, j), `${m} took ${j.slice(0, 60)}`)
    for (const m of ['noun', 'json', 'kinora-shelf', 'kinora-update', 'hood-commit', 'nope']) must(!poke(m, '[%0 %ask 0x61 %close 0x61]'), `the mark ${m} was taken`)
    for (const p of ['/', '/shelf', '/shelf/pel', '/shelf/~pel/x', '/gateway/x', '/http-response/x'])
      must(!thread('pel', `=/  m  (strand ,vase)  ;<  ~  bind:m  (watch /m7 [~fed %kinora] ${p === '/' ? '/' : p})  (pure:m !>(%raw-done))`).includes('raw-done'), `${p} may be watched`)
    await sleep(1000) // `thread` blocks this process, so the idle sockets are only now seen to be closed
    must((await f.get('/api/me')).owner && (await c.get('/api/items?limit=100')).total >= 9, 'something was lost')
    const s = await c.post('/api/play', { ref: ref('Night Ferry'), caps: CAPS }); must((await c.get(`/api/play/${s.id}/0.m4s`, { raw: true })).status === 200, 'it does not play any more'); await c.del(`/api/play/${s.id}`)
  })

  // ---- files

  await r.check('a folder of hostile files', async () => {
    const m = join(dir, 'films'), good = join(MEDIA, 'Movies/Long Road (2005)/Long Road (2005).mkv'); mkdirSync(m)
    const put = (name, data) => { mkdirSync(join(m, name.replace(/\.[a-z0-9]+$/i, ''))); const p = join(m, name.replace(/\.[a-z0-9]+$/i, ''), name); if (data === undefined) cpSync(good, p); else writeFileSync(p, data); return p }
    const odd = ['-i evil (2001).mkv', '$(touch pwned) `id` (2002).mkv', '<img src=x onerror=alert(1)> (2003).mkv', 'line\nbreak (2004).mkv', `quote ' " ; -- (2006).mkv`, '\u202Egnp.exe (2007).mkv', '%2e%2e%2f (2008).mkv', 'x'.repeat(240) + '.mkv']
    odd.forEach(n => put(n))
    put('Empty (2010).mkv', ''); put('Text (2011).mp4', 'not a film\n'.repeat(1000)); put('Zeros (2012).mkv', Buffer.alloc(3e6))
    truncateSync(put('Half (2013).mkv'), 9e6); truncateSync(put('Head (2014).mkv'), 700)
    const mess = readFileSync(good); for (let i = 5000; i < mess.length; i += 997) mess[i] ^= 0x5a; put('Mess (2015).mkv', mess)
    put('List (2016).mkv', `#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nfile://${good}\n#EXT-X-ENDLIST\n`)
    put('Concat (2017).mkv', `ffconcat version 1.0\nfile '../-i evil (2001)/-i evil (2001).mkv'\n`)
    const sub = put('Subs (2018).mkv'); writeFileSync(sub.replace('.mkv', '.en.srt'), Buffer.concat([Buffer.from('1\n99:99:99,999 --> -1:0:0,0\n<script>alert(1)</script>\n\n'), Buffer.alloc(1e6, 0xff)]))
    writeFileSync(join(m, 'Subs (2018)', 'movie.nfo'), '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd"><!ENTITY y "&x;&x;">]><movie><title>&x;&y;Subs</title><plot>' + '<b>'.repeat(50000) + '</plot></movie>')
    writeFileSync(join(m, 'Subs (2018)', 'poster.jpg'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1000, 7)]))
    mkdirSync(join(m, 'Links (2019)')); symlinkSync('/etc/passwd', join(m, 'Links (2019)', 'Links (2019).mkv')); symlinkSync('nowhere', join(m, 'Links (2019)', 'Gone (2019).mkv')); symlinkSync('..', join(m, 'Links (2019)', 'up')); symlinkSync('.', join(m, 'self'))
    mkdirSync(join(m, 'Pipe (2020)')); execFileSync('mkfifo', [join(m, 'Pipe (2020)', 'Pipe (2020).mkv')])
    chmodSync(put('Shut (2021).mkv'), 0); mkdirSync(join(m, 'Dir (2022).mkv'))
    execFileSync('bash', ['-c', `mkdir "$1"/$'bad\\xff\\xfe (2023)' && cp "$2" "$1"/$'bad\\xff\\xfe (2023)'/$'bad\\xff\\xfe (2023).mkv'`, '-', m, good])
    mkdirSync(join(m, ...Array(60).fill('deep')), { recursive: true })

    const t = Date.now()
    await f.post('/api/admin/libraries', { name: 'Hostile', kind: 'movie', paths: [m] })
    await until('a free scanner', () => f.post('/api/admin/scan', {}), 180000); await sleep(500)
    await until('the scan ends', async () => !(await f.get('/api/admin/scan')).running, 180000)
    const ms = Date.now() - t
    const lib = (await f.get('/api/libraries')).find(l => l.name === 'Hostile')
    const got = (await until('the items', async () => { const l = await f.get(`/api/items?limit=200&lib=${encodeURIComponent(lib.ref)}`); return l.total && l })).items
    const text = JSON.stringify(got) + JSON.stringify(await Promise.all(got.map(i => f.get(`/api/items/${encodeURIComponent(i.ref)}`))))
    must(!/root:x:|\/bin\/(ba)?sh/.test(text), 'text of /etc/passwd is in the catalog')
    must(!readdirSync(ROOT).includes('pwned') && !readdirSync(m).includes('pwned'), 'a name was run by a shell')
    let ok = 0; const not = []
    for (const i of got) {
      const s = await f.post('/api/play', { ref: i.ref, caps: CAPS, at: 0, height: 144 }, { raw: true }), j = await s.json()
      if (!s.ok) { must(s.status < 500 || s.status === 503, `${i.title}: ${s.status}`); not.push(i.title); continue }
      const x = await f.get(`/api/play/${j.id}/0.m4s`, { raw: true }); must(x.status === 200 || x.status === 503, `${i.title}: ${x.status}`)
      x.status === 200 ? ok++ : not.push(i.title)
      for (const u of j.play.subs.filter(u => u.kind === 'text')) must([200, 503].includes((await f.get(`/api/play/${j.id}/sub/${u.n}.vtt`, { raw: true })).status), 'a bad subtitle file')
      await f.del(`/api/play/${j.id}`)
    }
    must(ok >= odd.length, `only ${ok} play, not: ${not}`)
    must(!got.some(i => /^(List|Concat|Links|Pipe|Text|Empty|Zeros)/.test(i.title)), `listed: ${got.map(i => i.title).filter(t => /^(List|Concat|Links|Pipe|Text|Empty|Zeros)/.test(t))}`)
    const p = await page(b, fed, f); let ran = false; p.on('dialog', d => { ran = true; d.dismiss() })
    await p.goto(`${fed.url}/#/lib/${encodeURIComponent(lib.ref)}`); await sleep(2000); must(!ran && !p.errors.length, `a title ran as code ${p.errors}`); await p.context().close()
    await f.del(`/api/admin/libraries/${lib.lid ?? lib.ref.split(':')[1]}`)
    return `${got.length} listed, ${ok} play, not: ${not.map(x => x.slice(0, 20)).join(', ') || 'none'}, scan ${ms} ms`
  })
  await r.check('no crash and no secret in the logs', async () => {
    for (const g of [fed, pel]) must(g.proc.exitCode === null, `~${g.ship}'s gateway is gone`)
    for (const s of ['fed', 'pel']) {
      const t = readFileSync(join(DATA, `${s}.log`)).subarray(from[s]).toString()
      must(!/uncaught|unhandled|request failed/i.test(t), `${s}.log: ${t.match(/.*(uncaught|unhandled|request failed).*\n.*\n.*/i)?.[0].slice(0, 300)}`)
      must(!/urbauth|kinora=|"?pin"?:|[a-z]{6}-[a-z]{6}-[a-z]{6}-[a-z]{6}/.test(t), `${s}.log has a secret`)
    }
  })
} finally {
  await b.close(); await Promise.all([fed.stop(), pel.stop()])
  spawnSync('chmod', ['-R', 'u+rwX', dir]); rmSync(dir, { recursive: true, force: true })
}
process.exit(r.done())
