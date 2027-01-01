// A stand-in for the gateway, so the client can be built and tested alone.
// It implements docs/API.md section 5 with invented titles, generated SVG art
// and one real clip (made by make-media.sh). Standard library only.
//
//   node mock/server.js            serves dist/ and the API on a free port
//
// Test hooks, not part of the API: POST /mock/approve (approve a pairing),
// POST /mock/drop-sessions (forget every play session), POST /mock/revoke
// (answer progress with 403), POST /mock/hold {iid, entries: [{from, twin, rating, labels}]} (limits that an item holds from others), POST /mock/config {tmdbKey, subsKey, subsScenario: ok|none|daily|fail, agent, ffmpeg, wire, artProblems} (what /api/admin/status and settings report).
// Rooms for watching together, and the hooks that make another member act: see mock/rooms.js.
// start({music: true}) adds a music library, an invented catalog of artists, albums and tracks (docs/MUSIC.md). Its hooks:
// GET /mock/peak (most sessions open at once), GET /mock/caps (the caps of the last play request), GET /mock/plays (tracks played to the end), and POST /mock/config {badTracks: [ids]}
// (those tracks answer play with 404).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { makeAccess } from './access.js'
import { makeAdmin } from './admin.js'
import { makeRooms } from './rooms.js'
import { makePhotos } from './photos.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(here, '..', 'dist')
const MEDIA = path.join(here, 'media')
const MUSIC = path.join(here, 'music') // made by make-media.sh
const CODE = 'lidlut-tabwed-pillex-ridrup'
const PIN = '1234'
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; frame-src https://www.youtube-nocookie.com"
const CLIP = 40000
const NO_LIMITS = { libs: [], items: [], age: null, unrated: false, allow: [], block: [], downloads: false, height: null, streams: null, until: null, folders: [] }

// ---- invented catalog ----
const PEOPLE = ['Ana Moreau', 'Idris Vale', 'Mei Tanaka', 'Tomas Brandt', 'Noor Haddad', 'Finn Okafor', 'Lena Sorokin', 'Caro Jimenez']
const pick = (i, n) => Array.from({ length: n }, (_, k) => PEOPLE[(i * 3 + k * 2) % PEOPLE.length])
const lorem = [
  'A lighthouse keeper finds a door that was never there and the sea begins to answer her letters.',
  'Two rivals share one rowboat and one secret across a very long winter on the water.',
  'When the last night ferry leaves, a stranger on the deck knows everyone\u2019s name.',
  'An old orchard, a stubborn grandson and the summer that nobody forgets.',
  'A copper sky over the colony, and a signal that should not exist.',
  'A mapmaker\u2019s daughter follows her father\u2019s blank charts to the edge of the known world.',
  'The tide goes out too far, and something walks in behind it.',
  'A road trip, a dented van and a town that keeps changing its name.',
  'Small paper creatures build a moon out of everything we throw away.',
  'A pilot drifts alone, and the voice on the radio is her own.',
  'A quiet story about a loud family.',
  'Three friends, one lighthouse and a mystery that is mostly weather.',
]
const MOVIES = [
  ['lantern', 'The Lantern Keepers', 2019, 'PG-13', ['Drama', 'Fantasy'], 1, 'Light the way home'],
  ['salt', 'Salt and Starlight', 2022, 'PG', ['Romance', 'Drama'], 1, ''],
  ['ferry', 'Night Ferry to Anwen', 2017, 'R', ['Thriller'], 1, 'Everyone is a passenger'],
  ['orchard', 'A Quiet Orchard', 2008, 'G', ['Family'], 0, ''],
  ['copper', 'Copper Sky', 2021, 'PG-13', ['Sci-Fi'], 1, 'Listen'],
  ['carto', 'The Cartographer\u2019s Daughter', 2014, 'PG', ['Adventure'], 1, ''],
  ['hollow', 'Hollow Tide', 2023, 'R', ['Horror', 'Thriller'], 1, 'It follows the water'],
  ['marigold', 'Marigold Road', 2011, 'PG', ['Comedy'], 0, ''],
  ['moons', 'Paper Moons', 2016, 'G', ['Animation', 'Family'], 1, ''],
  ['vesper', 'Vesper', 2020, 'PG-13', ['Sci-Fi', 'Drama'], 1, 'Alone is a relative word'],
  ['bell', 'The Bell Ringer of Ash Lane', 2005, 'PG', ['Drama'], 1, ''],
  ['dune', 'Low Tide Sundays', 2013, 'PG', ['Comedy', 'Drama'], 0, ''],
]
const SHOWS = [
  ['harbor', 'Harbor Lights', 2021, 'TV-14', ['Drama', 'Mystery'], 1, [4, 3]],
  ['winter', 'The Long Winter', 2018, 'TV-MA', ['Drama'], 1, [4]],
  ['kestrel', 'Kestrel Hill', 2015, 'TV-PG', ['Comedy'], 0, [3]],
]
const EPS = ['The Lamp', 'Low Water', 'A Letter Unsent', 'Salt Wind', 'The Visitor', 'Ropes and Knots', 'Slack Tide', 'Homecoming']

const items = new Map()
let added = 1766966400000
const add = o => { o.added = added -= 3600000; items.set(o.id, o); return o }
const base = (id, o) => ({ id, ref: '~fed:' + id, ship: '~fed', from: null, year: null, rating: null, index: null, genres: [], collections: [], labels: [], tagline: '', summary: '', studio: 'Fjord Pictures', duration: 0, height: 1080, parent: null, ...o })
MOVIES.forEach(([id, title, year, rating, genres, art, tagline], i) => add(base(id, {
  lib: 'movies', kind: 'movie', title, year, rating, genres, art, tagline, summary: lorem[i % lorem.length], duration: (84 + i * 7) * 60000,
  people: pick(i, 4).map((n, k) => ({ name: n, role: k ? ['Mara', 'Joss', 'The Captain', 'Pell'][k] : 'Lead', job: k === 3 ? 'director' : 'actor' })),
  direct: id === 'orchard',
})))
SHOWS.forEach(([id, title, year, rating, genres, art, seasons], i) => {
  add(base(id, { lib: 'shows', kind: 'show', title, year, rating, genres, art, summary: lorem[(i + 3) % lorem.length], people: pick(i + 2, 3).map(n => ({ name: n, role: 'Regular', job: 'actor' })) }))
  seasons.forEach((n, s) => {
    const sid = `${id}s${s + 1}`
    add(base(sid, { lib: 'shows', kind: 'season', parent: id, index: s + 1, title: 'Season ' + (s + 1), year: year + s, rating, art: 0, people: [] }))
    for (let e = 0; e < n; e++) add(base(`${sid}e${e + 1}`, { lib: 'shows', kind: 'episode', parent: sid, index: e + 1, title: EPS[(e + s * 3) % EPS.length], rating, art, summary: lorem[(e + s + i) % lorem.length], duration: (41 + e) * 60000, people: [] }))
  })
})
;[['reef', 'Reef Notes', 2020, 'PG', ['Documentary']], ['glass', 'The Glass Orchard', 2018, 'PG-13', ['Drama']], ['tern', 'Arctic Tern', 2022, 'G', ['Documentary']]].forEach(([id, title, year, rating, genres], i) =>
  add(base(id, { lib: 'films', kind: 'movie', ship: '~pel', ref: '~pel:' + id, from: '~pel', title, year, rating, genres, art: 1, summary: lorem[(i + 6) % lorem.length], duration: 5400000, people: [] })))

