// THIS RESETS ~dur (fleet set kinora) before each version. Everything on that
// ship is lost, and it is down at the end.
//
// M7 gate: the state of every committed agent version loads in this one, on a
// real ship. Then a folder, a group and a folder grant can be made on it, and a
// second load of the same desk changes nothing. Needs no browser.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../../gateway/db.js'
import { Ship } from '../../gateway/ship.js'
import { ROOT, SHIPS, Gateway, addLibraries, code, report, sleep, thread, until } from './lib.mjs'

const FLEET = process.env.FLEET || join(homedir(), 'software/personal/hoon-development/fleet/fleet')
const fleet = (...a) => execFileSync(FLEET, a, { env: { ...process.env, FLEET_WHO: 'kinora-loop' }, stdio: 'ignore', timeout: 300000 })
const sh = (cmd, env = {}) => execFileSync('bash', ['-c', cmd], { cwd: ROOT, env: { ...process.env, ...env }, timeout: 300000 }).toString()
// Without `folders`: the old agents do not know it, and in this one it must come back empty.
const LIMITS = { libs: null, items: [], age: 13, unrated: false, allow: [], block: ['horror'], downloads: false, height: 1080, streams: 2, until: null }
const r = report()

// Every version of the build branch whose agent builds, oldest first. The
// types and libraries came in by themselves, so a few versions between do not.
const has = (h, f) => { try { sh(`git cat-file -e ${h}:${f} 2>/dev/null`); return true } catch { return false } }
const commits = sh('git log --first-parent -m --reverse --format="%h %s" --name-only -- desk/app/kinora.hoon desk/sur/kinora.hoon desk/lib').split('\n')
  .filter(l => /^[0-9a-f]{7} /.test(l)).map(l => [l.slice(0, 7), l.slice(8)])
  .filter(([h], i, all) => all.findIndex(x => x[0] === h) === i && (i === 0 || (has(h, 'desk/lib/kinora-json.hoon') && /state-[1-9]/.test(sh(`git show ${h}:desk/app/kinora.hoon`)))))
// What the owner can see of the state, without what changes by itself.
const look = async c => {
  const items = (await c.get('/api/items?limit=100')).items
  return {
    libs: await c.get('/api/admin/libraries'), profiles: await c.get('/api/admin/profiles'), shares: await c.get('/api/admin/shares'),
    lists: await c.get('/api/lists'), history: (await c.get('/api/history')).map(h => [h.at, h.done, h.item.ref]),
    items: items.map(i => [i.ref, i.title, i.watch, i.later, i.rating]),
  }
}
// Everything the old version had must be the same now. A new version may add fields.
const differ = (was, is, at = '') => {
  if (!was || typeof was !== 'object') return was === is ? null : `${at}: ${JSON.stringify(was)} | ${JSON.stringify(is)}`
  if (!is || typeof is !== 'object' || Array.isArray(was) && was.length !== is.length) return `${at}: ${JSON.stringify(was)?.slice(0, 200)} | ${JSON.stringify(is)?.slice(0, 200)}`
  for (const k of Object.keys(was)) { const d = differ(was[k], is[k], `${at}.${k}`); if (d) return d }
  return null
}

// A poke of the ship's own %hood about our desk.
const kiln = mark => {
  const said = thread('dur', `=/  m  (strand ,vase)  ;<  =bowl  bind:m  get-bowl  ;<  ~  bind:m  (poke [our.bowl %hood] %${mark} !>(%kinora))  (pure:m !>(1))`)
  if (!/avow 0 %noun 1/.test(said)) throw new Error(`${mark}: ${said.slice(0, 200)}`)
}
const same = (what, is, want) => { if (JSON.stringify(is) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(is)?.slice(0, 200)}, not ${JSON.stringify(want)}`) }
// What is new in this version, on a state that came from an old one. No route
// of the gateway makes folders or groups yet, so this pokes the agent itself.
// It stops the gateway before the second load.
const after = async (gw, c, film, dir) => {
  const db = openDb(join(dir, 'db')), ship = new Ship({ url: `http://127.0.0.1:${SHIPS.dur.eyre}`, db }), FID = 'upgrade00001', GID = 'upgrade00002'
  try {
    ship.start(); await until('the ship asks for a login', () => ship.state === 'login')
    await ship.login(code('dur')); await until('the agent', () => ship.up)
    const kid = (await c.get('/api/admin/profiles')).find(p => p.name === 'Kid').id
    const refs = async () => (await ship.scry(`/visible/${kid}`)).refs
    await ship.poke({ folder: { fid: FID, name: 'Made after', parent: null } })
    await ship.poke({ 'folder-items': { fid: FID, add: [film.ref], del: [] } })
    await c.put(`/api/admin/profiles/${kid}`, { limits: { libs: [], items: [], age: null, unrated: true, allow: [], block: [], folders: [FID] } })
    same('the folder grant shows', await refs(), [film.ref])
    same('the folder', await ship.scry(`/folders-for/${kid}`), [{ fid: FID, name: 'Made after', parent: null, refs: [film.ref] }])
    // the film has the label by-hand, from the edit made on the old version
    await ship.poke({ group: { gid: GID, group: { name: 'Kids', pids: [kid], ships: ['~pel'], libs: [], folders: [FID], age: null, unrated: true, block: ['by-hand'] } } })
    same('with the block of the group the profile sees', await refs(), [])

    await gw.stop()
    const paths = ['/state', '/catalog', '/shelves', '/profiles', '/shares', '/access', '/lists/owner', '/watch/owner', `/item/${film.ref.split(':')[1]}`, '/folders-for/owner', `/folders-for/${kid}`]
    const all = async () => { const o = {}; for (const p of paths) o[p] = JSON.stringify(await ship.scry(p)); return o }
    const was = await all()
    // a deploy of the same files loads nothing, so stop the desk and start it
    kiln('kiln-suspend'); await until('the agent stops', () => ship.scry('/state').then(() => false, () => true))
    kiln('kiln-revive'); await until('the agent is back', () => ship.scry('/state'), 60000)
    const is = await all()
    for (const p of paths) if (was[p] !== is[p]) throw new Error(`the second load changed ${p}: ${differ(JSON.parse(was[p]), JSON.parse(is[p])) ?? 'something new is there'}`)
  } finally { await ship.stop(); db.close() }
}

