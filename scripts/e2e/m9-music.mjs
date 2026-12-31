// Music gate: a Music library on ~fed, played at home and from ~pel in a real
// browser. Every fixture track has a tone of its own, so a wrong track or a
// wrong place is heard. Needs what the M2 gate needs.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Gateway, MEDIA, addLibraries, browser, page, playing, report, sleep, until } from './lib.mjs'

const TONES = { 'First Light': 262, 'Long Shadow': 294, 'Second Wind': 330, 'Last Tide': 349, Dust: 392, Wind: 440, Rain: 494, Stars: 523, Tide: 587, Gull: 659, Buoy: 698, Untagged: 784 }
const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel'), dir = mkdtempSync(join(tmpdir(), 'kinora-m9-'))
const must = (ok, what) => { if (!ok) throw new Error(what) }
const btn = (p, name) => p.getByRole('button', { name, exact: true }).click()
// Save waits for the answer to who sees more, because a save before it asks first. A change that lets someone see more asks once more.
const saveEdit = async (page, d) => {
  await d.getByText(/No profile or friend sees more|will see \d+ more|will no longer see/).first().waitFor()
  await d.getByRole('button', { name: 'Save', exact: true }).click()
  const sure = page.getByRole('alertdialog', { name: 'This lets people see more' })
  await sure.waitFor({ timeout: 1500 }).then(() => sure.getByRole('button', { name: 'Save and let them see it' }).click(), () => {})
  await d.waitFor({ state: 'hidden' })
}
const now = p => p.locator('.mbar .mt b').innerText()
const at = p => p.evaluate(() => { const a = document.querySelector('audio'); return a && !a.paused ? a.currentTime : 0 })

