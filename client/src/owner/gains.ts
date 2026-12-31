import type { Limits } from './limits'

// The pure part of the access warning: who sees what, and what a change opens. No browser, so a plain node test can run it.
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
  // the agent compares labels without regard to case, and only a person's own allow list counts, since groups have none
  const low = (l: string[]) => new Set(l.map(x => x.toLowerCase()))
  return { libs, open, age: ages.length ? Math.min(...ages) : null, unrated, block: low([...own.block, ...gs.flatMap(g => g.block)]), allow: low(own.allow ?? []), until: own.until ?? null }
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
    // titles the catalog does not hold now cannot be named, but the folder gives them to the person if they come back
    const gone = [...y.open].filter(r => !x.open.has(r) && !a.titles[r] && !b.titles[r]).length
    if (gone) out.push(`${who} is also given ${gone} title${gone > 1 ? 's' : ''} that ${gone > 1 ? 'are' : 'is'} not in the catalog now, and ${gone > 1 ? 'they show' : 'it shows'} if ${gone > 1 ? 'they come' : 'it comes'} back.`)
    const libs = y.libs === null ? (x.libs === null ? [] : ['every library']) : [...y.libs].filter(l => x.libs !== null && !x.libs.has(l)).map(l => b.libs[l] ?? l)
    if (libs.length) out.push(`${who} can see everything in ${some(libs)}.`)
    const age = y.age === null ? x.age !== null : x.age !== null && y.age > x.age
    const block = [...x.block].filter(l => !y.block.has(l))
    const unrated = y.age !== null && y.unrated && !x.unrated
    // an empty allow list means no restriction, so what opens titles is to empty it, or to add a label to one that has labels
    const allowOff = x.allow.size > 0 && y.allow.size === 0
    const allowNew = x.allow.size > 0 ? [...y.allow].filter(l => !x.allow.has(l)) : []
    const until = x.until !== null && (y.until === null || y.until > x.until)
    if (age || block.length || unrated || allowOff || until) out.push(`${who} no longer has ${[age ? 'an age limit of ' + x.age + (y.age === null ? '' : ' (it is ' + y.age + ' now)') : '', unrated ? 'the block on titles with no rating' : '', allowOff ? 'the list of labels that a title needs' : '', until ? (y.until === null ? 'an end date' : 'the end date it had') : '', block.length ? 'the blocked ' + (block.length > 1 ? 'labels ' : 'label ') + some(block) : ''].filter(Boolean).join(' or ')}, so titles it hid can show.`)
    if (allowNew.length) out.push(`${who} can now also see titles with the ${allowNew.length > 1 ? 'labels' : 'label'} ${some(allowNew)}.`)
  }
  return out
}

// Who is in the groups, for a line on a profile or a ship.
export const groupsOf = (w: World, key: string) => inGroups(w, key).map(g => g.name)
