// M3 gate: who may see what, over HTTP and over Ames. ~fed has the films. A
// managed profile on ~fed and the friend ~pel each get the same table of
// limits, and every item is asked for one by one. Then every route is tried
// with items that must stay hidden. Needs what the M2 gate needs.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../../gateway/db.js'
import { Ship } from '../../gateway/ship.js'
import { Gateway, addLibraries, code, cord, report, sleep, thread, until } from './lib.mjs'

const CAPS = { h264: 5.1, aac: true, opus: true, vp9: true, av1: true, maxHeight: 2160 }
const OPEN = { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: true, height: null, streams: null, until: null }
const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel')
const same = (a, b) => a.size === b.size && [...a].every(x => b.has(x))
const must = (ok, what) => { if (!ok) throw new Error(what) }
const NONE = { title: null, sort: null, year: null, rating: null, labels: null, summary: null, genres: null, collections: null }

// What each item is, written by hand from fixtures/make.sh and EDITS below:
// [library, lowest age that may see it, is it unrated, labels, its show]
const EDITS = { 'Low Tide': { rating: 'NR' }, 'The Big Wave': { rating: 'TV-14', labels: ['scary'] }, 'Low Harbor 1': { rating: 'TV-G' } }
const FACTS = {
  'Harbor Lights': ['movies', 10, false, []], 'Iron Valley': ['movies', 17, false, []], 'Paper Moons': ['movies', 0, false, []],
  'Night Ferry': ['movies', 13, false, ['mystery']], 'Glass Garden': ['movies', 0, true, []], 'Quiet Storm': ['movies', 18, false, ['horror']],
  'Long Road': ['movies', 10, false, []], 'No Info Here': ['movies', 0, true, []],
  'Tide Pool': ['tv', 7, false, ['kids']], 'Pip Wakes Up': ['tv', 7, false, ['kids'], 'Tide Pool'],
  'The Big Wave': ['tv', 14, false, ['kids', 'scary'], 'Tide Pool'], 'Low Tide': ['tv', 7, true, ['kids'], 'Tide Pool'],
  'Tide Pool S1': ['tv', 7, false, ['kids'], 'Tide Pool'], 'Tide Pool S2': ['tv', 7, false, ['kids'], 'Tide Pool'],
  'The Big Wave again': ['tv', 7, false, ['kids'], 'Tide Pool'], 'Tide Pool 2x2': ['tv', 7, false, ['kids'], 'Tide Pool'],
  'Low Harbor S1': ['tv', 17, false, [], 'Low Harbor'],
  'Low Harbor': ['tv', 17, false, []], 'Low Harbor 1': ['tv', 0, false, [], 'Low Harbor'], 'Low Harbor 2': ['tv', 17, false, [], 'Low Harbor'],
}
const TABLE = [
  ['no limits', {}],
  ...[0, 7, 9, 10, 13, 14, 16, 17, 18].flatMap(age => [[`age ${age}`, { age, unrated: false }], [`age ${age} and unrated`, { age, unrated: true }]]),
  ['films only', { libs: ['movies'] }], ['series only, age 7', { libs: ['tv'], age: 7, unrated: false }], ['no library', { libs: [] }],
  ['one film', { libs: [], items: ['Night Ferry'] }], ['one film, too old', { libs: [], items: ['Quiet Storm'], age: 13 }],
  ['one series', { libs: [], items: ['Tide Pool'] }], ['one series, rated only', { libs: [], items: ['Tide Pool'], age: 10, unrated: false }],
  ['one episode', { libs: [], items: ['Low Harbor 2'] }], ['films and an episode', { libs: ['movies'], items: ['Pip Wakes Up'], age: 10, unrated: false }],
  ['block horror', { block: ['horror'] }], ['block kids', { block: ['kids'] }], ['allow kids', { allow: ['kids'] }],
  ['allow kids, block scary', { allow: ['kids'], block: ['scary'] }], ['allow two, age 13', { allow: ['kids', 'horror', 'mystery'], age: 13, unrated: false }],
  ['over yesterday', { until: Date.now() - 86400000 }], ['over tomorrow', { until: Date.now() + 86400000, age: 10 }],
]
const expected = l => new Set(Object.entries(FACTS).filter(([t, [lib, age, unrated, labels, show]]) =>
  !(l.until && l.until < Date.now())
  && (!l.libs || l.libs.includes(lib) || l.items?.includes(t) || (show && l.items?.includes(show)))
  && (!l.allow?.length || l.allow.some(x => labels.includes(x))) && !l.block?.some(x => labels.includes(x))
  && (l.age == null || (age <= l.age && (!unrated || l.unrated !== false)))).map(([t]) => t))