for (const id of ['lantern', 'harbor', 'copper', 'salt']) items.get(id).trailer = 'aqz-KE-bpKQ' // a public short film, as a real key looks
for (const id of ['lantern', 'vesper', 'copper']) items.get(id).collections = ['Lighthouse Cycle']
for (const id of ['salt', 'moons']) items.get(id).collections = ['Cozy Nights']
for (const id of ['lantern', 'harbor']) items.get(id).labels = ['staff-pick']
items.get('marigold').labels = ['from-file'] // a label that comes with the file, for the bulk tags that must keep it
// Music, seeded only when a test asks for it, so the other tests keep their libraries.
// [artist id, name, rating, ship, [[album id, title, year, genres, [[track title, format, artist or null]]]]]
const MUSIC_CATALOG = [
  ['saltchoir', 'The Salt Choir', null, null, [
    ['saltchoir_tides_2019', 'Tides', 2019, ['Folk'], [['Low Water', 'mp3'], ['Kelp Hymn', 'mp3'], ['Lantern Song', 'flac'], ['Last Ferry', 'wma']]],
    ['saltchoir_light_2022', 'Salt Light', 2022, ['Folk', 'Ambient'], [['Morning Net', 'mp3'], ['Gull Count', 'mp3'], ['Slack Water', 'mp3']]]]],
  ['vale', 'Marguerite Vale', 'G', null, [
    ['vale_lanterns_2021', 'Paper Lanterns', 2021, ['Lullaby'], [['Moon Song', 'mp3'], ['Two Rivers', 'mp3', 'Idris Vale'], ['Small Boat', 'mp3']]]]],
  ['various', 'Various Artists', null, null, [
    ['various_mixtape_2020', 'Harbor Mixtape', 2020, ['Pop'], [['Dock Light', 'mp3', 'Ana Moreau'], ['Rope and Rain', 'mp3', 'Finn Okafor'], ['Gull Radio', 'mp3', 'Mei Tanaka']]]]],
  ['ines', 'Ines Park', null, '~pel', [
    ['ines_harbor_2023', 'Cold Harbor', 2023, ['Jazz'], [['Frost Pier', 'm4a'], ['Iron Tide', 'm4a']]]]],
]
function seedMusic() {
  const ids = []
  let when = 1760000000000
  const put = o => { o.added = when -= 3600000; items.set(o.id, o); ids.push(o.id) }
  const mk = (id, ship, o) => base(id, { lib: ship === '~pel' ? 'tunes' : 'music', ship, ref: ship + ':' + id, from: ship === '~pel' ? ship : null, studio: '', height: 0, ...o })
  for (const [aid, name, rating, from, albums] of MUSIC_CATALOG) {
    const ship = from ?? '~fed'
    put(mk(aid, ship, { kind: 'artist', title: name, rating, art: 1, people: [] }))
    for (const [bid, title, year, genres, tracks] of albums) {
      put(mk(bid, ship, { kind: 'album', parent: aid, title, year, rating, genres, art: 1, studio: 'Harbor Records', people: [] }))
      tracks.forEach(([tt, fmt, by], k) => put(mk(`${bid}_${String(k + 1).padStart(2, '0')}`, ship, {
        kind: 'track', parent: bid, index: k + 1, title: tt, fmt, rating, genres, duration: 8000, art: 0,
        sort: String(100 + k + 1) + tt.toLowerCase(), people: by ? [{ name: by, role: '', job: 'artist' }] : [],
      })))
    }
  }
  return ids
}
const AGES = { G: 0, 'TV-Y': 0, PG: 10, 'TV-PG': 10, 'PG-13': 13, 'TV-14': 14, R: 17, 'TV-MA': 17 }
const kids = new Set(['G', 'PG', 'TV-Y', 'TV-PG'])
const isM = c => c.kind === 'artist' || c.kind === 'album' || c.kind === 'track'
// Music is rare with a rating. With none it is unrated, so a profile with an age limit does not get it.
const childSafe = c => (isM(c) ? !!c.rating && kids.has(c.rating) : !c.rating || kids.has(c.rating))
// The folders at the start. `to` lists the profiles that are granted one, the owner sees all.
const folders = [
  { fid: 'cozyfolder01', name: 'Cozy', parent: null, items: ['~fed:salt'], to: ['kid', 'guest'] },
  { fid: 'cozysub00001', name: 'Cozy Sub', parent: 'cozyfolder01', items: ['~fed:moons'], to: ['kid', 'guest'] },
  { fid: 'privatefold1', name: 'Private', parent: null, items: ['~fed:lantern'], to: [] },
]
// What a TMDB lookup would add, for a few titles only: a picture for each actor. Other titles have none.
const FACED = ['lantern', 'vesper', 'harbor']
const faceTag = name => createHash('sha256').update('photo|' + name).digest('hex').slice(0, 12)
const facesOf = c => (FACED.includes(c.id) ? Object.fromEntries(c.people.filter(p => p.job === 'actor').map(p => [p.name, '/api/person/photo/' + faceTag(p.name)])) : null)
const byRef = ref => [...items.values()].find(i => i.ref === ref)
const eps = sid => [...items.values()].filter(i => i.parent === sid)
const lastEpisodes = () => [...items.values()].filter(i => i.kind === 'episode')

// ---- generated art ----
function rng(seed) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) + 1013904223), ((h >>> 0) % 100000) / 100000)
}
function svgArt(kind, key) {
  const [W, H] = kind === 'poster' ? [400, 600] : kind === 'square' ? [400, 400] : [1280, 720]
  const r = rng(key + kind)
  const hue = 205 + Math.floor(r() * 140)
  const sunX = W * (0.2 + r() * 0.6), sunY = H * (kind === 'backdrop' ? 0.5 : 0.42)
  let ridges = ''
  for (let k = 0; k < 4; k++) {
    let d = `M0 ${H}`
    const base = H * (0.58 + k * 0.1), amp = H * (0.12 - k * 0.015)
    for (let x = 0; x <= W + 40; x += W / 12) d += ` L${x.toFixed(0)} ${(base - r() * amp).toFixed(0)}`
    ridges += `<path d="${d} L${W} ${H}Z" fill="hsl(${hue} ${32 - k * 4}% ${22 - k * 5}%)"/>`
  }
  let stars = ''
  for (let k = 0; k < 24; k++) stars += `<circle cx="${(r() * W).toFixed(0)}" cy="${(r() * H * 0.4).toFixed(0)}" r="${(0.6 + r() * 1.3).toFixed(1)}" fill="#fff" opacity="${(0.3 + r() * 0.6).toFixed(2)}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>
<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue} 50% 12%)"/><stop offset="0.7" stop-color="hsl(${hue + 45} 55% 36%)"/><stop offset="1" stop-color="hsl(25 80% 60%)"/></linearGradient>
<radialGradient id="g"><stop offset="0" stop-color="#ffd9a0"/><stop offset="0.25" stop-color="#ffb066" stop-opacity=".8"/><stop offset="1" stop-color="#ff8a4a" stop-opacity="0"/></radialGradient></defs>
<rect width="${W}" height="${H}" fill="url(#s)"/>${stars}<circle cx="${sunX.toFixed(0)}" cy="${sunY.toFixed(0)}" r="${(H * 0.32).toFixed(0)}" fill="url(#g)"/><circle cx="${sunX.toFixed(0)}" cy="${sunY.toFixed(0)}" r="${(H * 0.07).toFixed(0)}" fill="#ffe2b8"/>${ridges}</svg>`
}

