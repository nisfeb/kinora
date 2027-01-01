// The owner's routes of the mock gateway (docs/API.md, "Owner only").
// They check input as strictly as gateway/routes/admin.js: the limits come
// from that very file, and the other checks are copied from it. A route that
// the real gateway would refuse with 400, 404 or 409 is refused here too.
import { createHash } from 'node:crypto'
import { sniff } from '../../gateway/custom.js'
import { limits as realLimits } from '../../gateway/routes/admin.js'
import { heldFor, heldShape, parseEdit as realParse, parseRelease, releaseEdit, wouldShape } from '../../gateway/routes/edit.js'

const SHIP = /^~[a-z]+(--?[a-z]+)*$/
const IID = /^[a-z0-9_]{8,32}$/ // the invented music ids have underscores // as in the gateway: some invented ids of the mock catalog are too short to edit
const ID = /^[a-z0-9-]{1,32}$/
const DEVICE = /^[A-Za-z0-9_-]{1,64}$/
const CODE = /^[A-Za-z0-9]{6}$/
const ENCODERS = ['auto', 'nvenc', 'vaapi', 'libx264']
const NOTHING = { libs: [], items: [], age: null, unrated: false, allow: [], block: [], downloads: false, height: null, streams: null, until: null }
const err = (status, error, message) => Object.assign(new Error(message), { status, error })
const bad = m => err(400, 'bad-request', m)
const own = (o, k) => Object.hasOwn(o, k)
const obj = b => { if (!b || typeof b !== 'object' || Array.isArray(b)) throw err(400, 'bad-request', 'The body must be an object.'); return b }
const str = (v, what, min, max) => { if (typeof v !== 'string' || v.trim().length < min || v.length > max) throw bad(`${what} is not valid.`); return v.trim() }
const list = (v, what, max, ok) => { if (!Array.isArray(v) || v.length > max || !v.every(ok)) throw bad(`${what} is not valid.`); return [...new Set(v)] }
const flag = (v, what) => { if (typeof v !== 'boolean') throw bad(`${what} must be true or false.`); return v }
const span = (v, what, min, max) => { if (!Number.isInteger(v) || v < min || v > max) throw bad(`${what} is not valid.`); return v }
const int = (v, def, min, max) => { if (v === undefined || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw bad('A number is out of range.'); return n }
const parseEdit = (b, it) => { try { return realParse(b, it) } catch (e) { throw err(e.status || 400, e.error || 'bad-request', e.message) } }
const limits = (v, base) => { try { return realLimits(v, base) } catch (e) { throw err(e.status || 400, e.error || 'bad-request', e.message) } }
const slug = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24)
const colour = c => { if (typeof c !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(c)) throw bad('color is #rrggbb.'); return c.toLowerCase() }

const MATCHES = [{ id: 7, title: 'Harbor Lights', year: 2001, summary: 'A keeper waits.' }, { id: 8, title: 'Harbor Lights', year: 1950, summary: 'An older film.' }, { id: 9, title: 'Lantern Street', year: 1999, summary: 'Rain on a quiet street.' }]

// An invented disk, so the folder picker has something to show.
const TREE = {
  '/': ['home', 'media', 'mnt'],
  '/home': ['sam'], '/home/sam': ['Videos', 'Downloads'],
  '/media': ['films', 'tv', 'home-videos', 'music'],
  '/media/films': ['Action', 'Drama', 'Kids'], '/media/music': ['Folk', 'Pop'], '/media/tv': ['Harbor Lights', 'The Long Winter'],
  '/mnt': ['usb'],
}
const AGE = { G: 0, 'TV-Y': 0, PG: 8, 'TV-PG': 8, 'PG-13': 13, 'TV-14': 14, R: 17, 'TV-MA': 17 }

const NOEDIT = { title: null, sort: null, year: null, rating: null, labels: null, summary: null, genres: null, collections: null, people: null, studio: null, tagline: null, aired: null, clear: [], tags: [], art: {} }
const clone = o => JSON.parse(JSON.stringify(o))

