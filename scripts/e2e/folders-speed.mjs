// Measures the policy on a real ship with a folder of 5,000 titles: what one question about a single title costs, and
// what a change costs. The folder is compared with a grant of the whole library, which looks nothing up.
//   node scripts/e2e/folders-speed.mjs [ship] [titles]
// The ship is a disposable one (fed, pel or dur) with this desk on it. Prints one line of JSON, times in ms.
// It stops before it changes anything when the library, the folders, the profiles or a share with the friend are there
// already. At the end, after an error and after Ctrl-C it takes back all that it made, edits and tags too. A second
// Ctrl-C stops at once and leaves the rest. The friend is invited to the share, and told that it ended.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../../gateway/db.js'
import { Ship } from '../../gateway/ship.js'
import { SHIPS, code, until } from './lib.mjs'

const who = process.argv[2] ?? 'dur', N = Number(process.argv[3] ?? 5000), FRIEND = who === 'pel' ? '~fed' : '~pel'
if (!SHIPS[who] || !(N >= 5 && N <= 5000)) throw new Error('usage: folders-speed.mjs [fed|pel|dur] [titles, 5 to 5000]')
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
// each change with what takes it back, last one first
const undo = []
let over = false
for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => { over = true; console.error('stopping, and taking back what was made') })
const live = () => { if (over) throw new Error('stopped') }
const scry = (p) => { live(); return ship.scry(p) }
const poke = (a, back) => { live(); if (back) undo.unshift(back); return ship.poke(a) }
const profile = (pid, o) => poke({ profile: { pid, profile: { name: pid, color: '#7c8aa5', owner: false, limits: limits(o) } } }, { 'drop-profile': { pid } })

const out = { ship: who, titles: N }
try {
  ship.start()
  await until('the ship', () => ship.state === 'login')
  await ship.login(code(who))
  await until('the agent', () => ship.up)
  const has = { ...(await scry('/catalog')).libs, ...(await scry('/access')).folders, ...await scry('/profiles'), ...await scry('/shares') }
  const there = [LID, FID, DEEP, 'speed-lib', 'speed-fold', FRIEND].filter((k) => Object.hasOwn(has, k))
  if (there.length) throw new Error(`${there.join(', ')}: already on the ship, so nothing was changed. Remove it or reset the ship`)
  await poke({ library: { lid: LID, library: { name: 'Speed test', kind: 'movie' } } }, { 'drop-library': { lid: LID } })
  for (const l of lots(N)) await poke({ items: { set: l.map(item), del: [] } })
  await poke({ folder: { fid: FID, name: 'Speed test', parent: null } }, { 'drop-folder': { fid: FID } })
  await poke({ folder: { fid: DEEP, name: 'Inside', parent: FID } }, { 'drop-folder': { fid: DEEP } })
  const file = []
  for (const l of lots(N)) file.push(await ms(() => poke({ 'folder-items': { fid: FID, add: l.map(ref), del: [] } })))
  out.fileLast200 = Math.round(file.at(-1))
  await profile('speed-lib', { libs: [`~${who}:${LID}`] })
  await profile('speed-fold', { folders: [FID] })
  const a = (await scry('/visible/speed-lib')).refs, b = (await scry('/visible/speed-fold')).refs
  if (!a.length || a.length !== b.length) throw new Error(`the library shows ${a.length} titles and the folder ${b.length}`)
  out.visible = a.length
  out.state = await median(() => scry('/state')) // what a question costs before the policy does anything
  for (const p of ['speed-lib', 'speed-fold']) {
    out[`may:${p}`] = await median((i) => scry(`/may/${p}/~${who}/${iid((i * 331) % N)}/play`))
    out[`visible:${p}`] = await median(() => scry(`/visible/${p}`), 5)
    out[`folders-for:${p}`] = await median(() => scry(`/folders-for/${p}`), 5)
  }
  await poke({ share: { ship: FRIEND, limits: limits({ folders: [FID] }), comet: false } }, { unshare: { ship: FRIEND } })
  out.access = await median(() => scry('/access'), 5)
  // Who would gain: what the owner waits for before a save. The path is the list of actions, bytes reversed, in hex.
  const would = async (...acts) => {
    const r = await scry(`/would/${Buffer.from(JSON.stringify(acts)).reverse().toString('hex')}`)
    if (!r || r.error) throw new Error(`no answer to the question: ${JSON.stringify(r)}`)
  }
  out['would:edit'] = await median((i) => would({ edit: { iid: iid(i), edit: { rating: 'G' } } }), 5)
  out['would:fileOne'] = await median((i) => would({ 'folder-items': { fid: DEEP, add: [ref(i)], del: [] } }), 5)
  out['would:tag20'] = await median(() => would({ tag: { iids: lots(N)[0].slice(0, 20).map(iid), add: ['speed'], del: [] } }), 5)
  out['would:folder'] = await median(() => would({ profile: { pid: 'speed-lib', profile: { name: 'speed-lib', color: '#7c8aa5', owner: false, limits: limits({ folders: [FID] }) } } }), 5)
  out.edit = await median((i) => poke({ edit: { iid: iid(i), edit: { title: `New ${i}` } } }, { edit: { iid: iid(i), edit: { title: null } } }), 5)
  out.tag200 = Math.round(await ms(() => poke({ tag: { iids: lots(N)[0].map(iid), add: ['speed'], del: [] } }, { tag: { iids: lots(N)[0].map(iid), add: [], del: ['speed'] } })))
  out.fileOne = await median((i) => poke({ 'folder-items': { fid: DEEP, [i % 2 ? 'del' : 'add']: [ref(0)], [i % 2 ? 'add' : 'del']: [] } }), 6)
  console.log(JSON.stringify(out))
} finally {
  for (const a of undo) await ship.poke(a).catch((e) => console.error(`not taken back, ${JSON.stringify(a).slice(0, 80)}: ${e.message}`))
  if (undo.length) {
    const left = await ship.scry('/catalog').then((c) => c.libs[LID] || Object.keys(c.edits).some((k) => k.startsWith('speed0')), () => true)
    if (left) console.error('something is still on the ship: reset it')
  }
  await ship.stop(); db.close(); rmSync(dir, { recursive: true, force: true })
}