// ---- helpers ----
const send = (res, code, body, type = 'application/json', extra = {}) => {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store', ...extra })
  res.end(data)
}
const fail = (res, code, error, message) => send(res, code, { error, message })
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.m4s': 'video/iso.segment', '.m3u8': 'application/vnd.apple.mpegurl', '.json': 'application/json', '.jpg': 'image/jpeg' }

function sendFile(req, res, file, headers = {}) {
  let st
  try { st = fs.statSync(file) } catch { return false }
  if (!st.isFile()) return false
  const type = TYPES[path.extname(file)] || 'application/octet-stream'
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '')
  let [a, b] = [0, st.size - 1]
  if (m && (m[1] || m[2])) { a = m[1] ? +m[1] : st.size - +m[2]; b = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1 }
  if (a > b || a >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); res.end(); return true }
  res.writeHead(m ? 206 : 200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, ...(m ? { 'Content-Range': `bytes ${a}-${b}/${st.size}` } : {}), ...headers })
  if (req.method === 'HEAD') return res.end(), true
  fs.createReadStream(file, { start: a, end: b }).pipe(res)
  return true
}

// libs: how many extra, empty libraries the owner sees (for a crowded phone bar).
export function start({ port = 0, state = 'ok', libs: extra = 0, music = false, photos: photoSeed = false } = {}) {
  const musicIds = music ? seedMusic() : []
  let peak = 0
  let lastCaps = null
  const plays = new Map()   // track ref -> times it played to its end
  const devices = new Map()  // token -> {owner, profile}
  const pairs = new Map()    // poll secret -> {approved}
  const sessions = new Map() // id -> ref
  const meta = new Map()     // id -> {pid, mode, since}
  const watch = new Map()    // ref -> {pos,duration,done}
  const later = new Set()
  const lists = new Map()    // profile -> Map(id -> {name, items})
  const sse = new Set()
  let revoked = false
  const stopped = new Set() // told why once, then forgotten, as the gateway does
  const profiles = [
    { id: 'owner', name: 'Sam', color: '#c9733a', pin: false, owner: true, limits: { ...NO_LIMITS, libs: null } },
    { id: 'kid', name: 'Juniper', color: '#4f7cac', pin: true, owner: false, limits: { ...NO_LIMITS, libs: null, age: 8, allow: [], block: ['scary'] } },
    { id: 'guest', name: 'Guest', color: '#7a6a9c', pin: false, owner: false, limits: { ...NO_LIMITS, libs: ['~fed:movies'] } },
  ]
  const pins = new Map([['kid', PIN]])
  let nextDevice = 1
  const newDevice = o => ({ id: 'dev' + nextDevice++, created: Date.now(), seen: Date.now(), profiles: [], ...o })
  devices.set('seeded', newDevice({ owner: false, profile: null, name: 'Living room TV', profiles: ['kid', 'guest'] }))
  const config = { tmdbKey: false, agent: true, ffmpeg: true, badTracks: [], subsKey: false, subsScenario: 'ok' }
  const subsHave = new Map() // ref -> the tracks that were downloaded, oldest first
  let subsLeft = 20
  const musicLibs = music ? ['~fed:music', '~pel:tunes'] : []
  const T0 = Date.now() - 86400000
  watch.set('~fed:lantern', { pos: 17000, duration: CLIP, done: false, at: T0 + 3000 })
  watch.set('~fed:vesper', { pos: 30000, duration: CLIP, done: false, at: T0 + 2000 })
  watch.set('~fed:harbors1e1', { pos: 0, duration: CLIP, done: true, at: T0 + 1000 })
  later.add('~fed:ferry')

  const emit = (t, data = {}) => sse.forEach(r => r.write(`event: ${t}\ndata: ${JSON.stringify(data)}\n\n`))
  const cookie = req => /(?:^|; )kinora=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1]
  // A profile that a test makes is held to its limits and groups. The three at the start only have the age rule.
  const age = p => access.visible(p)

  const card = c0 => {
    const c = adminState.retitled.has(c0.id) ? { ...c0, ...adminState.retitled.get(c0.id) } : c0 // a new match changes this mock only, not the catalog that tests share
    const w = watch.get(c.ref) || null
    const out = {
      ref: c.ref, ship: c.ship, from: c.from, id: c.id, kind: c.kind, title: c.title, year: c.year, rating: c.rating, index: c.index,
      genres: c.genres, people: c.people, tagline: c.tagline, summary: c.summary, studio: c.studio, duration: c.duration, height: c.height, added: c.added,
      art: {}, watch: w && { pos: w.pos, duration: w.duration, done: w.done }, later: later.has(c.ref), labels: c.labels ?? [], collections: c.collections ?? [], sort: c.sort ?? c.title.toLowerCase(),
    }
    const tag = 'a1b2c3d4'
    const mine = k => adminState.mine.get(c.id)?.[k] ?? tag
    if (c.art) { if (c.kind !== 'episode') out.art.poster = `/api/art/${c.ref}/poster/${mine('poster')}`; if (!isM(c) && c.kind !== 'episode') out.art.backdrop = `/api/art/${c.ref}/backdrop/${mine('backdrop')}`; if (c.kind === 'episode') out.art.thumb = `/api/art/${c.ref}/thumb/${mine('thumb')}` }
    if (c.kind === 'episode') { const s = items.get(c.parent); out.show = items.get(s?.parent)?.title ?? null; out.season = s?.index ?? null }
    if (c.kind === 'show' || c.kind === 'season') out.unwatched = lastEpisodes().filter(e => inShow(e, c) && !watch.get(e.ref)?.done).length
    return out
  }
  const adminState = {
    pics: new Map(), mine: new Map(), retitled: new Map(), ship: '~fed', items, profiles, pins, devices, pairs, sessions, meta, emit, card,
    get tmdbKey() { return config.tmdbKey }, get subsKey() { return config.subsKey }, get agent() { return config.agent }, get ffmpeg() { return config.ffmpeg }, get wire() { return config.wire }, get artProblems() { return config.artProblems },
  }
  adminState.legacy = pid => (pid === 'kid' ? childSafe : () => true)
  const admin = makeAdmin(adminState)
  const access = makeAccess(adminState, folders)
  adminState.dropMember = access.dropMember
  for (const f of folders) if (!f.parent) for (const id of f.to) { const l = profiles.find(x => x.id === id).limits; l.folders = [...l.folders, f.fid] } // a new list, since NO_LIMITS has one for all
  const photos = makePhotos(adminState, path.join(MEDIA, 'photos'), photoSeed)
  const rooms = makeRooms({ ship: '~fed', emit, byRef, card, config })
  if (music) adminState.libs.push({ lid: 'music', name: 'Music', kind: 'music', paths: ['/media/music'] })
  const inShow = (e, c) => (c.kind === 'season' ? e.parent === c.id : items.get(items.get(e.parent)?.parent)?.id === c.id)
  const shown = pid => [...items.values()].filter(age(pid))
  const siblings = c => {
    const show = items.get(items.get(c.parent)?.parent)
    return lastEpisodes().filter(e => items.get(items.get(e.parent)?.parent) === show)
  }

  const handle = (req, res) => {
    const url = new URL(req.url, 'http://x')
    const p = url.pathname, q = url.searchParams
    if (!p.startsWith('/api/') && !p.startsWith('/mock/')) return serveStatic(req, res, p)
    const method = req.method
    const token = cookie(req)
    const dev = token && devices.get(token)
    // the owner's picture is the raw body and not JSON, as in the gateway
    const raw = method === 'PUT' && /^\/api\/admin\/items\/[^/]+\/art\/\w+$/.test(p)
    const finish = (body, bytes) => {
      if (raw) return route({ raw: bytes })
      const json = () => { try { return body.length ? JSON.parse(body) : {} } catch { return null } }
      route(json())
    }
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => finish(raw ? '' : Buffer.concat(chunks).toString(), Buffer.concat(chunks)))

    function route(body) {
      if (body === null) return fail(res, 400, 'bad', 'That request was not understood.')
      const isBeacon = /^\/api\/play\/[\w]+\/stop$/.test(p)
      if (method !== 'GET' && method !== 'HEAD' && !p.startsWith('/mock/') && req.headers['x-kinora'] !== '1' && !isBeacon) return fail(res, 403, 'header', 'Missing header.')
      if (p === '/mock/approve') { for (const v of pairs.values()) v.approved = true; return send(res, 200, { ok: true }) }
      if (p === '/mock/drop-sessions') { sessions.clear(); return send(res, 200, { ok: true }) }
      if (p === '/mock/sessions') return send(res, 200, [...sessions.keys()])
      if (p === '/mock/caps') return send(res, 200, lastCaps)
      if (p === '/mock/peak') return send(res, 200, { peak })
      if (p === '/mock/plays') return send(res, 200, Object.fromEntries(plays))
      if (p === '/mock/hold') { adminState.hold(body.iid, body.entries); return send(res, 200, { ok: true }) }
      if (p === '/mock/photos') return send(res, 200, photos.call(method, p, q, body, {}))
      if (p === '/mock/config') { Object.assign(config, body); return send(res, 200, { ok: true }) }
      if (p === '/mock/stop') { for (const id of sessions.keys()) stopped.add(id); return send(res, 200, { ok: true }) }
      if (p.startsWith('/mock/room')) {
        try { return send(res, 200, rooms.hook(method, p, body)) } catch (e) { if (!e.status) throw e; return fail(res, e.status, e.error, e.message) }
      }
      if (p === '/mock/revoke') { revoked = true; return send(res, 200, { ok: true }) }
      if (p === '/api/me') {
        if (state !== 'ok') return send(res, 200, { ship: '~fed', state })
        if (!dev) return send(res, 200, { ship: '~fed', state: 'login' })
        return send(res, 200, {
          ship: '~fed', state: 'ok', owner: dev.owner, device: { id: dev.id, name: dev.name }, profile: dev.profile,
          profiles: profiles.filter(x => dev.owner || (!x.owner && (!dev.profiles?.length || dev.profiles.includes(x.id)))).map(x => ({ id: x.id, name: x.name, color: x.color, pin: pins.has(x.id), owner: x.owner })),
        })
      }
      if (p === '/api/login' && method === 'POST') {
        if (body.code !== CODE) return fail(res, 401, 'denied', 'That code is not right. Check it with |code on your ship.')
        const t = randomBytes(8).toString('hex')
        devices.set(t, newDevice({ owner: true, profile: null, name: String(body.name || 'device') }))
        return send(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': `kinora=${t}; HttpOnly; SameSite=Strict; Path=/` })
      }
      if (p === '/api/logout' && method === 'POST') { devices.delete(token); return send(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': 'kinora=; Max-Age=0; Path=/' }) }
      if (p === '/api/pair' && method === 'POST') {
        const poll = randomBytes(8).toString('hex')
        pairs.set(poll, { approved: false, code: 'K7Q2MX', name: String(body.name || 'device') })
        return send(res, 200, { code: 'K7Q2MX', poll })
      }
      const pm = /^\/api\/pair\/(\w+)$/.exec(p)
      if (pm) {
        const v = pairs.get(pm[1])
        if (!v) return send(res, 200, { state: 'gone' })
        if (!v.approved) return send(res, 200, { state: 'waiting' })
        pairs.delete(pm[1])
        const t = randomBytes(8).toString('hex')
        devices.set(t, newDevice({ owner: false, profile: null, name: v.name, profiles: v.profiles ?? [] }))
        return send(res, 200, { state: 'ok' }, 'application/json', { 'Set-Cookie': `kinora=${t}; HttpOnly; SameSite=Strict; Path=/` })
      }
      if (!dev) return fail(res, 401, 'login', 'Sign in first.')
      if (p === '/api/profile' && method === 'POST') {
        const pr = profiles.find(x => x.id === body.id && (dev.owner || (!x.owner && (!dev.profiles?.length || dev.profiles.includes(x.id)))))
        if (!pr) return fail(res, 403, 'profile', 'You cannot use that profile here.')
        if (pins.has(pr.id) && body.pin !== pins.get(pr.id)) return fail(res, 403, 'pin', 'That PIN is not right.')
        dev.profile = pr.id
        return send(res, 200, { ok: true })
      }
      if (!dev.profile) return fail(res, 403, 'profile', 'Choose a profile first.')
      const pid = dev.profile
      if (/^\/api\/(folders(\/|$)|admin\/(groups|access)(\/|$))/.test(p) || (p === '/api/admin/would' && body?.actions !== undefined)) {
        const owner = dev.owner && !!profiles.find(x => x.id === pid)?.owner
        return access.call(method, p, q, body, { pid, owner }).then(r => r === undefined ? fail(res, 404, 'missing', 'Not found.') : send(res, 200, r), e => { if (!e.status) throw e; send(res, e.status, { error: e.error, message: e.message, refs: e.refs }) })
      }
      if (/^\/api\/(photos(\/|$)|admin\/photos(\/|$))/.test(p)) {
        try {
          const r = photos.call(method, p, q, body, { pid, owner: dev.owner && !!profiles.find(x => x.id === pid)?.owner })
          if (r === undefined) return fail(res, 404, 'missing', 'Not found.')
          if (r.file) return sendFile(req, res, r.file, { 'Cache-Control': 'private, max-age=31536000, immutable' }) || fail(res, 404, 'missing', 'No photos. Run make-media.sh.')
          return send(res, 200, r)
        } catch (e) { if (!e.status) throw e; return fail(res, e.status, e.error, e.message) }
      }
      if (p.startsWith('/api/admin/')) {
        if (!dev.owner || !profiles.find(x => x.id === pid)?.owner) return fail(res, 403, 'forbidden', 'Only the owner can do that.')
        const pv = /^\/api\/admin\/items\/([^/]+)\/art\/\w+\/choices\/preview$/.exec(p)
        if (pv && method === 'GET') return send(res, 200, svgArt('poster', pv[1] + q.get('path')), 'image/svg+xml')
        const mp = /^\/api\/admin\/items\/([^/]+)\/match\/poster$/.exec(p)
        if (mp && method === 'GET') { // only a poster that the last answer of the match search gave
          if (!/^\/[A-Za-z0-9_-]{1,80}\.jpg$/.test(q.get('path') ?? '') || !(adminState.shownPosters ??= new Set()).has(mp[1] + q.get('path'))) return fail(res, 400, 'bad-request', 'That is not one of the pictures.')
          return send(res, 200, svgArt('poster', mp[1] + q.get('path')), 'image/svg+xml', { 'Cache-Control': 'private, max-age=3600' })
        }
        try { return send(res, 200, admin(method, p.slice('/api/admin'.length), q, method === 'GET' || method === 'DELETE' ? undefined : body, dev)) }
        catch (e) { if (!e.status) throw e; return fail(res, e.status, e.error, e.message) }
      }
      const ok = c => c && age(pid)(c)
      const C = card
      // subtitles from the internet: the owner, our own films and episodes, and what config.subsScenario says
      const sm0 = /^\/api\/subs\/([^/]+)$/.exec(p)
      if (sm0) {
        if (!dev.owner || !profiles.find(x => x.id === pid)?.owner) return fail(res, 403, 'forbidden', 'Only the owner can do that.')
        const ref = decodeURIComponent(sm0[1]), c = byRef(ref)
        if (!ok(c) || c.from || (c.kind !== 'movie' && c.kind !== 'episode')) return fail(res, 404, 'missing', 'No such film or episode.')
        const have = subsHave.get(ref) ?? [], on = config.subsKey && !!adminState.subsOn(), daily = config.subsScenario === 'daily'
        const lang = (method === 'GET' ? q.get('lang') : body?.lang) ?? 'en'
        const file = method === 'GET' ? null : method === 'POST' ? body?.file : Number(q.get('file'))
        if (typeof lang !== 'string' || !/^[a-z]{2,3}(-[a-z]{2})?$/i.test(lang)) return fail(res, 400, 'bad-request', 'That is not a language code.')
        if (method === 'GET') {
          const hit = [[11, 'Harbor.Lights.2001.1080p.BluRay.x264', false, 1840], [12, 'Harbor.Lights.2001.720p.WEB-DL', true, 420], [13, 'Harbor Lights 2001 DVDRip', false, 95]]
          return send(res, 200, { on, key: !!config.subsKey, lang, have, left: !on ? null : daily ? 0 : subsLeft, daily: on && daily ? { until: Date.now() + 3600e3 } : null,
            results: !on || config.subsScenario === 'none' ? [] : hit.map(([f, release, hi, downloads]) => ({ file: f, lang, release, hi, downloads, have: have.some(h => h.lang === lang && h.file === f) })) })
        }
        if (method === 'POST') {
          if (!config.subsKey) return fail(res, 409, 'no-key', 'No OpenSubtitles key is set in the config file.')
          if (!on) return fail(res, 409, 'subs-off', 'Subtitles from the internet are switched off in the settings.')
          if (!Number.isSafeInteger(file) || file < 1) return fail(res, 400, 'bad-request', 'That is not a file number.')
          if (daily) return fail(res, 429, 'daily', 'The downloads of the day are used up. They come back tomorrow.')
          if (config.subsScenario === 'fail') return fail(res, 502, 'provider', 'OpenSubtitles did not answer, or the answer cannot be used. Try again later.')
          if (!have.some(h => h.lang === lang && h.file === file)) { subsHave.set(ref, [...have, { lang, file }]); subsLeft = Math.max(0, subsLeft - 1) }
          return send(res, 200, { ok: true, have: subsHave.get(ref), left: subsLeft })
        }
        if (method === 'DELETE') {
          if (!have.some(h => h.lang === lang && h.file === file)) return fail(res, 404, 'missing', 'That subtitle is not kept.')
          subsHave.set(ref, have.filter(h => !(h.lang === lang && h.file === file)))
          return send(res, 200, { ok: true, have: subsHave.get(ref) })
        }
      }
      if (p.startsWith('/api/rooms')) {
        try {
          const out = rooms.api(method, p, body, { dev, pid, ok, owner: dev.owner && !!profiles.find(x => x.id === pid)?.owner })
          if (out !== undefined) return send(res, 200, out)
        } catch (e) { if (!e.status) throw e; return fail(res, e.status, e.error, e.message) }
      }

      if (p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
        res.write(': ok\n\n'); sse.add(res); res.on('close', () => sse.delete(res)); return
      }
      if (p === '/api/home') {
        const all = shown(pid).filter(c => c.kind !== 'season')
        const started = all.filter(c => { const w = watch.get(c.ref); return w && !w.done && w.pos > 0 && c.kind !== 'show' })
        const nexts = [...new Set(lastEpisodes().filter(e => ok(e) && !watch.get(e.ref)?.done).map(e => items.get(items.get(e.parent).parent)))].filter(Boolean).map(show => lastEpisodes().find(e => inShow(e, show) && !watch.get(e.ref)?.done)).filter(Boolean)
        const rows = [
          { id: 'continue', title: 'Continue watching', kind: 'continue', items: started.map(C) },
          { id: 'next', title: 'Up next', kind: 'next', items: nexts.map(C) },
          { id: 'played', title: 'Recently played', kind: 'played', items: all.filter(c => c.kind === 'movie' && watch.get(c.ref)?.done).map(C) },
          ...adminState.libs.filter(l => l.kind !== 'music').map(l => ({ id: 'recent-' + l.lid, title: 'Recently added in ' + l.name, kind: 'recent', items: all.filter(c => (c.kind === 'movie' || c.kind === 'show') && !c.from && c.lib === l.lid).sort((a, b) => b.added - a.added).slice(0, 10).map(C) })),
          ...(music ? [{ id: 'recent-music', title: 'Recently added music', kind: 'recent', items: all.filter(c => c.kind === 'album' && !c.from).sort((a, b) => b.added - a.added).slice(0, 10).map(C) }] : []),
          { id: 'friend-pel', title: 'From ~pel', kind: 'friend', items: all.filter(c => c.from === '~pel' && c.kind !== 'artist' && c.kind !== 'track').map(C) },
          { id: 'later', title: 'Watchlist', kind: 'later', items: all.filter(c => later.has(c.ref)).map(C) },
        ]
        return send(res, 200, { rows })
      }
      if (p === '/api/libraries') {
        const L = [...adminState.libs.map(l => ['~fed:' + l.lid, l.name, l.kind, null, l.lid]), ['~pel:films', 'Films', 'movie', '~pel', 'films'], ...(music ? [['~pel:tunes', 'Tunes', 'music', '~pel', 'tunes']] : [])]
        if (dev.owner && dev.profile === 'owner') for (let i = 1; i <= extra; i++) L.push([`~fed:extra${i}`, 'Library ' + i, 'movie', null, 'extra' + i])
        return send(res, 200, L.map(([ref, name, kind, from, lib]) => ({ ref, name, kind, from, count: shown(pid).filter(i => i.lib === lib && (i.kind === 'movie' || i.kind === 'show' || i.kind === 'artist')).length })))
      }
      if (p === '/api/items') {
        const bad = m => fail(res, 400, 'bad-request', m)
        const int = (v, def, min, max) => { if (v === null || v === '') return def; const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : NaN }
        const sort = q.get('sort') ?? 'title', dirQ = q.get('dir')
        if (dirQ && dirQ !== 'asc' && dirQ !== 'desc') return bad('dir is asc or desc.')
        const age = i => (i.rating in AGES ? AGES[i.rating] : null)
        const keys = { title: i => i.title.toLowerCase(), added: i => i.added, year: i => i.year ?? 0, duration: i => i.duration ?? 0, rating: age }
        if (sort !== 'random' && !(sort in keys)) return bad('Unknown sort.')
        const year = int(q.get('year'), null, 0, 3000), off = int(q.get('offset'), 0, 0, 1e7), lim = int(q.get('limit'), 60, 1, 200)
        if ([year, off, lim].some(Number.isNaN)) return bad('A number is out of range.')
        // A music library lists artists. kind=album or kind=track lists the others. Without a music library the list is films and shows.
        const lib = q.get('lib'), kindQ = q.get('kind'), isMusicLib = musicLibs.includes(lib)
        if (kindQ !== null && kindQ !== 'album' && kindQ !== 'track') return bad('kind is album or track.')
        if (kindQ && !isMusicLib) return bad('kind needs a music library.')
        const want = isMusicLib ? [kindQ || 'artist'] : ['movie', 'show']
        let list = shown(pid).filter(i => want.includes(i.kind) && (!lib || i.ship + ':' + i.lib === lib))
        const facet = f => [...new Set(list.flatMap(f))]
        const genres = facet(i => i.genres).sort(), collections = facet(i => i.collections).sort()
        const years = facet(i => (i.year ? [i.year] : [])).sort((a, b) => b - a)
        if (q.get('genre')) list = list.filter(i => i.genres.includes(q.get('genre')))
        for (const l of q.getAll('label')) list = list.filter(i => i.labels.includes(l))
        if (q.has('folder')) {
          // as the gateway: a folder the profile may not see is a missing one, and only visible titles are in it
          const rows = access.foldersFor(pid)
          if (!rows.some(f => f.fid === q.get('folder'))) return fail(res, 404, 'missing', 'That item is not here.')
          const ids = new Set([q.get('folder')])
          if (q.get('deep') === '1') for (let grew = true; grew;) { grew = false; for (const f of rows) if (!ids.has(f.fid) && ids.has(f.parent)) grew = !!ids.add(f.fid) }
          const inside = new Set(rows.filter(f => ids.has(f.fid)).flatMap(f => [...f.refs]))
          list = list.filter(i => inside.has(i.ref))
        }
        if (q.get('collection')) list = list.filter(i => i.collections.includes(q.get('collection')))
        if (year !== null) list = list.filter(i => i.year === year)
        if (q.get('unwatched') === '1') list = list.filter(i => (i.kind === 'show' ? card(i).unwatched > 0 : !watch.get(i.ref)?.done))
        if (q.has('maxDuration')) { const m = int(q.get('maxDuration'), 0, 1, 1e5); if (Number.isNaN(m)) return bad('A number is out of range.'); list = list.filter(i => i.duration > 0 && i.duration <= m * 60000) }
        if (sort === 'random') return send(res, 200, { total: list.length, items: list.map(i => [Math.random(), i]).sort((a, b) => a[0] - b[0]).slice(0, lim).map(a => C(a[1])), genres, years, collections, labels: [...new Set(shown(pid).flatMap(i => i.labels))].sort() })
        const k = keys[sort], sign = (dirQ ?? (sort === 'title' ? 'asc' : 'desc')) === 'asc' ? 1 : -1
        const byTitle = (a, b) => (a.title.toLowerCase() < b.title.toLowerCase() ? -1 : 1)
        list.sort((a, b) => {
          const x = k(a), y = k(b)
          if (x === null || y === null) return x === y ? byTitle(a, b) : x === null ? 1 : -1
          return (x < y ? -1 : x > y ? 1 : 0) * sign || byTitle(a, b)
        })
        return send(res, 200, { total: list.length, items: list.slice(off, off + lim).map(C), genres, years, collections, labels: [...new Set(shown(pid).flatMap(i => i.labels))].sort() })
      }
      const im = /^\/api\/items\/(~[a-z-]+:\w+)$/.exec(p)
      if (im) {
        const c = byRef(im[1])
        if (!ok(c)) return fail(res, 404, 'missing', 'That title is not available.')
        const d = C(c)
        const up = []
        for (let x = items.get(c.parent); x; x = items.get(x.parent)) up.push(C(x))
        d.parents = up.reverse()
        d.children = c.kind === 'show' || c.kind === 'season' ? (c.kind === 'show' ? [...items.values()].filter(i => i.parent === c.id) : eps(c.id)).filter(ok).map(C) : undefined
        if (c.kind === 'artist') d.children = [...items.values()].filter(i => i.parent === c.id && ok(i)).sort((a, b) => a.year - b.year || (a.title < b.title ? -1 : 1)).map(C)
        if (c.kind === 'album') d.children = [...items.values()].filter(i => i.parent === c.id && ok(i)).sort((a, b) => a.index - b.index).map(C)
        if (c.kind === 'track') d.download = true
        if (c.kind === 'show' || c.kind === 'season') {
          const list = lastEpisodes().filter(e => inShow(e, c))
          const n = list.find(e => !watch.get(e.ref)?.done) || list[0]
          d.next = n ? C(n) : null
        } else if (c.kind === 'episode') { const sib = siblings(c); d.next = sib[sib.indexOf(c) + 1] ? C(sib[sib.indexOf(c) + 1]) : null } else d.next = null
        const faces = facesOf(c)
        if (faces && Object.keys(faces).length) d.faces = faces
        // as the gateway: the films of the first series that this profile may see, in release order, and not again in related
        const seen = shown(pid).filter(i => i.kind === 'movie' && i !== c)
        const set = c.kind === 'movie' && c.collections.find(n => seen.some(i => i.collections.includes(n)))
        const more = set ? seen.filter(i => i.collections.includes(set)).sort((a, b) => (a.aired || String(a.year ?? 0)).localeCompare(b.aired || String(b.year ?? 0)) || (a.title < b.title ? -1 : 1)) : []
        if (set) d.series = { name: set, items: more.map(C) }
        d.related = c.kind === 'movie' ? seen.filter(i => !more.includes(i) && i.genres.some(g => c.genres.includes(g))).slice(0, 8).map(C) : []
        // a trailer is YouTube's, so only a profile with no age limit is given one
        if (c.trailer && access.age(pid) == null) d.trailer = c.trailer
        return send(res, 200, d)
      }
      if (p === '/api/search') {
        const t = (q.get('q') || '').toLowerCase()
        if (!t) return send(res, 200, { items: [], people: [] })
        const rank = { artist: 1, album: 2, track: 3 }
        const hit = shown(pid).filter(i => (i.kind === 'movie' || i.kind === 'show' || isM(i)) && (i.title.toLowerCase().includes(t) || i.genres.some(g => g.toLowerCase() === t)))
          .sort((a, b) => (rank[a.kind] ?? 0) - (rank[b.kind] ?? 0))
        const names = [...new Set(shown(pid).filter(i => i.kind !== 'track').flatMap(i => i.people.map(x => x.name)))].filter(n => n.toLowerCase().includes(t))
        return send(res, 200, { items: hit.map(C), people: names.map(name => ({ name, items: shown(pid).filter(i => i.kind !== 'track' && i.people.some(x => x.name === name)).map(C) })) })
      }
      if (p === '/api/person') {
        const name = q.get('name') || ''
        const its = shown(pid).filter(i => i.kind !== 'track' && i.people.some(x => x.name === name))
        const known = its.some(i => facesOf(i)?.[name])
        return send(res, 200, { name, items: its.map(C), bio: known ? `${name} has worked in film for many years. This text stands in for what TMDB says.` : null, born: known ? '1971-04-09' : null, died: null, place: known ? 'Port Hollis' : null, photo: known ? '/api/person/photo/' + faceTag(name) : null })
      }
      const fm = /^\/api\/person\/photo\/([0-9a-f]{12})$/.exec(p)
      if (fm) {
        const hit = shown(pid).some(i => Object.values(facesOf(i) ?? {}).some(u => u.endsWith(fm[1])))
        if (!hit) return fail(res, 404, 'missing', 'That item is not here.')
        return send(res, 200, svgArt('square', fm[1]), 'image/svg+xml', { 'Cache-Control': 'private, max-age=3600' })
      }
      const am = /^\/api\/art\/(~[a-z-]+:\w+)\/(\w+)\/\w+$/.exec(p)
      if (am) {
        const c = byRef(am[1])
        if (!ok(c) || !c.art) return fail(res, 404, 'missing', 'No art.')
        const pic = adminState.pics.get(p.split('/').pop())
        if (pic) return send(res, 200, pic.bytes, pic.type, { 'Cache-Control': 'private, max-age=31536000, immutable' })
        return send(res, 200, svgArt(am[2] === 'poster' ? (isM(c) ? 'square' : 'poster') : 'backdrop', am[1]), 'image/svg+xml', { 'Cache-Control': 'private, max-age=3600' })
      }
      if (p === '/api/report' && method === 'POST') {
        // as gateway/routes/health.js: a title of this ship that the profile may see, one report each, a limit each on the device and the list
        const rp = (adminState.reports ??= new Map()), hits = (adminState.reportHits ??= new Map())
        const t = Date.now(), recent = (hits.get(dev.id) ?? []).filter(x => t - x < 60000)
        if (recent.length >= 6) return fail(res, 429, 'slow', 'Too many reports in a minute. Try again soon.')
        hits.set(dev.id, [...recent, t])
        const c = typeof body?.ref === 'string' && byRef(body.ref)
        if (!c || c.from || (c.kind !== 'movie' && c.kind !== 'show') || !ok(c)) return fail(res, 404, 'missing', 'That item is not here.')
        if (rp.has(c.id)) return send(res, 200, { ok: true })
        if (rp.size >= 200) return fail(res, 409, 'full', 'Many reports are waiting already. The owner will look at them.')
        rp.set(c.id, { who: profiles.find(x => x.id === pid)?.name ?? '', at: t })
        return send(res, 200, { ok: true })
      }
      if (p === '/api/watched' && method === 'POST') {
        if (!Array.isArray(body.refs) || !body.refs.length || body.refs.length > 200 || typeof body.done !== 'boolean') return fail(res, 400, 'bad-request', 'Send refs and done.')
        if (!body.refs.every(r => typeof r === 'string' && ok(byRef(r)))) return fail(res, 404, 'missing', 'That item is not here.')
        // Like the agent, a show or season ref marks only itself, never its episodes.
        for (const r of body.refs) body.done ? watch.set(r, { pos: 0, duration: CLIP, done: true, at: Date.now() }) : watch.delete(r)
        emit('watch'); return send(res, 200, { ok: true })
      }
      if (p === '/api/later' && method === 'POST') {
        if (typeof body.on !== 'boolean') return fail(res, 400, 'bad-request', 'Send ref and on.')
        if (typeof body.ref !== 'string' || !ok(byRef(body.ref))) return fail(res, 404, 'missing', 'That item is not here.')
        body.on ? later.add(body.ref) : later.delete(body.ref); emit('lists'); return send(res, 200, { ok: true })
      }
      if (p === '/api/lists' && method === 'GET') {
        const cards = refs => refs.map(byRef).filter(ok).map(C)
        return send(res, 200, {
          later: cards([...later]),
          playlists: [...(lists.get(pid) || [])].map(([id, l]) => ({ id, name: l.name, at: 0, items: cards(l.items) })),
        })
      }
      const lm = /^\/api\/lists\/([^/]*)$/.exec(p)
      if (lm && (method === 'PUT' || method === 'DELETE')) {
        const id = lm[1]
        if (!/^[a-z0-9-]{1,32}$/.test(id)) return fail(res, 400, 'bad-request', 'Bad id.')
        const mine = lists.get(pid) || lists.set(pid, new Map()).get(pid)
        if (method === 'DELETE') { mine.delete(id); emit('lists'); return send(res, 200, { ok: true }) }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(res, 400, 'bad-request', 'The body must be an object.')
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        if (!name || name.length > 100) return fail(res, 400, 'bad-request', 'Send an id and a name.')
        if (!Array.isArray(body.items) || body.items.length > 1000 || new Set(body.items).size !== body.items.length) return fail(res, 400, 'bad-request', 'Items must be a list of refs without repeats.')
        if (!body.items.every(r => typeof r === 'string' && ok(byRef(r)))) return fail(res, 404, 'missing', 'That item is not here.')
        mine.set(id, { name, items: body.items }); emit('lists'); return send(res, 200, { ok: true })
      }
      const dm = /^\/api\/download\/(~[a-z-]+:\w+)$/.exec(p)
      if (dm && (method === 'GET' || method === 'HEAD')) {
        const c = byRef(dm[1])
        if (!ok(c) || c.kind !== 'track') return fail(res, 404, 'missing', 'That item is not here.')
        const file = c.from ? 'tone.m4a' : c.fmt === 'flac' ? 'tone.flac' : 'tone.mp3'
        const name = `${c.title}${path.extname(file)}`
        return sendFile(req, res, path.join(MUSIC, file), { 'Content-Disposition': `attachment; filename="${name}"` }) || fail(res, 404, 'missing', 'No music. Run make-media.sh.')
      }
      if (p === '/api/history') {
        const out = [...watch].map(([ref, w]) => [byRef(ref), w]).filter(([c, w]) => ok(c) && (w.done || w.pos > 0))
        return send(res, 200, out.sort((a, b) => b[1].at - a[1].at).map(([c, w]) => ({ at: w.at, done: w.done, item: C(c) })))
      }

      // playing
      if (p === '/api/play' && method === 'POST') {
        lastCaps = body.caps ?? null
        const c = byRef(body.ref)
        if (!ok(c) || (c.kind !== 'movie' && c.kind !== 'episode' && c.kind !== 'track')) return fail(res, 404, 'missing', 'That title is not available.')
        if (revoked) return fail(res, 403, 'revoked', 'The owner stopped sharing this.')
        if (body.at != null && !(Number.isInteger(body.at) && body.at >= 0)) return fail(res, 400, 'bad-request', 'at is out of range.')
        if (c.kind === 'track') {
          if (config.badTracks.includes(c.id)) return fail(res, 404, 'missing', 'That title is not available.')
          if (!body.caps || typeof body.caps !== 'object') return fail(res, 400, 'bad-request', 'Send caps.')
          // A friend's ship has one stream here. A second one is refused until the first is closed.
          if (c.from && [...sessions.values()].some(r => byRef(r)?.from === c.from)) return fail(res, 403, 'streams', 'That ship has no free stream. Try again soon.')
          // Another ship's track is never direct. A flac file is direct only for a browser that says it plays flac.
          const mode = c.from ? 'remux' : c.fmt === 'mp3' || (c.fmt === 'flac' && body.caps.flac === true) ? 'direct' : 'transcode'
          const id = randomBytes(6).toString('hex')
          sessions.set(id, c.ref); meta.set(id, { pid, mode, since: Date.now() }); peak = Math.max(peak, sessions.size)
          const sib = [...items.values()].filter(i => i.parent === c.parent).sort((a, b) => a.index - b.index)
          const n = sib[sib.indexOf(c) + 1], pv = sib[sib.indexOf(c) - 1]
          const at = body.at < c.duration ? body.at : 0
          return send(res, 200, {
            id, mode, url: mode === 'direct' ? `/api/play/${id}/file` : `/api/play/${id}/index.m3u8`, at, audio: 0, sub: null,
            next: n ? C(n) : null, prev: pv ? C(pv) : null,
            play: {
              mode, duration: c.duration, segs: [6000, 2000], video: null,
              audio: [{ n: 0, lang: '', title: '', codec: c.fmt === 'mp3' ? 'mp3' : 'aac', channels: 2 }], subs: [],
              versions: [{ n: 0, height: 0, codec: c.fmt, size: 1 }], chapters: [], heights: [],
            },
          })
        }
        const id = randomBytes(6).toString('hex')
        sessions.set(id, c.ref); meta.set(id, { pid, mode: c.direct ? 'direct' : 'remux', since: Date.now() })
        const at = body.at < CLIP ? body.at : 0
        const sib = c.kind === 'episode' ? siblings(c) : []
        const n = sib[sib.indexOf(c) + 1], pv = sib[sib.indexOf(c) - 1]
        return send(res, 200, {
          id, mode: c.direct ? 'direct' : 'remux', url: c.direct ? `/api/play/${id}/file` : `/api/play/${id}/index.m3u8`, at,
          audio: Number.isInteger(body.audio) ? body.audio : 0, sub: Number.isInteger(body.sub) ? body.sub : null,
          next: n ? C(n) : null, prev: pv ? C(pv) : null,
          play: {
            mode: c.direct ? 'direct' : 'remux', duration: CLIP, segs: Array(10).fill(4000),
            video: { codec: 'avc1.64001e', width: 640, height: 360 },
            audio: [{ n: 0, lang: 'eng', title: 'Stereo', codec: 'aac', channels: 2 }, { n: 1, lang: 'fra', title: 'Francais', codec: 'aac', channels: 2 }],
            subs: [{ n: 2, lang: 'eng', title: 'English', forced: false, kind: 'text' }, { n: 3, lang: 'fra', title: 'Francais', forced: false, kind: 'text' }, { n: 4, lang: 'jpn', title: 'Japanese', forced: false, kind: 'image' },
              ...(c.from ? [] : subsHave.get(c.ref) ?? []).map((h, i) => ({ n: 5 + i, lang: h.lang, title: 'Online', forced: false, kind: 'text', file: h.file }))],
            versions: [{ n: 0, height: 1080, codec: 'h264', size: 1 }, { n: 1, height: 720, codec: 'h264', size: 1 }],
            chapters: [{ at: 0, title: 'Opening' }, { at: 12000, title: 'The harbor' }, { at: 27000, title: 'Storm' }, ...(c.kind === 'episode' ? [{ at: 34000, title: 'End credits' }] : [])],
            heights: [1080, 720, 480],
          },
        })
      }
      const pl = /^\/api\/play\/(\w+)(?:\/(.*))?$/.exec(p)
      if (pl) {
        const [, id, rest] = pl
        if (!sessions.has(id)) return fail(res, 404, 'gone', 'This playback session has ended.')
        if (method !== 'DELETE' && stopped.delete(id)) { sessions.delete(id); return fail(res, 403, 'stopped', 'The owner stopped this stream.') }
        if (method === 'DELETE' || rest === 'stop') { sessions.delete(id); return send(res, 200, { ok: true }) }
        if (rest === 'progress' && method === 'POST') {
          if (revoked) return fail(res, 403, 'revoked', 'The owner stopped sharing this.')
          const ref = sessions.get(id)
          const pos = Number(body.pos)
          if (!Number.isFinite(pos) || pos < 0) return fail(res, 400, 'bad', 'Bad position.')
          // Music keeps no position. A track that played to its end is watched, and counts a play.
          if (byRef(ref)?.kind === 'track') {
            if (body.state === 'ended') { watch.set(ref, { pos: 0, duration: 8000, done: true, at: Date.now() }); plays.set(ref, (plays.get(ref) || 0) + 1) }
            return send(res, 200, { ok: true })
          }
          watch.set(ref, pos > CLIP * 0.92 || body.state === 'ended' ? { pos: 0, duration: CLIP, done: true, at: Date.now() } : { pos, duration: CLIP, done: false, at: Date.now() })
          return send(res, 200, { ok: true })
        }
        const track = byRef(sessions.get(id))?.kind === 'track' ? byRef(sessions.get(id)) : null
        if (track && rest === 'file') return sendFile(req, res, path.join(MUSIC, track.fmt === 'flac' ? 'tone.flac' : 'tone.mp3')) || fail(res, 404, 'missing', 'No music. Run make-media.sh.')
        if (track && (['index.m3u8', 'init.mp4'].includes(rest) || /^\d+\.m4s$/.test(rest))) return sendFile(req, res, path.join(MUSIC, 'hls', rest)) || fail(res, 404, 'missing', 'No such segment.')
        if (track && rest === 'thumbs.json') return send(res, 200, { interval: 0 })
        if (rest === 'file') return sendFile(req, res, path.join(MEDIA, 'clip.mp4')) || fail(res, 404, 'missing', 'No media. Run npm run media.')
        if (['index.m3u8', 'init.mp4'].includes(rest) || /^\d+\.m4s$/.test(rest)) return sendFile(req, res, path.join(MEDIA, 'hls', rest)) || fail(res, 404, 'missing', 'No such segment.')
        const sm = /^sub\/(\d+)\.vtt$/.exec(rest || '')
        if (sm) return send(res, 200, `WEBVTT\n\n00:00:01.000 --> 00:00:06.000\nThe lamps are lit (track ${sm[1]}).\n\n00:00:08.000 --> 00:00:14.000\nWho left the door open?\n\n00:00:16.000 --> 00:00:24.000\nThe tide is coming in.\n`, 'text/vtt; charset=utf-8')
        if (rest === 'thumbs.json') return send(res, 200, { interval: 4000, count: 10 })
        const tm = /^thumbs\/(\d+)\.jpg$/.exec(rest || '')
        if (tm) return send(res, 200, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="hsl(${+tm[1] * 30} 40% 30%)"/><text x="80" y="55" text-anchor="middle" font-size="26" fill="#fff">${tm[1] * 4}s</text></svg>`, 'image/svg+xml')
      }
      return fail(res, 404, 'missing', 'Not found.')
    }
  }

  function serveStatic(req, res, p) {
    const h = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' }
    const rel = path.normalize(decodeURIComponent(p)).replace(/^(\.\.[/\\])+/, '')
    const file = path.join(DIST, rel)
    if (!file.startsWith(DIST)) return fail(res, 403, 'bad', 'No.')
    if (sendFile(req, res, file, h)) return
    if (path.extname(rel)) return fail(res, 404, 'missing', 'Not found.')
    sendFile(req, res, path.join(DIST, 'index.html'), h) || fail(res, 404, 'missing', 'Run npm run build first.')
  }

  const server = http.createServer(handle)
  return new Promise(ok => server.listen(port, '127.0.0.1', () => ok({
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(done => { musicIds.forEach(id => items.delete(id)); server.closeAllConnections(); server.close(done) }),
  })))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await start({ port: Number(process.env.PORT || 0) })
  console.log('kinora mock on ' + s.url + '  (owner code ' + CODE + ', kid PIN ' + PIN + ')')
}
