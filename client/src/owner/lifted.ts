import type { Limits } from './limits'

// What a change takes away from a person that is not about a title: an age limit, the block on titles
// with no rating, a blocked label, a list of labels that a title needs, an end date. The agent's answer
// names titles only, and a limit that lifts may not open one today. So this says it from the limits as
// they are saved, before and after, with the groups a person is in. Which titles open is the agent's word.
export type G = { name: string; pids: string[]; ships: string[]; folders: string[]; age: number | null; unrated: boolean; block: string[] }
export type View = { people: Record<string, { name: string; limits: Limits }>; groups: Record<string, G> } // people: 'p:<pid>' and 's:<~ship>'

// The changes that a page asks about. The gateway checks each as the route that does it checks it.
export type Act =
  | { folder: { fid: string; name?: string; parent?: string | null } }
  | { 'drop-folder': { fid: string } }
  | { 'folder-items': { fid: string; add: string[]; del: string[] } }
  | { group: { gid: string; group: Record<string, unknown> } }
  | { 'drop-group': { gid: string } }
  | { profile: { pid: string; profile: { limits: Partial<Limits> } } }
  | { share: { ship: string; limits: Limits; comet?: boolean } }
  | { unshare: { ship: string } }

const blank: G = { name: '', pids: [], ships: [], folders: [], age: null, unrated: false, block: [] }
function apply(v: View, acts: Act[]): View {
  const d = structuredClone(v)
  for (const a of acts) {
    if ('profile' in a && d.people['p:' + a.profile.pid]) d.people['p:' + a.profile.pid].limits = { ...d.people['p:' + a.profile.pid].limits, ...a.profile.profile.limits }
    else if ('share' in a) d.people['s:' + a.share.ship] = { name: a.share.ship, limits: a.share.limits }
    else if ('unshare' in a) { delete d.people['s:' + a.unshare.ship]; for (const g of Object.values(d.groups)) g.ships = g.ships.filter(s => s !== a.unshare.ship) }
    else if ('group' in a) d.groups[a.group.gid] = { ...(d.groups[a.group.gid] ?? blank), ...a.group.group }
    else if ('drop-group' in a) delete d.groups[a['drop-group'].gid]
  }
  return d
}

const low = (l: string[]) => new Set(l.map(x => x.toLowerCase()))
function reach(v: View, key: string) {
  const own = v.people[key].limits
  const gs = Object.values(v.groups).filter(g => (key[0] === 'p' ? g.pids : g.ships).includes(key.slice(2)))
  const ages = [own.age, ...gs.map(g => g.age)].filter((a): a is number => a !== null)
  // the titles with no rating show only if every side that has an age allows them
  const unrated = [[own.age, own.unrated], ...gs.map(g => [g.age, g.unrated])].filter(([a]) => a !== null).every(([, u]) => u)
  return { age: ages.length ? Math.min(...ages) : null, unrated, block: low([...own.block, ...gs.flatMap(g => g.block)]), allow: low(own.allow ?? []), until: own.until ?? null }
}
const some = (l: string[], n = 3) => l.slice(0, n).join(', ') + (l.length > n ? ` and ${l.length - n} more` : '')

export function lifted(v: View, acts: Act[]): string[] {
  const b = apply(v, acts), out: string[] = []
  for (const key in b.people) {
    if (!v.people[key]) continue
    const x = reach(v, key), y = reach(b, key), who = b.people[key].name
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
