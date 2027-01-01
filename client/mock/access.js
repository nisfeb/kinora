// The agent's side of folders and groups, for the mock gateway: the pokes and
// the scries that gateway/routes/folders.js and groups.js use, with the rules
// of docs/FEATURES.md sections 3 and 4. Those route files run here as they are,
// so the client meets the same answers and the same refusals as with the real gateway.
import { EventEmitter } from 'node:events'
import folderRoutes from '../../gateway/routes/folders.js'
import groupRoutes from '../../gateway/routes/groups.js'
import editRoutes from '../../gateway/routes/edit.js'

const AGE = { G: 0, 'TV-Y': 0, PG: 10, 'TV-PG': 10, 'PG-13': 13, 'TV-14': 14, R: 17, 'TV-MA': 17 }
const err = (status, error, message) => Object.assign(new Error(message), { status, error })
const SEEDED = ['owner', 'kid', 'guest'] // these keep the mock's old view: an age rule and nothing else

export function makeAccess(S, seed) {
  const { items, profiles } = S
  const folders = new Map(seed.map(f => [f.fid, { name: f.name, parent: f.parent, items: new Set(f.items) }]))
  const groups = new Map()
  const byRef = new Map()
  const refOf = i => i.ref
  const lookup = () => { byRef.clear(); for (const i of items.values()) byRef.set(refOf(i), i) }

  const lim = pid => ({ folders: [], ...profiles.find(p => p.id === pid)?.limits })
  const ownerOf = pid => !!profiles.find(p => p.id === pid)?.owner
  const below = fid => { const out = new Set([fid]); for (let grew = true; grew;) { grew = false; for (const [k, f] of folders) if (!out.has(k) && out.has(f.parent)) grew = !!out.add(k) } return out }
  const strict = pid => !SEEDED.includes(pid) && !ownerOf(pid)

  // limits that really apply, with the folders still in them
  function combine(own, gs) {
    const out = { ...own, folders: [...(own.folders ?? [])] }
    const aged = [own, ...gs].filter(s => s.age !== null && s.age !== undefined)
    for (const g of gs) {
      if (out.libs !== null) out.libs = [...new Set([...out.libs, ...g.libs])]
      out.folders.push(...g.folders)
      out.block = [...new Set([...out.block, ...g.block])]
    }
    out.age = aged.length ? Math.min(...aged.map(s => s.age)) : null
    out.unrated = aged.length ? aged.every(s => s.unrated) : false
    return out
  }
  const mine = (pid, ship) => [...groups.values()].filter(g => (ship ? g.ships.includes(pid) : g.pids.includes(pid)))
  const effective = (own, gs) => {
    const c = combine(own, gs)
    const items = new Set(c.items)
    for (const fid of c.folders) if (folders.has(fid)) for (const k of below(fid)) for (const r of folders.get(k).items) items.add(r)
    return { ...c, items: [...items], folders: [] }
  }
  const effOf = pid => effective(lim(pid), mine(pid))

  // may this limit show the title: the library check, then age and labels
  const sees = eff => {
    const have = new Set(eff.items)
    const open = i => { for (let x = i, n = 0; x && n < 5; x = items.get(x.parent), n++) if (have.has(x.ref)) return true; return false }
    return i => {
      if (!(eff.libs === null || eff.libs.includes(`${i.ship}:${i.lib}`) || open(i))) return false
      if (eff.age !== null) {
        if (i.rating == null) { if (!eff.unrated) return false } else if ((AGE[i.rating] ?? 99) > eff.age) return false
      }
      const labels = i.labels ?? []
      if (eff.allow.length && !eff.allow.some(l => labels.includes(l))) return false
      return !eff.block.some(l => labels.includes(l))
    }
  }
  const visibleOf = pid => (ownerOf(pid) ? () => true : strict(pid) ? sees(effOf(pid)) : S.legacy(pid))

  function foldersFor(pid) {
    lookup()
    const all = [...folders].map(([fid, f]) => ({ fid, ...f }))
    const refsOf = (f, ok) => [...f.items].filter(r => byRef.has(r) && ok(byRef.get(r)))
    if (ownerOf(pid)) return all.map(f => ({ fid: f.fid, name: f.name, parent: f.parent, refs: new Set(refsOf(f, () => true)) }))
    const own = lim(pid), gs = mine(pid)
    const granted = new Set([...own.folders, ...gs.flatMap(g => g.folders)].filter(k => folders.has(k)).flatMap(k => [...below(k)]))
    const ok = visibleOf(pid)
    const shown = new Set([...granted].filter(k => [...below(k)].some(d => granted.has(d) && refsOf(folders.get(d), ok).length)))
    return all.filter(f => shown.has(f.fid)).map(f => ({ fid: f.fid, name: f.name, parent: shown.has(f.parent) ? f.parent : null, refs: new Set(refsOf(f, ok)) }))
  }

  // ---- the agent's side
  const bad = m => err(409, 'refused', m)
  const poke = a => {
    const [k, v] = Object.entries(a)[0]
    if (k === 'folder') {
      const f = folders.get(v.fid)
      if (!f && folders.size >= 1000) throw bad('full')
      if (v.parent !== null && !folders.has(v.parent)) throw bad('no parent')
      if (v.parent !== null && f && below(v.fid).has(v.parent)) throw bad('loop')
      folders.set(v.fid, { name: v.name, parent: v.parent, items: f?.items ?? new Set() })
    } else if (k === 'folder-items') {
      const f = folders.get(v.fid)
      if (!f || v.add.length + v.del.length > 200) throw bad('no folder')
      lookup()
      for (const r of v.add) if (!byRef.has(r)) throw bad('no title')
      for (const r of v.del) f.items.delete(r)
      for (const r of v.add) f.items.add(r)
    } else if (k === 'drop-folder') {
      const f = folders.get(v.fid)
      if (!f) throw bad('no folder')
      for (const o of folders.values()) if (o.parent === v.fid) o.parent = f.parent
      folders.delete(v.fid)
      const clean = l => { l.folders = (l.folders ?? []).filter(x => x !== v.fid) }
      profiles.forEach(p => clean(p.limits))
      S.shares?.forEach(s => clean(s.limits))
      groups.forEach(clean)
    } else if (k === 'group') {
      if (!groups.has(v.gid) && groups.size >= 100) throw bad('full')
      const g = v.group
      if (g.pids.some(p => !profiles.find(x => x.id === p) || ownerOf(p))) throw bad('member')
      groups.set(v.gid, { ...g, folders: g.folders.filter(x => folders.has(x)) })
    } else if (k === 'drop-group') {
      if (!groups.delete(v.gid)) throw bad('no group')
    } else throw bad('unknown')
    S.emit('profiles') // the gateway is told with a profiles fact, and the pages read again
  }

  // Who would see more or less after a list of actions: do them one after the other, look, and put everything
  // back, as the agent does on a copy. The titles of friends too for a profile, and our own only for a share.
  function would(list) {
    const clone = v => structuredClone(v)
    const keep = { folders: new Map([...folders].map(([k, f]) => [k, { ...f, items: new Set(f.items) }])), groups: clone([...groups]), profiles: clone(profiles.map(p => p.limits)), shares: clone([...(S.shares ?? [])]) }
    const titles = i => ['movie', 'show', 'artist', 'album', 'track'].includes(i.kind)
    const ours = () => [...items.values()].filter(i => !i.from && titles(i))
    const all = () => [...items.values()].filter(titles)
    const look = () => {
      lookup()
      const out = new Map()
      for (const p of profiles) if (!p.owner) out.set('profiles/' + p.id, new Set(all().filter(visibleOf(p.id)).map(i => i.ref)))
      for (const [s, v] of S.shares ?? []) { const ok = sees(effective(v.limits, mine(s, true))); out.set('ships/' + s, new Set(ours().filter(ok).map(i => i.ref))) }
      return out
    }
    const was = look()
    let now
    try {
      for (const a of list) {
        const [k, v] = Object.entries(a)[0]
        if (k === 'profile') profiles.find(p => p.id === v.pid).limits = clone(v.profile.limits)
        else if (k === 'share') S.shares.set(v.ship, { ...(S.shares.get(v.ship) ?? {}), limits: clone(v.limits), comet: v.comet })
        else if (k === 'unshare') { S.shares.delete(v.ship); dropMember(v.ship) }
        else poke(a)
      }
      now = look()
    } catch (e) {
      if (e.error !== 'refused') throw e
      return { error: 'refused' }
    } finally {
      folders.clear(); keep.folders.forEach((f, k) => folders.set(k, f))
      groups.clear(); keep.groups.forEach(([k, g]) => groups.set(k, g))
      profiles.forEach((p, i) => { p.limits = keep.profiles[i] })
      S.shares?.clear(); keep.shares.forEach(([k, v]) => S.shares.set(k, v))
    }
    const r = { profiles: {}, ships: {} }
    for (const [key, b] of was) {
      const [k, who] = key.split('/')
      const a = now.get(key) ?? new Set()
      const [gain, lose] = [[...a].filter(x => !b.has(x)), [...b].filter(x => !a.has(x))]
      if (gain.length || lose.length) r[k][who] = { gain: { count: gain.length, refs: gain.slice(0, 20) }, lose: { count: lose.length, refs: lose.slice(0, 20) } }
    }
    return r
  }

  const scry = path => {
    let m
    if (path === '/access') {
      return {
        folders: Object.fromEntries([...folders].map(([k, f]) => [k, { name: f.name, parent: f.parent, items: [...f.items] }])),
        groups: Object.fromEntries(groups),
        profiles: Object.fromEntries(profiles.filter(p => !p.owner).map(p => [p.id, effOf(p.id)])),
        ships: Object.fromEntries([...(S.shares ?? [])].map(([s, v]) => [s, effective(v.limits, mine(s, true))])),
      }
    }
    if (path === '/shares') return Object.fromEntries(S.shares ?? [])
    if (path.startsWith('/would/')) return would(JSON.parse(Buffer.from(path.slice(7), 'hex').reverse().toString()))
    if ((m = /^\/folders-for\/(.+)$/.exec(path))) return foldersFor(m[1]).map(f => ({ ...f, refs: [...f.refs] }))
    throw err(404, 'missing', path)
  }

  const mirror = Object.assign(new EventEmitter(), {
    all: async () => [...items.values()].map(i => ({ ...i, art: i.art ? { poster: 'a1b2c3d4' } : {} })),
    libs: async () => S.libs.map(l => ({ ref: '~fed:' + l.lid, ship: '~fed', lid: l.lid, name: l.name, kind: l.kind })),
    profiles: async () => Object.fromEntries(profiles.map(p => [p.id, { name: p.name, owner: p.owner, limits: p.limits }])),
    visible: async pid => { const ok = visibleOf(pid); return new Set([...items.values()].filter(ok).map(i => i.ref)) },
    folders: async pid => foldersFor(pid),
  })
  const ctx = { ship: { name: '~fed', up: true, poke: async a => poke(a), scry: async p => scry(p) }, mirror }
  // the one route that asks who gains is the gateway's own, and asks the mock agent above
  const routes = [...folderRoutes(ctx), ...groupRoutes(ctx), ...editRoutes(ctx).filter(r => r[1] === '/api/admin/would')]

  // Runs a request of the gateway routes. `owner` is true for an owner profile on an owner device.
  async function call(method, path, q, body, who) {
    for (const [m, pattern, need, fn] of routes) {
      if (m !== method) continue
      const names = []
      const hit = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => (names.push(n), '([^/]+)')) + '$').exec(path)
      if (!hit) continue
      if (need === 'owner' && !who.owner) throw err(403, 'forbidden', 'Only the owner can do that.')
      const params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(hit[i + 1])]))
      return fn({ req: {}, res: { setHeader() {} }, params, query: q, body, who })
    }
    return undefined
  }
  // a profile or a share that is gone leaves every group, as in the agent
  const dropMember = id => groups.forEach(g => { g.pids = g.pids.filter(x => x !== id); g.ships = g.ships.filter(x => x !== id) })
  return { call, dropMember, strict, age: pid => effOf(pid).age, visible: visibleOf, foldersFor, folders, groups }
}