// The tone in the speaker now, and how far its blip is from the player's clock.
const hear = (p, secs = 2.2) => p.evaluate(async ([secs, tones]) => {
  const el = document.querySelector('audio'), ac = window.__mac ??= new AudioContext()
  await ac.resume()
  if (!el.__an) { el.__an = ac.createAnalyser(); el.__an.fftSize = 4096; ac.createMediaElementSource(el).connect(el.__an); el.__an.connect(ac.destination) }
  const all = new Float32Array(4096), power = (buf, hz) => {
    let a = 0, b = 0
    for (let i = 0; i < buf.length; i++) { const w = 2 * Math.PI * hz * i / ac.sampleRate; a += buf[i] * Math.cos(w); b += buf[i] * Math.sin(w) }
    return Math.hypot(a, b) / buf.length * 2
  }
  const sum = tones.map(() => 0), off = []; let on = true
  for (const end = performance.now() + secs * 1000; performance.now() < end;) {
    await new Promise(f => setTimeout(f, 5))
    el.__an.getFloatTimeDomainData(all)
    const t = el.currentTime, blip = power(all.subarray(3072), 1000) > 0.15
    if (blip && !on) off.push(t - Math.round(t))
    if (power(all, 1000) < 0.01) tones.forEach((hz, i) => { sum[i] += power(all, hz) })
    on = blip
  }
  off.sort((a, b) => a - b)
  const top = Math.max(...sum)
  return { tone: top < 0.05 ? null : tones[sum.indexOf(top)], off: off.length ? off[off.length >> 1] : null, time: el.currentTime }
}, [secs, Object.values(TONES)])
const plays = async (p, title) => {
  await until(`${title} plays`, async () => (await now(p)) === title && (await at(p)) > 0.3)
  const h = await hear(p)
  must(h.tone === TONES[title], `${title} sounds like ${h.tone} Hz, not ${TONES[title]}`)
  must(h.off !== null && Math.abs(h.off) < 0.12, `${title} is ${h.off} s off its clock`)
  return h
}
let b, f
try {
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  f = await fed.owner(); const c = await pel.owner()
  await f.del('/api/admin/shares/~pel', { raw: true })
  await addLibraries(f)
  const list = async (d, q) => (await d.get(`/api/items?limit=200&${q}`)).items
  const of = async (d, kind, title) => (await list(d, `kind=${kind}`)).find(i => i.title === title && i.ref.startsWith('~fed:'))
  const limits = { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: true, height: null, streams: 1, until: null }
  const share = l => f.put('/api/admin/shares/~pel', { limits: { ...limits, ...l }, comet: false })
  b = await browser()
  const F = await page(b, fed, f)
  const open = async (p, gw, card) => { await p.goto(`${gw.url}/#/i/${encodeURIComponent(card.ref)}`); await p.locator('.info h1', { hasText: card.title }).waitFor() }
  const every = async (p, gw, d) => {
    const out = []
    for (const title in TONES) {
      const t = await of(d, 'track', title); must(t, `no track ${title}`)
      await open(p, gw, t); await p.locator('.info').getByRole('button', { name: 'Play', exact: true }).click()
      out.push(`${title} ${Math.round((await plays(p, title)).off * 1000)}`)
    }
    return `ms off the clock: ${out.join(', ')}`
  }

  await r.check('a music library is added and scanned into artists, albums and tracks', async () => {
    for (const l of await f.get('/api/admin/libraries')) if (l.kind === 'music') await f.del(`/api/admin/libraries/${l.lid}`)
    await F.goto(`${fed.url}/#/owner/libraries`); await btn(F, 'Add a library')
    const d = F.getByRole('dialog', { name: 'Add a library' }), pick = F.getByRole('dialog', { name: 'Choose a folder' })
    await d.getByLabel('Name').fill('Songs'); await d.getByRole('radio', { name: 'Music', exact: true }).click(); await btn(d, 'Add a folder')
    cpSync(join(MEDIA, 'Music'), join(dir, 'Music'), { recursive: true }) // the picker leaves out dot folders, and the fixtures are in one
    for (const x of join(dir, 'Music').split('/').filter(Boolean)) await pick.getByRole('button', { name: x, exact: true }).click()
    await btn(pick, 'Use this folder'); await btn(d, 'Add library'); await d.waitFor({ state: 'hidden' })
    await until('12 tracks', async () => (await list(f, 'kind=track')).length === 12, 60000)
    const albums = (await list(f, 'kind=album')).map(a => a.title).sort().join()
    must(albums === 'Glass Meridian,Harbor Mix,Salt Roads,Unknown Album', albums)
    for (const t of ['Glass Meridian', 'Salt Roads']) {
      const a = await of(f, 'album', t); must(a.art?.poster, `${t} has no cover`)
      await open(F, fed, a); await until('the cover', () => F.locator('.info .poster img').evaluate(i => i.complete && i.naturalWidth > 0))
    }
  })
  await r.check('at home every format plays, with the right sound at the right time', () => every(F, fed, f))
  await share({}); await until('the share', async () => {
    if ((await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited')) await c.post('/api/admin/friends/~fed', { accept: true })
    return (await list(c, 'kind=track')).length === 12
  }, 60000)
  const C = await page(b, pel, c)
  await r.check('from the friend every format plays over one stream', () => every(C, pel, c))
  await r.check('an album runs on by itself, and music goes on while browsing', async () => {
    await open(C, pel, await of(c, 'album', 'Glass Meridian')); await C.locator('.info').getByRole('button', { name: 'Play', exact: true }).click()
    await plays(C, 'First Light')
    await C.locator('.top nav a', { hasText: 'Movies' }).first().click(); await C.locator('.grid .card').first().waitFor()
    for (const t of ['Long Shadow', 'Second Wind', 'Last Tide']) {
      await C.evaluate(() => { document.querySelector('audio').currentTime = 20 })
      await until('the place', async () => (await at(C)) > 20.2); must((await hear(C, 1.5)).tone !== null, 'silence after a seek')
      await plays(C, t)
    }
  })
  await r.check('a film stops the music and gets the one stream', async () => {
    const film = (await list(c, 'limit=200')).find(i => i.title === 'Harbor Lights' && i.ref.startsWith('~fed:'))
    await open(C, pel, film); await C.getByRole('link', { name: /^(Play|Resume)/ }).first().click(); await playing(C)
    must(!(await at(C)), 'the music plays on'); await C.goBack()
    await until('no stream', async () => !(await f.get('/api/admin/streams')).length, 20000)
  })
  await r.check('an age limit hides music, and a rating on the album opens it', async () => {
    const names = async () => (await list(c, 'kind=album')).map(a => a.title).sort().join()
    await share({ age: 13, unrated: false }); await until('all hidden', async () => (await names()) === '')
    await open(F, fed, await of(f, 'album', 'Glass Meridian')); await btn(F, 'Edit details')
    const d = F.getByRole('dialog'); await d.getByLabel('Age rating', { exact: true }).fill('G'); await saveEdit(F, d)
    await until('one album', async () => (await names()) === 'Glass Meridian')
    must((await list(c, 'kind=track')).length === 4, 'its tracks did not come along')
    await share({}); await until('all again', async () => (await names()).split(',').length === 4)
  })
  await r.check('a friend downloads a track as one whole file', async () => {
    await open(C, pel, await of(c, 'track', 'Gull'))
    const [d] = await Promise.all([C.waitForEvent('download'), C.getByRole('link', { name: 'Download' }).click()]); const to = join(dir, 'got.m4a'); await d.saveAs(to)
    const { format } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_format', to]))
    must(Math.abs(format.duration - 24) < 0.2, `it lasts ${format.duration} s`); execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', to, '-f', 'null', '-'])
    return d.suggestedFilename()
  })
  await r.check('nothing is left open and no page had an error', async () => {
    await C.goto('about:blank'); await F.goto('about:blank'); await sleep(500)
    await until('no stream', async () => !(await f.get('/api/admin/streams')).length, 20000)
    must(!C.errors.length && !F.errors.length, [...C.errors, ...F.errors].join('; '))
  })
} catch (e) { await r.check('the gate itself', () => { throw e }) } finally {
  for (const l of await f?.get('/api/admin/libraries').catch(() => []) ?? []) if (l.kind === 'music') await f.del(`/api/admin/libraries/${l.lid}`).catch(() => {}) // the next gates know the catalog by heart
  await b?.close(); await Promise.all([fed.stop(), pel.stop()]); rmSync(dir, { recursive: true, force: true })
}
process.exit(r.done())