export function makeAdmin(S) {
  // what a scan found, and what the owner changed. The item that clients see is the one with the edit on it.
  const scan0 = new Map(), edits = new Map()
  // what an item holds from others, as the scanner keeps it. A test sets it through /mock/hold, with what it holds put on the item.
  const held = new Map()
  const byRef = () => new Map([...S.items.values()].map(i => [i.ref, { it: i }]))
  S.hold = (iid, entries) => {
    held.set(iid, entries)
    for (const t of [S.items.get(iid), scan0.get(iid)]) if (t) for (const e of entries) t.labels = [...new Set([...(t.labels ?? []), ...e.labels])]
  }
  const mine = iid => { const it = IID.test(iid) && S.items.get(iid); if (!it || it.from) throw err(404, 'missing', 'No such item.'); return it }
  const show = iid => {
    const it = S.items.get(iid), sc = scan0.get(iid), e = edits.get(iid)
    for (const k of ['title', 'sort', 'year', 'rating', 'summary', 'genres', 'collections', 'people', 'studio', 'tagline', 'aired']) it[k] = clone(e[k] ?? sc[k] ?? null)
    it.labels = [...new Set([...(e.labels ?? sc.labels ?? []), ...e.tags])]
    for (const c of e.clear) it[c] = null
    if (it.title === null) it.title = sc.title
  }
  const { ship, items, profiles, pins, devices, pairs, sessions, meta } = S
  const libs = [
    { lid: 'movies', name: 'Movies', kind: 'movie', paths: ['/media/films'] },
    { lid: 'shows', name: 'Shows', kind: 'show', paths: ['/media/tv'] },
  ]
  S.libs = libs
  const shares = new Map([['~bus', { limits: { ...NOTHING, libs: ['~fed:movies'], age: 13, block: ['gore'] }, accepted: true, comet: false, since: 1766000000000 }]])
  S.shares = shares
  const friends = new Map([
    ['~pel', { ship: '~pel', state: 'live', libraries: 1, items: 3, downloads: false, height: null, since: 1765000000000 }],
    ['~nec', { ship: '~nec', state: 'invited', libraries: 2, items: 40, downloads: true, height: 1080, since: 1766500000000 }],
  ])
  const friendStreams = [{ ship: '~bus', sid: 's1', iid: 'lantern', what: 'play', since: Date.now() - 600000, last: Date.now() - 20000 }]
  const settings = { cacheGiB: 20, encoder: 'auto', tmdb: false, subs: false, intros: true }
  S.subsOn = () => settings.subs && Boolean(S.subsKey)
  const scan = { running: false, lid: null, seen: 0, total: 0, errors: [] }
  let timer = null

  const real = p => TREE[p] ?? null
  const dirOf = p => {
    const k = p.replace(/\/+$/, '') || '/'
    const at = k.lastIndexOf('/')
    return k === '/' || own(TREE, k) || TREE[k.slice(0, at) || '/']?.includes(k.slice(at + 1)) ? k : null
  }
  const libOut = l => ({ lid: l.lid, name: l.name, kind: l.kind, paths: [...l.paths].sort() })
  const dirs = (v, lid) => {
    const given = list(v, 'paths', 20, p => typeof p === 'string' && p.length < 4096 && !p.includes('\0') && p.startsWith('/'))
    if (!given.length) throw bad('Give at least one folder.')
    const out = new Set()
    for (const p of given) {
      const k = dirOf(p)
      if (!k) throw bad('One of the folders is not a folder.')
      if (libs.some(l => l.lid !== (lid ?? '') && l.paths.includes(k))) throw err(409, 'conflict', 'A folder is already in another library.')
      out.add(k)
    }
    return [...out]
  }
  S.dirOf = dirOf
  const libRow = lid => libs.find(l => l.lid === lid)

  function startScan(b) {
    const o = b === undefined || b === null ? {} : obj(b)
    let lid = null
    if (o.lid !== undefined && o.lid !== null) {
      if (typeof o.lid !== 'string' || !ID.test(o.lid) || !libRow(o.lid)) throw err(404, 'missing', 'No such library.')
      lid = o.lid
    }
    if (scan.running) throw err(409, 'busy', 'A scan is already running.')
    Object.assign(scan, { running: true, lid, seen: 0, total: 20, errors: [] })
    S.emit('scan', { ...scan, errors: [...scan.errors] })
    timer = setInterval(() => {
      scan.seen += 4
      if (scan.seen === 8 && !lid) scan.errors.push('Extras/clip.mkv: moov atom not found')
      if (scan.seen >= scan.total) { scan.running = false; clearInterval(timer) }
      S.emit('scan', { ...scan, errors: [...scan.errors] })
      if (!scan.running) S.emit('library')
    }, S.scanMs ?? 400)
    return { ...scan, errors: [...scan.errors] }
  }

  const visibleTo = lim => [...items.values()].filter(i => !i.from && (i.kind === 'movie' || i.kind === 'show' || i.kind === 'artist' || i.kind === 'album' || i.kind === 'track')).filter(i => {
    const inLib = lim.libs === null || lim.libs.includes(`${ship}:${i.lib}`) || lim.items.includes(i.ref)
    if (!inLib) return false
    if (lim.age !== null) {
      if (i.rating === null || i.rating === undefined) { if (!lim.unrated) return false } else if ((AGE[i.rating] ?? 99) > lim.age) return false
    }
    const labels = i.labels ?? []
    if (lim.allow.length && !lim.allow.some(l => labels.includes(l))) return false
    return !lim.block.some(l => labels.includes(l))
  })

  // an edit or a tag, as the agent does it
  const applyEdit = (it, e) => {
    const cur = edits.get(it.id) ?? { ...NOEDIT }
    if (!scan0.has(it.id)) scan0.set(it.id, clone(it))
    // clear is per field: only the fields that the request names change
    const { clear: say, ...rest } = e
    for (const [k, v] of Object.entries(rest)) cur[k] = v
    const clear = new Set(cur.clear)
    for (const f of ['year', 'rating']) {
      if (say && f in say) say[f] ? clear.add(f) : clear.delete(f)
      else if (cur[f] !== null && f in rest) clear.delete(f)
    }
    cur.clear = [...clear]
    for (const c of cur.clear) cur[c] = null
    edits.set(it.id, cur)
    show(it.id)
  }
  const tagIt = (it, add, del) => {
    if (!scan0.has(it.id)) scan0.set(it.id, clone(it))
    const cur = edits.get(it.id) ?? { ...NOEDIT }
    cur.tags = [...new Set([...cur.tags.filter(t => !del.includes(t)), ...add])]
    edits.set(it.id, cur)
    show(it.id)
  }
  // who would see more or less: do it, look, and put everything back, as the agent does on a copy
  const sees = () => {
    const out = new Map()
    for (const p of profiles) if (!p.owner) out.set('profiles/' + p.id, new Set(visibleTo(p.limits).map(i => i.ref)))
    for (const [s, sh] of shares) out.set('ships/' + s, new Set(visibleTo(sh.limits).map(i => i.ref)))
    return out
  }
  // the checks of the gateway for the titles and the tags of a tag request
  const tagPlan = (body) => {
    const b = obj(body)
    const refs = list(b.refs, 'refs', 5000, r => typeof r === 'string')
    const add = b.add === undefined ? [] : list(b.add, 'add', 50, t => typeof t === 'string' && t.length > 0 && t.length <= 100)
    const del = b.del === undefined ? [] : list(b.del, 'del', 50, t => typeof t === 'string' && t.length > 0 && t.length <= 100)
    if (!refs.length || !(add.length || del.length)) throw bad('Name the titles and the tags.')
    for (const r of refs) if (!r.startsWith('~fed:') || !IID.test(r.slice(5))) throw err(404, 'missing', 'One of the titles is not ours.')
    const its = refs.filter(r => items.get(r.slice(5)) && !items.get(r.slice(5)).from).map(r => items.get(r.slice(5)))
    return { refs, add, del, its, missing: refs.filter(r => !its.some(it => `~fed:${it.id}` === r)) }
  }
  const would = (ids, change) => {
    const keep = ids.map(id => [id, clone(items.get(id)), edits.has(id) ? clone(edits.get(id)) : undefined, scan0.has(id)])
    const was = sees()
    let now
    try { change(); now = sees() } finally {
      for (const [id, it, e, had] of keep) { items.set(id, it); e ? edits.set(id, e) : edits.delete(id); if (!had) scan0.delete(id) }
    }
    const r = { profiles: {}, ships: {} }
    for (const [key, b] of was) {
      const [k, who] = key.split('/')
      const a = now.get(key)
      const [gain, lose] = [[...a].filter(x => !b.has(x)), [...b].filter(x => !a.has(x))]
      if (gain.length || lose.length) r[k][who] = { gain: { count: gain.length, refs: gain.slice(0, 20) }, lose: { count: lose.length, refs: lose.slice(0, 20) } }
    }
    return wouldShape(r, new Map([...items.values()].map(i => [i.ref, { it: i }])), ship)
  }

  const profOut = (p, withPin) => ({ id: p.id, name: p.name, color: p.color, owner: p.owner, limits: p.limits, pin: withPin })
  const pinOf = b => (!('pin' in b) ? undefined : b.pin === null ? null : str(b.pin, 'pin', 4, 32))
  function saveProfile(pid, b, base) {
    const pin = pinOf(b)
    const p = {
      id: pid,
      name: 'name' in b || !base ? str(b.name, 'name', 1, 60) : base.name,
      color: 'color' in b || !base ? colour(b.color ?? '#888888') : base.color,
      owner: 'owner' in b ? flag(b.owner, 'owner') : base?.owner ?? false,
      limits: limits(b.limits, base?.limits ?? NOTHING),
    }
    if (pid === 'owner' && !p.owner) throw bad('The owner profile stays an owner.')
    const i = profiles.findIndex(x => x.id === pid)
    if (i < 0) profiles.push(p); else profiles[i] = p
    if (pin === null) pins.delete(pid); else if (pin !== undefined) pins.set(pid, pin)
    p.pin = pins.has(pid)
    S.emit('profiles')
    return profOut(p, p.pin)
  }

  const status = () => ({
    ship: { name: ship, up: true },
    agent: S.agent === false ? null : { ship, version: 1, rev: 12 },
    wire: S.wire ?? 'ok',
    ffmpeg: S.ffmpeg === false ? null : 'ffmpeg version 7.1 Copyright (c) 2000-2024 the FFmpeg developers',
    encoder: settings.encoder,
    disk: { free: 412 * 2 ** 30, total: 2000 * 2 ** 30 },
    cache: { bytes: 6.5 * 2 ** 30, limit: settings.cacheGiB * 2 ** 30 },
  })
  const settingsOut = () => ({ ...settings, tmdbKey: Boolean(S.tmdbKey), subsKey: Boolean(S.subsKey), introProgress: { looked: 120, total: 11000 } })
  const only = (m, p) => err(404, 'missing', `Not found: ${m} ${p}`)

  // One call: returns the JSON answer or throws an error with status, error and message.
  return function handle(method, p, q, body, dev) {
    let m
    const is = (verb, re) => method === verb && (m = re.exec(p))
    if (is('GET', /^\/libraries$/)) return libs.map(libOut)
    if (is('POST', /^\/libraries$/)) {
      const b = obj(body)
      const name = str(b.name, 'name', 1, 80)
      if (b.kind !== 'movie' && b.kind !== 'show' && b.kind !== 'music') throw bad('kind is movie, show or music.')
      const paths = dirs(b.paths)
      const base = slug(name) || 'lib'
      let lid = base
      for (let i = 2; libRow(lid); i++) lid = `${base}-${i}`
      libs.push({ lid, name, kind: b.kind, paths })
      S.emit('library')
      return libOut(libRow(lid))
    }
    if (is('PUT', /^\/libraries\/([^/]+)$/)) {
      const row = ID.test(m[1]) && libRow(m[1])
      if (!row) throw err(404, 'missing', 'No such library.')
      const b = obj(body)
      const name = 'name' in b ? str(b.name, 'name', 1, 80) : row.name
      const paths = 'paths' in b ? dirs(b.paths, row.lid) : null
      row.name = name
      if (paths) row.paths = paths
      S.emit('library')
      return libOut(row)
    }
    if (is('DELETE', /^\/libraries\/([^/]+)$/)) {
      const row = ID.test(m[1]) && libRow(m[1])
      if (!row) throw err(404, 'missing', 'No such library.')
      libs.splice(libs.indexOf(row), 1)
      S.emit('library')
      return { ok: true }
    }
    if (is('GET', /^\/reports$/)) return { count: (S.reports ??= new Map()).size }
    if (is('DELETE', /^\/reports\/([^/]+)$/)) { (S.reports ??= new Map()).delete(m[1]); return { ok: true } }
    if (is('GET', /^\/health$/)) return healthShape(S)
    if (is('GET', /^\/folders$/)) {
      const given = q.get('path') || '/'
      if (given.includes('\0') || !given.startsWith('/')) throw bad('Give an absolute path.')
      const k = dirOf(given)
      if (!k) throw bad('That folder cannot be read.')
      return { path: k, parent: k === '/' ? null : k.slice(0, k.lastIndexOf('/')) || '/', dirs: [...(real(k) ?? [])].sort((a, b) => a.localeCompare(b)) }
    }
    if (is('POST', /^\/scan$/)) return startScan(body)
    if (is('GET', /^\/scan$/)) return { ...scan, errors: [...scan.errors] }
    if (is('GET', /^\/items\/([^/]+)\/match$/) || is('PUT', /^\/items\/([^/]+)\/match$/)) {
      const it = IID.test(m[1]) && items.get(m[1])
      if (!it || it.from || (it.kind !== 'movie' && it.kind !== 'show')) throw err(404, 'missing', 'No such film or show.')
      const pick = (S.matches ??= new Map())
      if (method === 'GET') {
        const w = String(q.get('query') ?? '').toLowerCase().trim()
        const all = MATCHES.map(h => ({ ...h, poster: `/${'p'.repeat(9)}${h.id}.jpg` }))
        const out = w ? all.filter(h => h.title.toLowerCase().includes(w)) : all
        const sp = (S.shownPosters ??= new Set())
        for (const h of out) sp.add(it.id + h.poster)
        return { on: true, current: pick.get(it.id) ?? null, results: out }
      }
      const b = obj(body)
      if (b.auto === true) pick.delete(it.id)
      else if (b.id === null) pick.set(it.id, { id: null, picked: true })
      else if ([7, 8, 9].includes(b.id)) pick.set(it.id, { id: b.id, picked: true })
      else if (Number.isInteger(b.id) && b.id > 0) throw err(404, 'no-match', 'TMDB has no such entry.')
      else throw bad('id must be a TMDB id, or null for none of these.')
      ;(S.reports ??= new Map()).delete(it.id) // any choice closes the report
      const hit = MATCHES.find(h => h.id === b.id)
      if (hit) setTimeout(() => { // the scan fills in the new title, text and poster a moment later
        S.retitled.set(it.id, { title: hit.title, year: hit.year, summary: hit.summary })
        S.mine.set(it.id, { ...S.mine.get(it.id), poster: 'p' + hit.id })
        S.emit('library')
      }, 600)
      return { ok: true }
    }
    if (is('GET', /^\/items\/([^/]+)$/)) {
      const it = mine(m[1])
      return { scanned: scan0.get(m[1]) ?? clone(it), edit: { ...NOEDIT, ...edits.get(m[1]) }, held: heldShape(held.get(m[1]) ?? [], byRef(), ship) }
    }
    if (is('POST', /^\/items\/([^/]+)\/release$/)) {
      const it = mine(m[1]), rel = parseRelease(obj(body)), all = held.get(it.id) ?? []
      heldFor(all, rel) // the gateway's own checks
      const same = h => h.from === null && !h.twin && h.rating === rel.rating && JSON.stringify(h.labels) === JSON.stringify(rel.labels)
      held.set(it.id, all.filter(h => !same(h)))
      const parts = r => (r ?? '').split(' / ').filter(Boolean), rest = parts(rel.rating)
      for (const t of [it, scan0.get(it.id)]) if (t) {
        t.labels = (t.labels ?? []).filter(x => !rel.labels.includes(x))
        const left = parts(t.rating).filter(x => !rest.includes(x))
        t.rating = left.length ? left.join(' / ') : null
      }
      if (edits.has(it.id)) show(it.id)
      S.emit('library')
      return { ok: true, released: all.filter(same).length }
    }
    if (is('GET', /^\/art\/problems$/)) return { missing: [], ended: [], ...S.artProblems }
    const am = /^\/items\/([^/]+)\/art(?:\/(\w+)(?:\/(choices|pick))?)?$/.exec(p)
    if (am) {
      const it = /^[a-z0-9_]{1,32}$/.test(am[1]) && items.get(am[1]) // no minimum: the invented ids are short
      if (!it || it.from) throw err(404, 'missing', 'No such item.')
      const kind = am[2]
      if (!kind) return Object.fromEntries(['poster', 'backdrop', 'thumb'].map(k => [k, { found: it.art ? 'a1b2c3d4' : null, yours: S.mine.get(it.id)?.[k] ?? null }]))
      if (!['poster', 'backdrop', 'thumb'].includes(kind)) throw err(404, 'missing', 'No such kind of picture.')
      const offered = S.tmdbKey && kind !== 'thumb' ? [1, 2, 3].map(n => ({ path: `/mock${kind}${n}.jpg`, w: 1000, h: 1500, lang: n === 3 ? null : 'en' })) : []
      const set = tag => { const m = { ...S.mine.get(it.id), [kind]: tag }; if (!tag) delete m[kind]; S.mine.set(it.id, m); S.emit('library') } // per mock, because the invented items are shared
      if (method === 'GET' && am[3] === 'choices') return { on: Boolean(S.tmdbKey), choices: offered }
      if (method === 'POST' && am[3] === 'pick') {
        const path = obj(body).path
        if (!offered.some(o => o.path === path)) throw bad('That is not one of the pictures.')
        const tag = createHash('sha256').update(path).digest('hex').slice(0, 12)
        set(tag)
        return { tag }
      }
      if (method === 'DELETE' && !am[3]) { set(null); return { ok: true } }
      if (method === 'PUT' && !am[3]) {
        // the type is read from the bytes, as the gateway does, and nothing else is accepted
        const b = body.raw
        if (b.length > 20 * 2 ** 20) throw err(413, 'too-big', 'A picture can be 20 MB at most.')
        const head = sniff(b)
        if (!head) throw err(400, 'bad-picture', 'That is not a JPEG, PNG or WebP picture.')
        if (head.w > 12000 || head.h > 12000 || head.w * head.h > 50e6 || !head.w || !head.h) throw err(400, 'bad-picture', 'That picture is too large.')
        const tag = createHash('sha256').update(b).digest('hex').slice(0, 12)
        S.pics.set(tag, { bytes: b, type: 'image/' + head.type })
        set(tag)
        return { tag }
      }
    }
    if (is('PUT', /^\/items\/([^/]+)$/)) {
      const it = mine(m[1])
      applyEdit(it, parseEdit(obj(body), it)) // the gateway's own checks
      S.emit('library')
      return { ok: true }
    }
    if (is('POST', /^\/would$/)) {
      const b = obj(body)
      if (b.release !== undefined) {
        if (Object.keys(b).length > 1) throw bad('Send release alone.')
        const it = mine(obj(b.release).iid), rel = parseRelease(obj(b.release))
        heldFor(held.get(it.id) ?? [], rel)
        const sim = releaseEdit(rel, { scanned: scan0.get(it.id) ?? clone(it), edit: { ...NOEDIT, ...edits.get(it.id) } })
        if (!sim) throw err(502, 'cannot-tell', 'The ship cannot say who this changes, since the file may have a rating of its own.')
        if (!Object.keys(sim).length) return { profiles: {}, ships: {} }
        return would([it.id], () => applyEdit(it, parseEdit(sim, it)))
      }
      const it = b.edit === undefined ? null : mine(b.iid)
      const e = it && parseEdit(obj(b.edit), it)
      const t = b.tags === undefined ? null : tagPlan(b.tags)
      if (!it && !t) throw bad('Name a change.')
      if (t && t.its.length > 400) throw err(400, 'too-big', 'Too many titles to check.')
      const doEdit = () => applyEdit(it, e), doTags = () => { for (const i of t.its) tagIt(i, t.add, t.del) }
      const ids = [...(it ? [it.id] : []), ...(t ? t.its.map(i => i.id) : [])]
      const out = would(ids, () => { if (it) doEdit(); if (t) doTags() })
      if (it && t) {
        const n = r => Object.values({ ...r.profiles, ...r.ships }).reduce((x, v) => x + v.gain.count, 0)
        out.order = n(would(ids, doTags)) < n(would(ids, doEdit)) ? ['tags', 'edit'] : ['edit', 'tags']
      }
      return out
    }
    if (is('POST', /^\/tags$/)) {
      const { refs, add, del, its, missing } = tagPlan(body)
      // a tag named Jammed is how a test makes the ship refuse the second poke of 200
      if (add.includes('Jammed')) return { changed: refs.slice(0, 200), unchanged: refs.slice(200), unknown: [], missing: [], error: 'The ship did not accept that change.', ...(refs.length <= 200 && { changed: [], unchanged: refs }) }
      for (const it of its) tagIt(it, add, del)
      S.emit('library')
      return { changed: refs.filter(r => !missing.includes(r)), unchanged: [], unknown: [], missing, error: null }
    }
    if (is('GET', /^\/profiles$/)) return profiles.map(p => profOut(p, pins.has(p.id)))
    if (is('POST', /^\/profiles$/)) {
      const b = obj(body)
      const pid = b.id === undefined ? slug(str(b.name, 'name', 1, 60)) || 'profile' : b.id
      if (typeof pid !== 'string' || !ID.test(pid)) throw bad('id is not valid.')
      if (profiles.some(x => x.id === pid)) throw err(409, 'conflict', 'That profile exists.')
      return saveProfile(pid, b, null)
    }
    if (is('PUT', /^\/profiles\/([^/]+)$/)) {
      const base = ID.test(m[1]) && profiles.find(x => x.id === m[1])
      if (!base) throw err(404, 'missing', 'No such profile.')
      return saveProfile(m[1], obj(body), base)
    }
    if (is('DELETE', /^\/profiles\/([^/]+)$/)) {
      if (m[1] === 'owner') throw bad('The owner profile cannot be removed.')
      const i = ID.test(m[1]) ? profiles.findIndex(x => x.id === m[1]) : -1
      if (i < 0) throw err(404, 'missing', 'No such profile.')
      profiles.splice(i, 1); pins.delete(m[1]); S.dropMember(m[1])
      S.emit('profiles')
      return { ok: true }
    }
    if (is('GET', /^\/shares$/)) return [...shares].map(([s, v]) => ({ ship: s, ...v }))
    if (is('PUT', /^\/shares\/([^/]+)$/)) {
      const s = SHIP.test(m[1]) ? m[1] : (() => { throw bad('That is not a ship name.') })()
      if (s === ship) throw bad('You cannot share with yourself.')
      const b = obj(body)
      const old = shares.get(s)
      if (b.create === true && old) throw err(409, 'exists', 'You already share with this ship. Edit that share instead.')
      shares.set(s, { limits: limits(b.limits, old?.limits ?? NOTHING), accepted: old?.accepted ?? false, comet: 'comet' in b ? flag(b.comet, 'comet') : old?.comet ?? false, since: old?.since ?? Date.now() })
      S.emit('shares')
      return { ok: true }
    }
    if (is('DELETE', /^\/shares\/([^/]+)$/)) {
      if (!SHIP.test(m[1])) throw bad('That is not a ship name.')
      shares.delete(m[1]); S.dropMember(m[1])
      S.emit('shares')
      return { ok: true }
    }
    if (is('GET', /^\/shares\/([^/]+)\/preview$/)) {
      if (!SHIP.test(m[1])) throw bad('That is not a ship name.')
      const sh = shares.get(m[1])
      const all = sh ? visibleTo(sh.limits) : []
      return { total: all.length, items: all.slice(0, 200).map(S.card) }
    }
    if (is('GET', /^\/friends$/)) return [...friends.values()]
    if (is('POST', /^\/friends\/([^/]+)$/)) {
      if (!SHIP.test(m[1])) throw bad('That is not a ship name.')
      const b = obj(body)
      if (flag(b.accept, 'accept')) { const f = friends.get(m[1]); if (f) f.state = 'live' } else friends.delete(m[1])
      S.emit('shares')
      return { ok: true }
    }
    if (is('GET', /^\/devices$/)) return [...devices.values()].map(d => ({ id: d.id, name: d.name, owner: d.owner, profiles: d.profiles ?? [], profile: d.profile, created: d.created, seen: d.seen }))
    if (is('POST', /^\/pair$/)) {
      const b = obj(body)
      if (typeof b.code !== 'string' || !CODE.test(b.code)) throw bad('That code is not valid.')
      const name = str(b.name, 'name', 1, 60)
      const ids = list(b.profiles, 'profiles', 50, x => typeof x === 'string' && ID.test(x))
      if (!ids.length || ids.some(x => !profiles.some(p => p.id === x) || profiles.find(p => p.id === x).owner)) throw bad('Pick managed profiles that exist.')
      const want = b.code.toUpperCase()
      const hit = [...pairs.values()].find(v => v.code === want && !v.approved)
      if (!hit) throw err(404, 'missing', 'No device is waiting with that code.')
      Object.assign(hit, { approved: true, name, profiles: ids })
      return { ok: true }
    }
    if (is('DELETE', /^\/devices\/([^/]+)$/)) {
      const hit = DEVICE.test(m[1]) ? [...devices].find(([, d]) => d.id === m[1]) : null
      if (!hit) throw err(404, 'missing', 'No such device.')
      devices.delete(hit[0])
      return { ok: true }
    }
    if (is('GET', /^\/streams$/)) {
      const mine = [...sessions].map(([id, ref]) => ({ id, local: true, ref, pid: meta.get(id)?.pid ?? 'owner', mode: meta.get(id)?.mode ?? 'remux', since: meta.get(id)?.since ?? Date.now() }))
      return [...mine, ...friendStreams.map(s => ({ ...s, id: `${s.ship}:${s.sid}`, local: false }))]
    }
    if (is('DELETE', /^\/streams\/([^/]+)$/)) {
      const f = /^(~[a-z-]+):([A-Za-z0-9_-]{1,64})$/.exec(decodeURIComponent(m[1]))
      if (f) { const i = friendStreams.findIndex(s => s.ship === f[1] && s.sid === f[2]); if (i >= 0) friendStreams.splice(i, 1) }
      else if (DEVICE.test(m[1]) && sessions.has(m[1])) { sessions.delete(m[1]); S.emit('stop') }
      else throw err(404, 'missing', 'No such stream.')
      return { ok: true }
    }
    if (is('GET', /^\/settings$/)) return settingsOut()
    if (is('PUT', /^\/settings$/)) {
      const b = obj(body)
      const set = {}
      if ('cacheGiB' in b) set.cacheGiB = int(b.cacheGiB, 0, 1, 100000)
      if ('encoder' in b) { if (!ENCODERS.includes(b.encoder)) throw bad('Unknown encoder.'); set.encoder = b.encoder }
      if ('tmdb' in b) set.tmdb = flag(b.tmdb, 'tmdb')
      if ('subs' in b) set.subs = flag(b.subs, 'subs')
      if ('intros' in b) set.intros = flag(b.intros, 'intros')
      Object.assign(settings, set)
      return settingsOut()
    }
    if (is('GET', /^\/status$/)) return status()
    throw only(method, p)
  }
}

