// The photo libraries of the mock gateway (docs/PHOTOS.md, "Routes"), with invented photos.
// One guard, may(), decides what a viewer sees, and every viewer route goes through it. What is hidden answers as missing.
// start({photos: true}) seeds three libraries, start({photos: {count: 50000}}) one big one. Hook: POST /mock/photos {vips, ai}.
import { createHash } from 'node:crypto'
import path from 'node:path'

const err = (status, error, message) => Object.assign(new Error(message), { status, error })
const bad = m => err(400, 'bad-request', m)
const hex = (s, n) => createHash('sha256').update(s).digest('hex').slice(0, n)
const NAMES = ['beach', 'harbor', 'lantern', 'orchard', 'market', 'garden', 'bridge', 'snow', 'kitchen', 'train']
const eff = p => p.pick ?? p.best // the owner's choice, else the guess
const DAY = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const ym = t => new Date(t).toISOString().slice(0, 7)
const lastPart = a => a.split('/').pop()

export function makePhotos(S, dir, opt) {
  const libs = [], photos = new Map() // id -> photo
  const scan = { running: false, lib: null, phase: 'files', seen: 0, total: 0, errors: [] }
  const cfg = { vips: true, ai: 'off' }
  let timer = null
  // newest first, and the id breaks a tie: the one total order of every list
  const newest = (a, b) => b.taken - a.taken || (a.id < b.id ? 1 : -1)

  function fill(lib, count, { step = 3.3 * 86400000, from = Date.UTC(2024, 5, 20, 9), per = 40 } = {}) {
    for (let i = 0; i < count; i++) {
      const k = (i * 7 + lib.id.length) % 8, shape = k % 3
      const album = lib.albums ? lib.albums[Math.floor(i / per) % lib.albums.length] : ''
      const p = { id: hex(lib.id + '/' + i, 16), lib: lib.id, album, name: (i % 3 ? 'IMG_' + String(1000 + i) : NAMES[i % NAMES.length]) + '.jpg', taken: Math.round(from - i * step - (i % 5) * 3600000), k, w: shape === 1 ? 3000 : 4000, h: shape === 0 ? 2666 : shape === 1 ? 4500 : 4000 }
      p.tag = hex(p.id + p.name, 12); p.best = i % 4 !== 3; p.pick = null; if (!p.best) p.name = 'Screenshot_' + (1000 + i) + '.png'
      lib.list.push(p); photos.set(p.id, p)
    }
    lib.list.sort(newest)
  }
  const mk = (id, name, saver, profiles, paths) => { const l = { id, name, saver, profiles, paths, list: [] }; libs.push(l); return l }
  if (opt && typeof opt === 'object') fill(mk('archive', 'Archive', 'best', {}, ['/media/archive']), opt.count, { step: 4.7 * 3600000, per: 100 })
  else if (opt) {
    const fam = mk('family', 'Family', 'best', { kid: 'best' }, ['/media/home-videos'])
    fam.albums = ['', 'Summer 2023', 'Birthday', 'Trips/Lisbon']
    fill(fam, 240)
    // near midnight: in UTC these are in May, in a zone east of it the second is in June
    Object.assign(fam.list[0], { best: true, name: 'beach.jpg', taken: Date.UTC(2024, 4, 3, 10), album: '' })
    Object.assign(fam.list[1], { best: true, name: 'night.jpg', taken: Date.UTC(2024, 4, 31, 23, 30), album: 'Birthday' })
    fam.list.sort(newest)
    const tr = mk('travel', 'Travel', 'off', {}, ['/media/music/Pop'])
    tr.albums = ['', 'Alps']
    fill(tr, 60, { from: Date.UTC(2023, 7, 1), per: 20 })
    mk('scans', 'Scans', 'best', {}, ['/media/tv'])
  }
  // The libraries that a profile may see, each with its level: all of it, or the best ones alone.
  const may = (pid, owner) => new Map(libs.filter(l => owner || l.profiles[pid]).map(l => [l.id, owner ? 'all' : l.profiles[pid]]))
  const shown = (l, ok) => ok.get(l.id) === 'all' ? l.list : l.list.filter(eff)
  const thumb = p => `/api/photos/${p.id}/${p.tag}/thumb`
  const out = (p, owner) => ({ id: p.id, lib: p.lib, album: p.album, name: p.name, taken: p.taken, w: p.w, h: p.h, thumb: thumb(p), view: `/api/photos/${p.id}/${p.tag}/view`, ...owner && { best: eff(p), pick: p.pick } })
  const int = (v, def, min, max) => { if (v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw bad('A number is out of range.'); return n }

  function list(q, ok, owner) {
    const lib = q.get('lib'), sort = q.get('sort') ?? 'taken', dir = q.get('dir') ?? 'desc'
    if (!['taken', 'random'].includes(sort) || !['asc', 'desc'].includes(dir)) throw bad('sort is taken or random, dir is asc or desc.')
    const off = int(q.get('offset'), 0, 0, 1e9), lim = int(q.get('limit'), 100, 1, 200), year = int(q.get('year'), null, 0, 3000)
    if (lib && !ok.has(lib)) throw err(404, 'missing', 'Not found.')
    const best = q.get('best')
    if (best !== null && best !== '1' && best !== '0') throw bad('best is 1 or 0.')
    if (best === '0' && !owner) throw err(403, 'forbidden', 'Only the owner can do that.')
    const saver = q.get('saver') === '1'
    const from = libs.filter(l => ok.has(l.id) && (!lib || l.id === lib) && (!saver || l.saver !== 'off'))
    const keep = l => p => (ok.get(l.id) === 'all' || eff(p)) && (!saver || l.saver === 'all' || eff(p)) && (best === null || eff(p) === (best === '1'))
    let all = from.length === 1 ? from[0].list.filter(keep(from[0])) : from.flatMap(l => l.list.filter(keep(l))).sort(newest)
    if (q.has('album')) all = all.filter(p => p.album === q.get('album'))
    const years = [...new Set(all.map(p => new Date(p.taken).getUTCFullYear()))].sort((a, b) => b - a) // before year and q
    if (year !== null) all = all.filter(p => new Date(p.taken).getUTCFullYear() === year)
    const t = (q.get('q') ?? '').trim().toLowerCase()
    if (t) {
      const score = p => (p.name.toLowerCase().includes(t) ? 3 : 0) + (p.album.toLowerCase().includes(t) ? 2 : 0) + (DAY.format(p.taken).toLowerCase().includes(t) || new Date(p.taken).toISOString().startsWith(t) ? 1 : 0)
      all = all.map(p => [score(p), p]).filter(a => a[0]).sort((a, b) => b[0] - a[0] || newest(a[1], b[1])).slice(0, 200).map(a => a[1])
      const at = q.has('at') ? all.findIndex(p => p.id === q.get('at')) : -1
      return { total: all.length, items: all.slice(off, off + lim).map(p => out(p, owner)), years, months: [], at: at < 0 ? null : at, ai: false }
    }
    if (sort === 'random') return { total: all.length, items: all.map(p => [Math.random(), p]).sort((a, b) => a[0] - b[0]).slice(0, lim).map(a => out(a[1], owner)), years, months: [], at: null, ai: false }
    if (dir === 'asc') all = all.slice().reverse()
    let months = []
    if (off === 0) { const c = new Map(); for (const p of all) c.set(ym(p.taken), (c.get(ym(p.taken)) ?? 0) + 1); months = [...c] }
    const at = q.has('at') ? all.findIndex(p => p.id === q.get('at')) : -1
    return { total: all.length, items: all.slice(off, off + lim).map(p => out(p, owner)), years, months, at: at < 0 ? null : at, ai: false }
  }

  function albums(q, ok) {
    const lib = q.get('lib')
    if (lib && !ok.has(lib)) throw err(404, 'missing', 'Not found.')
    const rows = new Map()
    for (const l of libs) if (ok.has(l.id) && (!lib || l.id === lib)) for (const p of shown(l, ok)) { // newest first
      const k = l.id + '\0' + p.album, r = rows.get(k) ?? rows.set(k, { album: p.album, name: p.album ? lastPart(p.album) : l.name, count: 0, cover: thumb(p), from: p.taken, to: p.taken }).get(k)
      r.count++; r.from = Math.min(r.from, p.taken)
    }
    return [...rows.values()].sort((a, b) => b.to - a.to)
  }

  const adminLib = l => ({ id: l.id, name: l.name, paths: l.paths, profiles: l.profiles, saver: l.saver, count: l.list.length, best: l.list.filter(eff).length, failed: l.failed ?? 0 })
  const nested = (a, c) => a === c || a.startsWith(c + '/') || c.startsWith(a + '/')
  function check(b, l) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('The body must be an object.')
    const o = {}
    if (!l || 'name' in b) { if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) throw bad('name is not valid.'); o.name = b.name.trim() }
    if (!l || 'paths' in b) {
      if (!Array.isArray(b.paths) || !b.paths.length || b.paths.length > 20 || !b.paths.every(p => typeof p === 'string' && p.startsWith('/') && !p.includes('\0'))) throw bad('Give at least one folder.')
      o.paths = [...new Set(b.paths.map(p => S.dirOf(p) ?? (() => { throw bad('One of the folders is not a folder.') })()))]
      const others = libs.filter(x => x !== l).flatMap(x => x.paths)
      if (o.paths.some((a, i) => others.some(c => nested(a, c)) || o.paths.some((c, j) => j !== i && nested(a, c)))) throw err(409, 'conflict', 'A photo folder may not hold or lie in another photo folder.')
    }
    if ('profiles' in b) {
      const x = b.profiles
      if (!x || typeof x !== 'object' || Array.isArray(x) || !Object.entries(x).every(([k, v]) => S.profiles.some(y => y.id === k) && (v === 'all' || v === 'best'))) throw bad('profiles is not valid.')
      o.profiles = { ...x }
    }
    if ('saver' in b) { if (!['best', 'all', 'off'].includes(b.saver)) throw bad('saver is best, all or off.'); o.saver = b.saver }
    return o
  }
  function startScan(id) {
    if (id !== undefined && id !== null && !libs.some(l => l.id === id)) throw err(404, 'missing', 'No such library.')
    if (scan.running) throw err(409, 'busy', 'A scan is already running.')
    Object.assign(scan, { running: true, lib: id ?? null, phase: 'files', seen: 0, total: 20, errors: [] })
    S.emit('photos', { ...scan })
    timer = setInterval(() => {
      scan.seen += 5
      if (scan.seen >= scan.total) {
        scan.running = false; clearInterval(timer)
        for (const l of libs) if (!l.list.length && (!id || l.id === id)) fill(l, 30) // what a new library finds
      }
      S.emit('photos', { ...scan })
      if (!scan.running) S.emit('library')
    }, S.scanMs ?? 300)
    return { ok: true }
  }

  // Returns undefined for a route that is not ours. A picture answers {file}.
  function call(method, p, q, body, { pid, owner }) {
    if (p === '/mock/photos') { Object.assign(cfg, body); return { ok: true } }
    let m
    if (p.startsWith('/api/admin/photos')) {
      if (!owner) throw err(403, 'forbidden', 'Only the owner can do that.')
      if (p === '/api/admin/photos' && method === 'GET') return { vips: cfg.vips, ai: cfg.ai, libs: libs.map(adminLib), scan: { ...scan, errors: [...scan.errors] } }
      if (p === '/api/admin/photos' && method === 'POST') {
        const l = { id: hex(String(Math.random()), 16), saver: 'best', profiles: {}, list: [], ...check(body) }
        libs.push(l); S.emit('library'); startScan(l.id)
        return adminLib(l)
      }
      if (p === '/api/admin/photos/scan' && method === 'POST') return startScan(body?.id)
      if ((m = /^\/api\/admin\/photos\/(\w+)\/(\w+)$/.exec(p)) && method === 'PUT') {
        const x = photos.get(m[2])
        if (!x || x.lib !== m[1]) throw err(404, 'missing', 'Not found.')
        if (!body || ![true, false, null].includes(body.pick)) throw bad('pick is true, false or null.')
        x.pick = body.pick
        return out(x, true)
      }
      if ((m = /^\/api\/admin\/photos\/(\w+)$/.exec(p))) {
        const l = libs.find(x => x.id === m[1])
        if (!l) throw err(404, 'missing', 'No such library.')
        if (method === 'PUT') { Object.assign(l, check(body, l)); S.emit('library'); return adminLib(l) }
        if (method === 'DELETE') { for (const x of l.list) photos.delete(x.id); libs.splice(libs.indexOf(l), 1); S.emit('library'); return { ok: true } }
      }
      return undefined
    }
    const ok = may(pid, owner)
    if (p === '/api/photos/libraries') return libs.filter(l => ok.has(l.id) && (owner || shown(l, ok).length)).sort((a, b) => a.name.localeCompare(b.name)).map(l => ({ id: l.id, name: l.name, count: shown(l, ok).length, cover: shown(l, ok)[0] ? thumb(shown(l, ok)[0]) : null }))
    if (p === '/api/photos') return list(q, ok, owner)
    if (p === '/api/photos/albums') return albums(q, ok)
    if ((m = /^\/api\/photos\/(\w+)\/(\w+)\/(thumb|view)$/.exec(p))) {
      const x = photos.get(m[1])
      if (!x || !ok.has(x.lib) || (ok.get(x.lib) !== 'all' && !eff(x)) || x.tag !== m[2]) throw err(404, 'missing', 'Not found.')
      return { file: path.join(dir, `${x.k}-${m[3]}.jpg`) }
    }
    return undefined
  }
  return { call }
}
