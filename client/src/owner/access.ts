import { api, Library } from '../api'
import { adm, Prof } from './common'
import type { Limits } from './limits'

// Who sees what, worked out in the browser only to warn the owner before a change. The agent decides in the end.
// A change is made on a copy of the world, and what the people gain between the two copies is said in words.
export type Folder = { name: string; parent: string | null; items: string[] }
export type Group = { name: string; pids: string[]; ships: string[]; libs: string[]; folders: string[]; age: number | null; unrated: boolean; block: string[] }
export type Person = { name: string; limits: Limits }
export type World = {
  folders: Record<string, Folder>
  groups: Record<string, Group>
  people: Record<string, Person> // 'p:<pid>' for a profile, 's:<~ship>' for a share
  titles: Record<string, { title: string; lib: string; kind: string }>
  libs: Record<string, string> // library ref to its name
}

export const pkey = (pid: string) => 'p:' + pid
export const skey = (ship: string) => 's:' + ship

const chunks = <T,>(l: T[], n: number) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n))

// `refs` are titles that are about to be filed, so the world knows their library.
export async function loadWorld(refs: string[] = []): Promise<World> {
  const [acc, profs, shares, libs] = await Promise.all([
    adm<{ folders: Record<string, Folder>; groups: Record<string, Group>; titles: World['titles'] }>('/access'),
    adm<Prof[]>('/profiles'),
    adm<{ ship: string; limits: Limits }[]>('/shares'),
    api<Library[]>('/api/libraries'),
  ])
  const titles = { ...acc.titles }
  for (const part of chunks(refs.filter(r => !titles[r]), 200)) Object.assign(titles, (await adm<{ titles: World['titles'] }>('/access?refs=' + part.join(','))).titles)
  const people: World['people'] = {}
  const mine = (l: Limits): Limits => ({ ...l, folders: l.folders ?? [] })
  for (const p of profs) if (!p.owner) people[pkey(p.id)] = { name: p.name, limits: mine(p.limits) }
  for (const s of shares) people[skey(s.ship)] = { name: s.ship, limits: mine(s.limits) }
  return { folders: acc.folders ?? {}, groups: acc.groups ?? {}, people, titles, libs: Object.fromEntries(libs.map(l => [l.ref, l.name])) }
}

export const copy = (w: World, f: (d: World) => void): World => { const d = structuredClone(w); f(d); return d }

const inGroups = (w: World, key: string) => Object.values(w.groups).filter(g => (key[0] === 'p' ? g.pids : g.ships).includes(key.slice(2)))

// The folders a person is granted, and every folder inside those.
function covered(w: World, key: string) {
  const granted = new Set([...w.people[key].limits.folders, ...inGroups(w, key).flatMap(g => g.folders)])
  const out = new Set<string>()
  for (const fid in w.folders) {
    let f: string | null = fid
    for (let n = 0; f && n < 12; n++, f = w.folders[f]?.parent ?? null) if (granted.has(f)) { out.add(fid); break }
  }
  return out
}

function reach(w: World, key: string) {
  const own = w.people[key].limits, gs = inGroups(w, key)
  const libs = own.libs === null ? null : new Set([...own.libs, ...gs.flatMap(g => g.libs)])
  const open = new Set<string>(own.items)
  for (const fid of covered(w, key)) for (const r of w.folders[fid]?.items ?? []) open.add(r)
  const ages = [own.age, ...gs.map(g => g.age)].filter((a): a is number => a !== null)
  // the agent's combine: titles with no rating show only if every side that has an age allows them
  const unrated = [[own.age, own.unrated], ...gs.map(g => [g.age, g.unrated])].filter(([a]) => a !== null).every(([, u]) => u)
  return { libs, open, age: ages.length ? Math.min(...ages) : null, unrated, block: new Set([...own.block, ...gs.flatMap(g => g.block)]) }
}

const some = (l: string[], n = 3) => l.slice(0, n).join(', ') + (l.length > n ? ` and ${l.length - n} more` : '')

// What each person gains if the world goes from `a` to `b`. An empty list means nobody sees more.
export function gains(a: World, b: World): string[] {
  const out: string[] = []
  for (const key in b.people) {
    if (!a.people[key]) continue
    const x = reach(a, key), y = reach(b, key), who = b.people[key].name
    const seen = (r: ReturnType<typeof reach>, ref: string) => r.open.has(ref) || r.libs === null || r.libs.has(b.titles[ref]?.lib ?? a.titles[ref]?.lib)
    const names = Object.keys({ ...a.titles, ...b.titles }).filter(r => seen(y, r) && !seen(x, r)).map(r => (b.titles[r] ?? a.titles[r]).title).sort((p, q) => p.localeCompare(q))
    if (names.length) out.push(`${who} can see ${names.length} more title${names.length > 1 ? 's' : ''}: ${some(names)}.`)
    const libs = y.libs === null ? (x.libs === null ? [] : ['every library']) : [...y.libs].filter(l => x.libs !== null && !x.libs.has(l)).map(l => b.libs[l] ?? l)
    if (libs.length) out.push(`${who} can see everything in ${some(libs)}.`)
    const age = y.age === null ? x.age !== null : x.age !== null && y.age > x.age
    const block = [...x.block].filter(l => !y.block.has(l))
    const unrated = y.age !== null && y.unrated && !x.unrated
    if (age || block.length || unrated) out.push(`${who} no longer has ${[age ? 'an age limit of ' + x.age + (y.age === null ? '' : ' (it is ' + y.age + ' now)') : '', unrated ? 'the block on titles with no rating' : '', block.length ? 'the blocked ' + (block.length > 1 ? 'labels ' : 'label ') + some(block) : ''].filter(Boolean).join(' or ')}, so titles it hid can show.`)
  }
  return out
}

// Who is in the groups, for a line on a profile or a ship.
export const groupsOf = (w: World, key: string) => inGroups(w, key).map(g => g.name)