// Sample answers for the health page, in the shape of gateway/routes/health.js. Reports are the real ones, and the rest is fixed.
function healthShape(S) {
  const rp = S.reports ??= new Map()
  const one = i => ({ ref: i.ref, id: i.id, kind: i.kind, title: i.title, year: i.year ?? null, lib: 'movies', library: 'Films' })
  const cut = all => ({ count: all.length, items: all })
  const film = n => [...S.items.values()].filter(i => !i.from && i.kind === 'movie')[n]
  const show = n => [...S.items.values()].filter(i => !i.from && i.kind === 'show')[n]
  const reported = [...rp].map(([id, r]) => [S.items.get(id), r]).filter(([i]) => i).map(([i, r]) => ({ ...one(i), ...r }))
  const f = (path, ms, height, size) => ({ path, ms, height, width: Math.round(height * 16 / 9), size })
  return {
    tmdb: true,
    reported: cut(reported),
    nomatch: cut([film(10), film(11)].filter(Boolean).map(one)),
    copies: cut([{ ...one(film(1)), files: [f('/media/films/Salt and Starlight (2022).mkv', 6_300_000, 1080, 6e9), f('/media/films/Salt and Starlight 720p.mp4', 6_900_000, 720, 2e9)], differ: true }]),
    damaged: {
      files: cut([{ path: '/media/films/Broken.mkv', error: 'moov atom not found', size: 1e6, library: 'Films' }]),
      short: cut([{ ...one(film(4)), path: '/media/films/Copper Sky.mkv', ms: 2_400_000, runtime: 6_600_000 }]),
    },
    missing: { ...cut([{ ...one(show(0)), kind: 'show', library: 'Shows', total: 6, lines: ['Season 1: 5, 7 to 10', 'Season 3: not there at all'] }]), misfit: cut([show(2)].filter(Boolean).map(one)) },
  }
}