for (const [hash, subject] of commits) await r.check(`${hash} ${subject}`, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kinora-old-')), gw = new Gateway('dur')
  try {
    sh(`git archive ${hash} desk | tar -x -C "${dir}"`)
    fleet('reset', 'kinora')
    // the snapshot has a folder that the ship has not mounted, and a commit there aborts Vere
    rmSync(join(homedir(), 'fleet/piers/dur/kinora'), { recursive: true, force: true })
    await until('the ship', async () => (await fetch('http://127.0.0.1:8175/~/login')).ok, 60000)
    if (hash === commits[0][0]) {
      sh('scripts/deploy.sh dur', { DESK: join(dir, 'desk') }); sh('scripts/deploy.sh dur')
      await gw.start({ fresh: true }); const c = await gw.owner()
      const p = await c.get('/api/admin/profiles')
      if (p.length !== 1) throw new Error(`${p.length} profiles`)
      return 'no films then, starts clean'
    }
    sh('scripts/deploy.sh dur', { DESK: join(dir, 'desk') })
    await gw.start({ fresh: true })
    let c = await gw.owner()
    const items = await addLibraries(c)
    await c.post('/api/admin/profiles', { name: 'Kid', color: '#7c8aa5', limits: LIMITS, pin: null })
    await c.put('/api/admin/shares/~pel', { limits: LIMITS, comet: false })
    await c.post('/api/watched', { refs: [items[0].ref, items[1].ref], done: true })
    await c.post('/api/later', { ref: items[2].ref, on: true })
    await c.put('/api/lists/one', { name: 'One', items: [items[3].ref, items[4].ref] })
    const film = items.find(i => i.kind === 'movie')
    await c.put(`/api/admin/items/${film.ref.split(':')[1]}`, { title: 'Edited By Hand', rating: 'R', labels: ['by-hand'], summary: 'Mine.' })
    await sleep(1500)
    const was = await look(c)
    const all = JSON.stringify(was); if (!/Kid/.test(all) || !/One/.test(all) || !/Edited By Hand/.test(all) || !/~pel/.test(all)) throw new Error('the old agent did not take it all')
    await gw.stop()
    sh('scripts/deploy.sh dur')
    await gw.start(); await until('the ship is read', async () => (await c.get('/api/me')).state === 'ok' && (await c.get('/api/items?limit=100')).total === items.length)
    const is = await look(c)
    const d = differ(was, is); if (d) throw new Error(`differs at ${d}`)
    const own = await c.get(`/api/items/${film.ref}`), it = own.item ?? own
    if (it.title !== 'Edited By Hand' || it.summary !== 'Mine.' || !it.labels?.includes('by-hand')) throw new Error('the edit is not whole')
    for (const p of [...is.profiles, ...is.shares]) if (!Array.isArray(p.limits.folders) || p.limits.folders.length) throw new Error('the upgrade granted a folder, or lost the field')
    await after(gw, c, film, dir)
    return `${items.length} titles, profile, share, edit, list and history are the same, a folder and a group work, and a second load changes nothing`
  } finally { await gw.stop(); rmSync(dir, { recursive: true, force: true }) }
})
fleet('down', 'kinora')
process.exit(r.done())
