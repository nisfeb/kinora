// Measures the policy on a real ship with a folder of 5,000 titles: what one question about a single title costs, and
// what a change costs. The folder is compared with a grant of the whole library, which looks nothing up.
//   node scripts/e2e/folders-speed.mjs [ship] [titles]
// The ship is a disposable one (fed, pel or dur) with this desk on it. Prints one line of JSON, times in ms.
// Everything it makes on the ship is removed at the end.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../../gateway/db.js'
import { Ship } from '../../gateway/ship.js'
import { SHIPS, code, until } from './lib.mjs'

const who = process.argv[2] ?? 'dur', N = Number(process.argv[3] ?? 5000), FRIEND = who === 'pel' ? '~fed' : '~pel'
if (!SHIPS[who] || !(N > 0 && N <= 5000)) throw new Error('usage: folders-speed.mjs [fed|pel|dur] [titles, 5000 at most]')
const dir = mkdtempSync(join(tmpdir(), 'kinora-folders-')), db = openDb(dir)
const ship = new Ship({ url: `http://127.0.0.1:${SHIPS[who].eyre}`, db })
const LID = 'speedtest', FID = 'speedtest001', DEEP = 'speedtest002', iid = (i) => `speed${String(i).padStart(6, '0')}`, ref = (i) => `~${who}:${iid(i)}`
const limits = (o) => ({ libs: [], items: [], age: 13, unrated: false, allow: [], block: ['horror'], downloads: false, height: null, streams: null, until: null, folders: [], ...o })
const item = (i) => ({
  id: iid(i), lib: LID, kind: 'movie', parent: null, index: null, title: `Film ${i}`, sort: `film ${i}`, year: 1940 + i % 85, rating: ['G', 'PG', 'PG-13', 'R'][i % 4], labels: [],
  genres: ['Drama'], collections: [], people: [], studio: '', tagline: '', summary: 'A film that does not exist. '.repeat(10), aired: '', duration: 5400000, height: 1080, added: 1.7e12 + i, art: {},
})
const lots = (n) => Array.from({ length: Math.ceil(n / 200) }, (_, k) => Array.from({ length: Math.min(200, n - k * 200) }, (_, j) => k * 200 + j))
const ms = async (f) => { const t = performance.now(); await f(); return performance.now() - t }
const median = async (f, n = 15) => { const l = []; for (let i = 0; i < n; i++) l.push(await ms(() => f(i))); return Math.round(l.sort((a, b) => a - b)[n >> 1] * 10) / 10 }
const profile = (pid, o) => ship.poke({ profile: { pid, profile: { name: pid, color: '#7c8aa5', owner: false, limits: limits(o) } } })

const out = { ship: who, titles: N }
let mine = false
try {
  ship.start()
  await until('the ship', () => ship.state === 'login')
  await ship.login(code(who))
  await until('the agent', () => ship.up)
  if (Object.keys((await ship.scry('/catalog')).libs).includes(LID)) throw new Error(`the library ${LID} is there from an earlier run: reset the ship`)
  mine = true
  await ship.poke({ library: { lid: LID, library: { name: 'Speed test', kind: 'movie' } } })
  for (const l of lots(N)) await ship.poke({ items: { set: l.map(item), del: [] } })
  await ship.poke({ folder: { fid: FID, name: 'Speed test', parent: null } })
  await ship.poke({ folder: { fid: DEEP, name: 'Inside', parent: FID } })
  const file = []
  for (const l of lots(N)) file.push(await ms(() => ship.poke({ 'folder-items': { fid: FID, add: l.map(ref), del: [] } })))
  out.fileLast200 = Math.round(file.at(-1))
  await profile('speed-lib', { libs: [`~${who}:${LID}`] })
  await profile('speed-fold', { folders: [FID] })
  const a = (await ship.scry('/visible/speed-lib')).refs, b = (await ship.scry('/visible/speed-fold')).refs
  if (!a.length || a.length !== b.length) throw new Error(`the library shows ${a.length} titles and the folder ${b.length}`)
  out.visible = a.length
  out.state = await median(() => ship.scry('/state')) // what a question costs before the policy does anything
  for (const p of ['speed-lib', 'speed-fold']) {
    out[`may:${p}`] = await median((i) => ship.scry(`/may/${p}/~${who}/${iid((i * 331) % N)}/play`))
    out[`visible:${p}`] = await median(() => ship.scry(`/visible/${p}`), 5)
    out[`folders-for:${p}`] = await median(() => ship.scry(`/folders-for/${p}`), 5)
  }
  await ship.poke({ share: { ship: FRIEND, limits: limits({ folders: [FID] }), comet: false } })
  // %serve hands these to the gateway with every question of a friend
  out.serveLimitsKB = Math.round(JSON.stringify((await ship.scry('/access')).ships[FRIEND]).length / 1024)
  out.access = await median(() => ship.scry('/access'), 5)
  out.edit = await median((i) => ship.poke({ edit: { iid: iid(i), edit: { title: `New ${i}` } } }), 5)
  out.tag200 = Math.round(await ms(() => ship.poke({ tag: { iids: lots(N)[0].map(iid), add: ['speed'], del: [] } })))
  out.fileOne = await median((i) => ship.poke({ 'folder-items': { fid: DEEP, [i % 2 ? 'del' : 'add']: [ref(0)], [i % 2 ? 'add' : 'del']: [] } }), 6)
  console.log(JSON.stringify(out))
} finally {
  if (mine) for (const a of [{ unshare: { ship: FRIEND } }, { 'drop-profile': { pid: 'speed-lib' } }, { 'drop-profile': { pid: 'speed-fold' } }, { 'drop-folder': { fid: DEEP } }, { 'drop-folder': { fid: FID } }, { 'drop-library': { lid: LID } }])
    await ship.poke(a).catch((e) => console.error(`${Object.keys(a)[0]}: ${e.message}`))
  await ship.stop(); db.close(); rmSync(dir, { recursive: true, force: true })
}