const dir = mkdtempSync(join(tmpdir(), 'kinora-m3-')), spy = {}
try {
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  const f = await fed.owner(), c = await pel.owner()
  await addLibraries(f)
  // our own sessions on both ships: ~fed's to see what reaches its gateway
  for (const s of ['fed', 'pel']) {
    spy[s] = new Ship({ url: `http://127.0.0.1:${{ fed: 8180, pel: 8181 }[s]}`, db: openDb(join(dir, s)) })
    await spy[s].login(code(s))
  }
  const ref = {}, name = {}
  const catalog = (await spy.fed.scry('/catalog')).items
  const up = i => catalog.find(x => x.id === i.parent)
  for (const i of catalog) {
    const t = i.kind === 'season' ? `${up(i).title} S${i.index}`
      : i.kind !== 'episode' ? i.title
      : up(up(i)).title === 'Low Harbor' ? `Low Harbor ${i.index}`
      : up(i).index === 2 && i.index === 2 ? 'Tide Pool 2x2'
      : up(i).index === 1 && i.index === 3 ? 'The Big Wave again' : i.title
    must(FACTS[t] && !ref[t], `${t} is not in the table, or is there twice`)
    ref[t] = `~fed:${i.id}`; name[ref[t]] = t
  }
  for (const t in FACTS) must(ref[t], `the fixtures have no ${t}`)
  const iid = t => ref[t].slice(5)
  for (const [t, e] of Object.entries(EDITS)) await f.put(`/api/admin/items/${iid(t)}`, e)
  const real = l => ({ ...OPEN, ...l, libs: l.libs ? l.libs.map(x => `~fed:${x}`) : null, items: (l.items ?? []).map(t => ref[t]) })
  const hidden = l => { const e = expected(l); return Object.keys(FACTS).filter(t => !e.has(t)) }

  const paired = async (gw, owner, profiles) => {
    const d = gw.client(), { code, poll } = await d.post('/api/pair', { name: 'tablet' })
    must((await d.get(`/api/pair/${poll}`)).state === 'waiting', 'a device was let in before it was approved')
    must((await d.get('/api/home', { raw: true })).status === 401, 'a waiting device can browse')
    await until('the profiles', async () => { const have = (await owner.get('/api/admin/profiles')).map(p => p.id); return profiles.every(p => have.includes(p)) }, 5000, 50)
    await owner.post('/api/admin/pair', { code, name: 'tablet', profiles })
    must((await d.get(`/api/pair/${poll}`)).state === 'ok', 'pairing')
    const again = gw.client() // an answer that was lost is given once more: the same device, never a second one
    must((await again.get(`/api/pair/${poll}`)).state === 'ok' && again.cookie === d.cookie, 'a pairing secret made a second device')
    must((await owner.post('/api/admin/pair', { code, name: 'tablet', profiles }, { raw: true })).status === 404, 'a pairing code worked twice')
    return d
  }
  // Everything the client can see, one item at a time, and what play says of the rest
  const sees = async d => new Set((await Promise.all(Object.entries(ref).map(async ([t, x]) => {
    const s = (await d.get(`/api/items/${x}`, { raw: true })).status
    if (s !== 200 && s !== 404) throw new Error(`${t}: ${s}`)
    return s === 200 && t
  }))).filter(Boolean))
  const table = async (d, set) => {
    let n = 0
    for (const [what, l] of TABLE) {
      const want = expected(l)
      await set(real(l))
      let got
      await until(what, async () => same(got = await sees(d), want), 15000, 100)
        .catch(() => { throw new Error(`${what}: too many: ${[...got].filter(t => !want.has(t)).join(', ') || 'none'}; missing: ${[...want].filter(t => !got.has(t)).join(', ') || 'none'}`) })
      const list = new Set((await d.get('/api/items?limit=200')).items.map(i => name[i.ref]).filter(Boolean))
      must(same(list, new Set([...want].filter(t => !FACTS[t][4]))), `${what}: the list says ${[...list]}`)
      for (const t of hidden(l)) {
        const s = (await d.post('/api/play', { ref: ref[t], caps: CAPS }, { raw: true })).status
        must(s === 404, `${what}: play ${t} says ${s}`)
      }
      n += Object.keys(FACTS).length
    }
    return `${TABLE.length} sets of limits, ${n} answers`
  }

  for (const p of ['kid', 'teen']) await f.del(`/api/admin/profiles/${p}`, { raw: true })
  await until('a new profile', () => f.post('/api/admin/profiles', { id: 'kid', name: 'Kid', limits: real({}) }))
  await until('a second profile', () => f.post('/api/admin/profiles', { id: 'teen', name: 'Teen', limits: real({}) }))
  const kid = await r.check('a device is paired by the owner and gets only its profiles', async () => {
    const d = await paired(fed, f, ['kid'])
    must((await d.get('/api/me')).profiles.map(p => p.id).join() === 'kid', 'it is told of other profiles')
    for (const id of ['teen', 'owner', 'nobody']) must((await d.post('/api/profile', { id }, { raw: true })).status === 403, `it can become ${id}`)
    await d.post('/api/profile', { id: 'kid' })
    return Object.assign(d, { toString: () => 'paired' })
  })
  await r.check('the table for a managed profile', () => table(kid, limits => f.put('/api/admin/profiles/kid', { limits })))

  await f.del('/api/admin/shares/~pel', { raw: true })
  await until('no share', async () => !(await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'live'))
  const share = limits => f.put('/api/admin/shares/~pel', { limits, comet: false })
  // A share that ended has to be accepted again.
  const renew = async limits => {
    await share(limits)
    if (limits.until && limits.until < Date.now()) return
    await until('the friend has it', async () => {
      const s = (await c.get('/api/admin/friends')).find(x => x.ship === '~fed')?.state
      if (s === 'invited') await c.post('/api/admin/friends/~fed', { accept: true })
      return s === 'live'
    }, 15000, 50)
  }
  await share(real({}))
  await until('an invite', async () => (await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited'))
  await r.check('an invitation shows nothing until it is accepted', async () => must((await sees(c)).size === 0, 'items are visible'))
  await c.post('/api/admin/friends/~fed', { accept: true })
  await r.check('the table for a friend, over Ames', () => table(c, renew))

  const TEN = { age: 10, unrated: false }
  await r.check("the friend's own limits apply on top", async () => {
    await share(real({ age: 13, unrated: false }))
    await c.del('/api/admin/profiles/kid', { raw: true })
    await c.post('/api/admin/profiles', { id: 'kid', name: 'Kid', limits: { ...real({ age: 7, unrated: false }) } })
    const d = await paired(pel, c, ['kid']); await d.post('/api/profile', { id: 'kid' })
    await until('both limits', async () => same(await sees(d), expected({ age: 7, unrated: false })), 15000)
    await c.put('/api/admin/profiles/kid', { limits: real({}) })
    await until("the share's limit alone", async () => same(await sees(d), expected({ age: 13, unrated: false })), 15000)
  })

  // everything that tells of items, as one text
  const words = async d => {
    const out = []
    for (const p of ['/api/me', '/api/home', '/api/libraries', '/api/items?limit=200', '/api/items?genre=Horror', '/api/items?label=horror', '/api/items?collection=Harbor%20Collection',
      '/api/lists', '/api/history', ...['Quiet Storm', 'quiet', 'Night', 'Iron', 'Glass', 'Low Harbor', 'Big Wave', 'Tamsin Orrel'].map(q => `/api/search?q=${encodeURIComponent(q)}`),
      ...Object.keys(FACTS).filter(t => expected(TEN).has(t)).map(t => `/api/items/${ref[t]}`), '/api/items/~fed:00000000', ...['Tamsin Orrel', 'Dennis Aldous'].map(n => `/api/person?name=${encodeURIComponent(n)}`)])
      out.push([p, await (await d.get(p, { raw: true })).text()])
    return out
  }
  const SECRET = hidden(TEN)
  const leaks = async d => {
    for (const [p, text] of await words(d)) for (const t of SECRET) {
      const bare = p.startsWith('/api/person') ? text.replace(/"name":"[^"]*"/, '') : text
      must(!bare.includes(iid(t)) && !(FACTS[t][0] === 'movies' && bare.includes(`"${t}"`)), `${p} tells of ${t}`)
    }
    must(!(await words(d)).some(([, t]) => /"Horror"|Dennis Aldous","role|Harbor Collection|\/Movies\/|\.mkv/.test(t)), 'a genre, a collection, a role or a file name leaks')
  }
  const allArt = (await Promise.all(Object.entries(ref).map(async ([t, x]) => Object.values((await f.get(`/api/items/${x}`)).art).map(u => [t, u])))).flat()

  const attack = async d => {
    await leaks(d)
    for (const t of hidden(TEN)) {
      const x = ref[t], is404 = async (what, q) => { const s = (await q).status; must(s === 404, `${what} of ${t}: ${s}`) }
      await is404('page', d.get(`/api/items/${x}`, { raw: true }))
      await is404('play', d.post('/api/play', { ref: x, caps: CAPS }, { raw: true }))
      await is404('watched', d.post('/api/watched', { refs: [x], done: true }, { raw: true }))
      await is404('later', d.post('/api/later', { ref: x, on: true }, { raw: true }))
      await is404('playlist', d.put('/api/lists/p1', { name: 'x', items: [x] }, { raw: true }))
      for (const [, u] of allArt.filter(a => a[0] === t)) for (const w of ['', '?w=300']) await is404('artwork', d.get(u + w, { raw: true }))
      const same404 = await Promise.all([x, '~fed:zzzzzzzz'].map(async y => (await d.get(`/api/items/${y}`, { raw: true })).text()))
      must(same404[0] === same404[1], `a hidden ${t} answers unlike a missing item`)
    }
    must(allArt.filter(a => hidden(TEN).includes(a[0])).length > 3, 'the hidden items have no artwork to try')
  }
  await r.check('a restricted profile gets nothing hidden from any route', async () => {
    await f.put('/api/admin/profiles/kid', { limits: real({}) })
    await until('open', async () => (await sees(kid)).size === Object.keys(FACTS).length)
    // marks made while it was allowed
    await kid.post('/api/later', { ref: ref['Quiet Storm'], on: true })
    await kid.post('/api/watched', { refs: [ref['Iron Valley']], done: true })
    await kid.put('/api/lists/p1', { name: 'Mine', items: [ref['Quiet Storm'], ref['Paper Moons']] })
    await until('the marks', async () => (await kid.get('/api/lists')).playlists[0]?.items.length === 2 && (await kid.get('/api/history')).length)
    await f.put('/api/admin/profiles/kid', { limits: real(TEN) })
    await until('the limits', async () => same(await sees(kid), expected(TEN)))
    await attack(kid)
  })
  await r.check('a restricted friend gets nothing hidden from any route', async () => {
    await share(real(TEN))
    await until('the limits', async () => same(await sees(c), expected(TEN)))
    await attack(c)
    const shelf = JSON.stringify((await spy.pel.scry('/shelves'))['~fed'])
    for (const t of hidden(TEN)) must(!shelf.includes(iid(t)), `the shelf has ${t}`)
    must(!/\.mkv|\/Movies|"ticket|"root/.test(shelf), 'the shelf has a path or a ticket')
  })
  await r.check("another session's film cannot be reached", async () => {
    const s = await f.post('/api/play', { ref: ref['Night Ferry'], caps: CAPS })
    try {
      must((await f.get(`/api/play/${s.id}/init.mp4`, { raw: true })).status === 200, 'it does not play for the owner')
      for (const d of [kid, fed.client()]) for (const p of ['index.m3u8', 'init.mp4', '0.m4s', 'sub/2.vtt', 'file']) {
        const x = (await d.get(`/api/play/${s.id}/${p}`, { raw: true })).status
        must(x === (d === kid ? 404 : 401), `${p}: ${x}`)
      }
      must((await kid.post(`/api/play/${s.id}/progress`, { pos: 1, state: 'playing' }, { raw: true })).status === 404, 'progress')
      await kid.del(`/api/play/${s.id}`)
      must((await f.get(`/api/play/${s.id}/0.m4s`, { raw: true })).status === 200, "a child stopped the owner's film")
    } finally { await f.del(`/api/play/${s.id}`) }
  })
  await r.check('owner tools are closed to a managed profile', async () => {
    for (const p of ['libraries', 'folders?path=/', 'scan', 'profiles', 'shares', 'shares/~pel/preview', 'friends', 'devices', 'streams', 'settings', 'status'])
      for (const [d, s] of [[kid, 403], [fed.client(), 401]]) { const x = (await d.get(`/api/admin/${p}`, { raw: true })).status; must(x === s, `${p}: ${x}`) }
    for (const [m, p, b] of [['PUT', 'profiles/kid', { limits: OPEN }], ['PUT', 'shares/~pel', { limits: OPEN }], ['PUT', `items/${iid('Quiet Storm')}`, { rating: 'G' }], ['DELETE', 'profiles/teen'], ['POST', 'pair', { code: 'ABCDEF', name: 'x', profiles: ['kid'] }]]) {
      const x = (await kid.req(m, `/api/admin/${p}`, b, { raw: true })).status; must(x === 403, `${m} ${p}: ${x}`)
    }
  })

  // ~pel's agent and gateway are taken out of the way: raw pokes to ~fed
  const raw = (...pokes) => thread('pel', `=/  m  (strand ,vase)  ${pokes.map(([mark, noun]) => `;<  ~  bind:m  (poke [~fed %kinora] [%${mark} !>(${noun})])`).join('  ')}  (pure:m !>(%raw-done))`)
  const ask = (id, op) => ['kinora-peer', `[%0 %ask ${cord(id)} ${op}]`]
  const WANT = cord(JSON.stringify({ caps: CAPS, height: null, audio: 0, sub: null, version: null, at: 0 }))
  await r.check('a raw ask over Ames gets nothing hidden', async () => {
    const seen = []
    spy.fed.on('fact', u => { if (u.serve) seen.push(u.serve) }); spy.fed.start()
    await until('our own watch of ~fed', () => spy.fed.up, 15000)
    const n = Date.now().toString(36)
    const tries = hidden(TEN).flatMap((t, i) => [
      ask(`${n}-p${i}`, `[%open ${cord(`${n}p${i}`)} ${cord(iid(t))} %play ${WANT}]`),
      ask(`${n}-l${i}`, `[%open ${cord(`${n}l${i}`)} ${cord(iid(t))} %load ${WANT}]`),
      ask(`${n}-a${i}`, `[%art ~[${cord(iid(t))}] ${cord('{"kind":"poster","w":300}')}]`),
    ])
    tries.push(ask(`${n}-m`, `[%more ${cord(`${n}p0`)} ${cord('{"segs":[0,1]}')}]`))
    tries.push(ask(`${n}-ok`, `[%open ${cord(`${n}ok`)} ${cord(iid('Paper Moons'))} %play ${WANT}]`))
    for (let i = 0; i < tries.length; i += 10) must(raw(...tries.slice(i, i + 10)).includes('raw-done'), 'a raw poke did not arrive')
    await until('the allowed ask', () => seen.some(s => s.id === `${n}-ok`), 15000)
    const got = seen.filter(s => s.id.startsWith(n) && s.id !== `${n}-ok`)
    const bad = got.filter(s => !(s.op.art && !s.op.art.iids.length))
    must(!bad.length, `the gateway was told to serve ${bad.map(s => JSON.stringify(s.op).slice(0, 80))}`)
    const open = (await spy.fed.scry('/streams')).filter(s => s.sid.startsWith(n)).map(s => s.sid)
    must(open.every(s => s === `${n}ok`), `streams were opened: ${open}`)
    raw(ask(`${n}-c`, `[%close ${cord(`${n}ok`)}]`))
    return `${tries.length - 1} refused, 1 allowed`
  })
  await r.check('a friend cannot act as the owner', async () => {
    must(!raw(['kinora-action', '[%unshare ~pel]']).includes('raw-done'), 'an owner action was taken from another ship')
    // its own shelf is the control: that one it may watch
    for (const [p, may] of [['/shelf/~pel', true], ['/gateway', false], ['/shelf/~fed', false], ['/shelf/~nec', false]]) {
      const o = thread('pel', `=/  m  (strand ,vase)  ;<  ~  bind:m  (watch /m3 [~fed %kinora] ${p})  (pure:m !>(%raw-done))`)
      must(o.includes('raw-done') === may, `${p}: ~pel ${may ? 'may not' : 'may'} watch it`)
    }
    must((await f.get('/api/admin/shares')).some(s => s.ship === '~pel'), 'the share is gone')
  })

  await r.check('no downloads means no', async () => {
    for (const [downloads, want] of [[false, { ok: false, reason: 'downloads' }], [true, { ok: true }]]) {
      await f.put('/api/admin/profiles/kid', { limits: { ...real(TEN), downloads } })
      const a = await spy.fed.scry(`/may/kid/~fed/${iid('Paper Moons')}/load`)
      must(a.ok === want.ok && a.reason === want.reason, JSON.stringify(a))
    }
  })
  await r.check('a height limit holds for a profile and for a friend', async () => {
    const limits = { ...real(TEN), height: 480 }
    await f.put('/api/admin/profiles/kid', { limits }); await share(limits)
    for (const d of [kid, c]) for (const height of [null, 1080]) {
      const h = await until('the limit', async () => {
        const s = await d.post('/api/play', { ref: ref['Paper Moons'], caps: CAPS, height }); await d.del(`/api/play/${s.id}`)
        return Math.max(s.play.video.height, ...s.play.heights) <= 480 && s.play.video.height
      }, 15000)
      must(h > 0, 'no picture')
    }
  })
  await r.check('a stream limit holds and a closed stream frees its slot', async () => {
    await share({ ...real(TEN), streams: 1 })
    const open = () => c.post('/api/play', { ref: ref['Long Road'], caps: CAPS }, { raw: true })
    const a = await until('the first', async () => { const x = await open(), o = await x.json(); if (x.status !== 200) throw new Error(`${o.error}, open: ${JSON.stringify(await spy.fed.scry('/streams'))}`); return o }, 15000)
    const two = await pel.owner() // another device of the same friend
    const b = await two.post('/api/play', { ref: ref['Long Road'], caps: CAPS }, { raw: true }), why = await b.json()
    must(b.status === 403 && why.error === 'streams', `the second: ${b.status} ${why.error}`)
    const again = await open(), next = await again.json(), held = await spy.fed.scry('/streams')
    must(again.status === 200 && held.length === 1, `the same device: ${again.status} ${next.error}, ${held.length} open`)
    must((await c.post(`/api/play/${a.id}/progress`, { pos: 1000, state: 'playing' }, { raw: true })).status === 403, 'its first stream goes on')
    await c.del(`/api/play/${next.id}`)
    const z = await until('a free slot', async () => { const x = await open(); return x.status === 200 && x.json() }, 15000)
    await c.del(`/api/play/${z.id}`)
  })
  await r.check('a film that becomes hidden stops', async () => {
    await f.put('/api/admin/profiles/kid', { limits: real({}) })
    await until('open', async () => (await sees(kid)).has('Night Ferry'))
    const s = await kid.post('/api/play', { ref: ref['Night Ferry'], caps: CAPS }), t = Date.now()
    await f.put('/api/admin/profiles/kid', { limits: real(TEN) })
    await until('it stops', async () => (await kid.post(`/api/play/${s.id}/progress`, { pos: 1000, state: 'playing' }, { raw: true })).status >= 400, 35000, 500)
    must((await kid.get(`/api/play/${s.id}/1.m4s`, { raw: true })).status === 404, 'a segment came after that')
    return `after ${Date.now() - t} ms`
  })
  await r.check('a share ends by itself', async () => {
    const at = Date.now() + 8000
    await share({ ...real({}), until: at })
    await until('live', async () => (await sees(c)).size === Object.keys(FACTS).length, 7000, 100)
    const s = await c.post('/api/play', { ref: ref['Long Road'], caps: CAPS })
    await until('it ends', async () => (await sees(c)).size === 0, 20000, 200)
    must(Date.now() >= at, 'it ended early')
    const x = (await c.get(`/api/play/${s.id}/150.m4s`, { raw: true })).status
    must(x >= 400, `a segment came after the end: ${x}`)
    return `${Date.now() - at} ms late`
  })

  await r.check('PINs: a child cannot get back to the owner', async () => {
    const tv = await fed.owner()
    await f.put('/api/admin/profiles/owner', { pin: '4826' })
    try {
      await tv.post('/api/profile', { id: 'kid' })
      must((await tv.get('/api/admin/devices', { raw: true })).status === 403, 'owner tools work in a child profile')
      const go = async b => { const x = await tv.post('/api/profile', b, { raw: true }); return `${x.status} ${(await x.json()).error ?? ''}` }
      must(await go({ id: 'owner' }) === '403 pin', 'no PIN was asked for')
      const said = []
      for (let i = 0; i < 6; i++) said.push(await go({ id: 'owner', pin: `000${i}` }))
      must(said.slice(0, 5).every(x => x === '403 bad-pin') && said[5] === '429 slow-down', said.join(', '))
      must(await go({ id: 'owner', pin: '4826' }) === '429 slow-down', 'the limit on tries can be passed')
      const two = await fed.owner()
      await two.post('/api/profile', { id: 'kid' }); await two.post('/api/profile', { id: 'owner', pin: '4826' })
      must((await two.get('/api/me')).owner, 'the right PIN does not work')
      must(!/4826|scrypt|hash/.test(JSON.stringify(await f.get('/api/admin/profiles'))), 'the PIN can be read')
    } finally { await f.put('/api/admin/profiles/owner', { pin: null }) }
  })
  await r.check('a removed device and a removed profile lose everything at once', async () => {
    const d = await paired(fed, f, ['teen']); await d.post('/api/profile', { id: 'teen' })
    await d.get('/api/home')
    await f.del('/api/admin/profiles/teen')
    await until('no profile', async () => (await d.get('/api/home', { raw: true })).status >= 400, 5000)
    const id = (await kid.get('/api/me')).device.id
    await f.del(`/api/admin/devices/${id}`)
    must((await kid.get('/api/home', { raw: true })).status === 401, 'the device still works')
  })

  for (const t in EDITS) await f.put(`/api/admin/items/${iid(t)}`, NONE)
  await f.del('/api/admin/shares/~pel', { raw: true })
  await f.del('/api/admin/profiles/kid', { raw: true }); await c.del('/api/admin/profiles/kid', { raw: true })
} finally { for (const s of Object.values(spy)) await s.stop(); await Promise.all([fed.stop(), pel.stop()]); rmSync(dir, { recursive: true, force: true }) }
await sleep(100)
process.exit(r.done())
