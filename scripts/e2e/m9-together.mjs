// Watching together gate: ~fed starts a room and ~pel joins it from another
// ship, each in a browser of its own. The painted frame numbers say how far
// apart they are. Needs what the M2 gate needs. Takes about 12 minutes.
import { Gateway, addLibraries, browser, page, report, shown, sleep, until } from './lib.mjs'

const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel')
const must = (ok, what) => { if (!ok) throw new Error(what) }
const btn = (p, name) => p.getByRole('button', { name, exact: true }).click()
const LIMITS = { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: true, height: null, streams: null, until: null }
const strip = p => p.getByRole('group', { name: 'Watching together' })
// The player hides its controls after a few still seconds.
let nudge = 0
const wake = p => p.mouse.move(200 + nudge++ % 9 * 10, 200)
const note = p => p.locator('.roomnote').innerText()
let b, F, C, last = 'nothing seen'

// How far ~fed is ahead of ~pel, in seconds of picture. Both browsers have the
// same clock, so the time between the two looks is taken out.
const gap = async play => {
  const [x, y] = await Promise.all([shown(F), shown(C)])
  last = JSON.stringify([x, y])
  if (!x || !y || x.ready < 2 || y.ready < 2 || x.paused === play || y.paused === play) return null
  return x.frame - y.frame - (play ? (x.now - y.now) / 1000 : 0)
}
// In step means under 0.5 s in every look for 5 s.
const together = async (what, play = true, ms = 45000) => {
  const t = Date.now(); let run = [], since = 0
  while (Date.now() - t < ms) {
    const g = await gap(play)
    if (g !== null && Math.abs(g) < 0.5) { since ||= Date.now(); run.push(Math.abs(g)); if (Date.now() - since > 5000) return `within ${Math.round(Math.max(...run) * 1000)} ms, after ${((since - t) / 1000).toFixed(1)} s` }
    else { run = []; since = 0 }
    await sleep(250)
  }
  throw new Error(`${what}: not in step, ${last}, notes: ${await note(F)} | ${await note(C)}`)
}
const place = async p => (await shown(p))?.time ?? 0
const near = (p, at) => until(`the place ${at}`, async () => Math.abs(await place(p) - at) < 4, 20000)

try {
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  const f = await fed.owner(), c = await pel.owner()
  await f.del('/api/admin/shares/~pel', { raw: true })
  await addLibraries(f)
  const share = l => f.put('/api/admin/shares/~pel', { limits: { ...LIMITS, ...l }, comet: false })
  const titles = async d => (await d.get('/api/items?limit=200')).items.filter(i => i.ref.startsWith('~fed:'))
  await share({})
  await until('the share', async () => {
    if ((await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited')) await c.post('/api/admin/friends/~fed', { accept: true })
    return (await titles(c)).some(i => i.title === 'Long Road')
  }, 60000)
  const all = await titles(f), ref = t => all.find(i => i.title === t).ref
  b = await browser(); F = await page(b, fed, f); C = await page(b, pel, c)
  const invites = C.getByRole('region', { name: 'Invitations to watch together' })
  // ~fed starts a room from the film's page and gives its id
  const start = async (title, only = false) => {
    await F.goto(`${fed.url}/#/i/${encodeURIComponent(ref(title))}`); await F.locator('.info h1', { hasText: title }).waitFor()
    await btn(F, 'Watch together')
    const d = F.getByRole('dialog', { name: 'Watch together' })
    await d.getByRole('button', { name: '~pel', exact: true }).click(); if (only) await btn(d, 'Only me')
    await d.getByRole('button', { name: 'Start', exact: true }).click(); await strip(F).waitFor()
    return decodeURIComponent(F.url().split('room=')[1])
  }
  const steps = async (p, name) => {
    await p.keyboard.press('k'); await until('both stop', async () => (await gap(false)) !== null, 10000)
    const still = await together(`${name} paused`, false, 15000)
    await p.keyboard.press('k'); return `paused ${still}; playing ${await together(`${name} played`)}`
  }
  const jump = async (p, n) => {
    const at = await place(p) + n * 10
    for (let i = 0; i < n; i++) await p.keyboard.press('l')
    await Promise.all([near(F, at), near(C, at)]); return together('a seek', true, 15000)
  }

  await r.check('a film that is not shared gives no title', async () => {
    await share({ age: 13 }); await until('Quiet Storm goes', async () => !(await titles(c)).some(i => i.title === 'Quiet Storm'))
    await C.goto(pel.url + '/#/'); await C.reload()
    await start('Quiet Storm')
    await invites.getByText('~fed invites you to a film that is not shared with you').waitFor({ timeout: 15000 })
    must(!/Quiet Storm/.test(await C.content()), 'the page has the title')
    must(await invites.getByRole('link').count() === 0, 'there is a way in')
    const rooms = JSON.stringify(await c.get('/api/rooms'))
    must(!rooms.includes('Quiet Storm') && !rooms.includes(ref('Quiet Storm').split(':')[1]), rooms)
    await wake(F); await btn(F, 'End for everybody'); await until('the invitation goes', async () => !(await c.get('/api/rooms')).length)
    await share({}); await until('all is back', async () => (await titles(c)).some(i => i.title === 'Quiet Storm'))
  })
  let id
  await r.check('~pel joins from the invitation and both are in step', async () => {
    id = await start('Long Road')
    await C.getByRole('link', { name: 'Join Long Road' }).click({ timeout: 15000 })
    for (const p of [F, C]) await strip(p).getByText(/~fed.*~pel|~pel.*~fed/).waitFor({ timeout: 15000 })
    return together('the start')
  })
  await r.check('a pause and play by ~fed', () => steps(F, '~fed'))
  await r.check('a pause and play by ~pel', () => steps(C, '~pel'))
  await r.check('a seek by ~fed', () => jump(F, 9))
  await r.check('a seek by ~pel', () => jump(C, 12))
  await r.check('five minutes later they are still in step', async () => {
    const from = await place(F); let worst = 0, off = 0
    for (let i = 0; i < 300; i++) { const g = await gap(true); if (g === null || Math.abs(g) >= 0.5) off++; else worst = Math.max(worst, Math.abs(g)); await sleep(1000) }
    must(await place(F) - from > 285, `the film moved ${await place(F) - from} s`)
    must(!off, `${off} of 300 looks were out of step`)
    return `worst ${Math.round(worst * 1000)} ms; ${await together('the end', true, 6000)}`
  })
  // A room waits for a device that said it has no picture. So ~pel's line
  // chokes first, and its gateway dies while the room waits for it.
  await r.check('~pel drops out: the room waits 15 s, goes on, and ~pel comes back in place', async () => {
    const choke = /\/api\/play\/[^/]+\/\d+\.m4s/, held = []
    await C.route(choke, x => { held.push(x) })
    for (let i = 0; i < 15; i++) await F.keyboard.press('l')
    await until('the room waits', async () => (await note(F)) === 'Waiting for ~pel', 10000, 50)
    const t = Date.now(); await pel.stop()
    const at = await until('a picture at ~fed', async () => { const s = await shown(F); return s && s.ready >= 2 && s.time }, 10000)
    await until('the room goes on', async () => !(await note(F)), 25000, 100)
    const waited = (Date.now() - t) / 1000
    must(waited > 12 && waited < 18, `it waited ${waited} s`); must(await place(F) - at < 2.5, 'the film ran while the room waited')
    await until('~fed plays', async () => { const s = await shown(F); return !s.paused && s.time > at + 5 })
    await until('the seat of ~pel goes', async () => { await wake(F); return !(await strip(F).innerText()).includes('~pel') }, 40000)
    await C.unroute(choke); for (const x of held) await x.abort().catch(() => {})
    await pel.start()
    return `waited ${waited.toFixed(1)} s; back ${await together('coming back', true, 60000)}`
  })
  await r.check('~fed ends the room, and ~pel can go on alone', async () => {
    await wake(F); await btn(F, 'End for everybody'); await C.getByText('The room has ended. You can go on watching.').waitFor({ timeout: 10000 })
    must(!C.url().includes('room='), C.url()); const x = await place(C); await until('~pel plays on', async () => await place(C) > x + 2)
  })
  await r.check('with steering off ~pel cannot pause', async () => {
    await C.goto(pel.url + '/#/'); id = await start('Long Road', true)
    await C.getByRole('link', { name: 'Join Long Road' }).click({ timeout: 15000 }); await together('the start')
    await wake(C); must(await C.getByRole('button', { name: 'Pause', exact: true }).isDisabled(), 'the button works')
    await C.keyboard.press('k'); await C.keyboard.press('l')
    const x = await c.post(`/api/rooms/${id}/beat`, { act: 'pause', wait: false }, { raw: true })
    await sleep(1500); must((await gap(true)) !== null, `it stopped: ${last}`)
    const by = await steps(F, '~fed'); return `the pause gave ${x.status}; ${by}`
  })
  await r.check('revoking the share ends the play and the seat', async () => {
    const t = Date.now(); await f.del('/api/admin/shares/~pel')
    await until('the seat of ~pel goes', async () => { await wake(F); return !(await strip(F).innerText()).includes('~pel') }, 10000)
    await C.getByRole('alert').filter({ hasText: /stopped|shared/ }).first().waitFor({ timeout: 35000 })
    const ended = Date.now() - t; must(!(await c.get('/api/rooms')).length, '~pel still has the room')
    const x = await place(F); await until('~fed plays on', async () => await place(F) > x + 2)
    return `${(ended / 1000).toFixed(1)} s`
  })
  await r.check('nothing is left open and no page had an error', async () => {
    await wake(F); await btn(F, 'End for everybody'); await C.goto('about:blank'); await F.goto('about:blank')
    await until('no stream', async () => !(await f.get('/api/admin/streams')).length, 20000)
    must(!(await f.get('/api/rooms')).length, 'a room is left'); must(!C.errors.length && !F.errors.length, [...C.errors, ...F.errors].join('; '))
  })
} catch (e) { await r.check('the gate itself', () => { throw e }) } finally {
  await b?.close(); await Promise.all([fed.stop(), pel.stop()])
}
process.exit(r.done())
