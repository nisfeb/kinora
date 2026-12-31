import { useEffect, useState } from 'preact/hooks'
import { adm, Prof } from './common'
import type { Act, G, View } from './lifted'
import type { Limits } from './limits'
export type { Act }

// Who would see more or fewer of our titles after a change. The agent says it, by running the real
// change on a copy of its state, so no rule is copied here. A question that fails or is still on its
// way is never read as "nothing changes".
export type Side = { count: number; titles: { ref: string; title: string }[] }
type Row = { gain: Side; lose: Side }
export type Answer = { profiles: Record<string, Row>; ships: Record<string, Row>; order?: ('edit' | 'tags')[] }
export type Ask = { state: 'idle' } | { state: 'loading' } | { state: 'failed'; message: string; code?: string } | { state: 'done'; answer: Answer }
export type Question = { path: string; body: unknown }

// A person or friend is named with the groups they are in, because a group can be the way they gain.
// The friends are keyed by ship, which no profile id can be.
export async function loadNames() {
  const [p, gs] = await Promise.all([adm<{ id: string; name: string }[]>('/profiles'), adm<{ name: string; pids: string[]; ships: string[] }[]>('/groups').catch(() => [])])
  const of = (key: string, inn: (g: { pids: string[]; ships: string[] }) => string[]) => {
    const n = gs.filter(g => inn(g).includes(key)).map(g => g.name)
    return n.length ? ` (in the ${n.length === 1 ? 'group' : 'groups'} ${n.join(', ')})` : ''
  }
  const m: Record<string, string> = {}
  for (const x of p) m[x.id] = x.name + of(x.id, g => g.pids)
  for (const g of gs) for (const sh of g.ships) m[sh] = sh + of(sh, g => g.ships)
  return m
}

// The limits of the people and ships, and the groups, for the sentences about lifted limits.
export async function loadView(): Promise<View> {
  const [profs, shares, groups] = await Promise.all([adm<Prof[]>('/profiles'), adm<{ ship: string; limits: Limits }[]>('/shares'), adm<(G & { gid: string })[]>('/groups')])
  const people: View['people'] = {}
  for (const p of profs) if (!p.owner) people['p:' + p.id] = { name: p.name, limits: p.limits }
  for (const s of shares) people['s:' + s.ship] = { name: s.ship, limits: s.limits }
  return { people, groups: Object.fromEntries(groups.map(g => [g.gid, g])) }
}

// Asks after a pause, once for each question, and again when it changes. No question is idle.
// The edit and the tags of one save are in one question, because together they can open a title that
// neither opens alone.
export function useWould(q: Question | null) {
  // The answer is kept with the question it belongs to. For the render in which the question has
  // changed and the effect has not run yet, it is not the answer, and that render says loading.
  const [st, setSt] = useState<{ key: string; ask: Ask }>({ key: '', ask: { state: 'idle' } })
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => { loadNames().then(setNames, () => {}) }, [])
  const key = JSON.stringify(q)
  useEffect(() => {
    if (!q) return
    let live = true
    const t = setTimeout(() => {
      adm<Answer>(q.path, 'POST', q.body).then(
        r => live && setSt({ key, ask: { state: 'done', answer: r } }),
        e => live && setSt({ key, ask: { state: 'failed', message: (e as Error).message, code: (e as { code?: string }).code } }))
    }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [key])
  const ask: Ask = !q ? { state: 'idle' } : st.key === key ? st.ask : { state: 'loading' }
  return { ask, names }
}

const list = (s: Side) => s.titles.map(t => t.title).join(', ') + (s.count > s.titles.length ? ` and ${s.count - s.titles.length} more` : '')
const plural = (n: number) => (n === 1 ? 'title' : 'titles')

// One sentence for each person or friend that the change reaches.
export function lines(a: Answer, names: Record<string, string>, pick: 'gain' | 'lose') {
  const out: string[] = []
  const add = (who: string, r: Row) => {
    const s = r[pick]
    if (s.count) out.push(pick === 'gain' ? `${who} will see ${s.count} more ${plural(s.count)}: ${list(s)}.` : `${who} will no longer see ${s.count} ${plural(s.count)}: ${list(s)}.`)
  }
  for (const [k, v] of Object.entries(a.profiles)) add(names[k] ?? k, v)
  for (const [k, v] of Object.entries(a.ships)) add('The friend ' + (names[k] ?? k), v)
  return out
}

// What a save must be asked about, or null when the answer is known and nobody sees more.
// blind is set when nothing is known, and then saving is the owner's call.
export function guard(ask: Ask, names: Record<string, string>): { title: string; text: string; yes: string; blind?: boolean } | null {
  if (ask.state === 'idle') return null
  if (ask.state === 'failed' && ask.code === 'too-big') return { title: 'Too many titles to check at once', text: 'The ship cannot check this many titles in one question, so it cannot say who would see more of them. Saving may let someone see a title that you meant to keep from them. To have it checked, tag fewer titles at a time.', yes: 'Save anyway', blind: true }
  if (ask.state !== 'done') return { title: 'Cannot tell who this changes', text: 'The ship has not said who would see more or fewer titles after this change. Saving may let someone see a title that you meant to keep from them.', yes: 'Save anyway', blind: true }
  const g = lines(ask.answer, names, 'gain')
  return g.length ? { title: 'This lets people see more', text: g.join(' '), yes: 'Save and let them see it' } : null
}

type Gate = NonNullable<ReturnType<typeof guard>>

// The confirm keeps the question it was opened for, so it cannot vanish or change its words under a
// finger when the answer arrives. If the answer then says more than the confirm said (people would
// see more, and the confirm was the one for "cannot tell"), Yes shows the new question and saves nothing.
export function useSure(gate: Gate | null) {
  const [sure, set] = useState<Gate | null>(null)
  return {
    sure,
    open: () => set(gate),
    close: () => set(null),
    yes: (save: () => Promise<unknown> | void) => {
      if (gate && sure && gate.text !== sure.text && !gate.blind) { set(gate); return }
      return Promise.resolve(save()).then(() => set(null))
    },
  }
}

export function Would({ ask, names }: { ask: Ask; names: Record<string, string> }) {
  if (ask.state === 'idle') return null
  if (ask.state === 'loading') return <p class="help" role="status">Checking who this changes</p>
  if (ask.state === 'failed') return <div class="panel bad" role="alert"><p><strong>Cannot tell who this changes.</strong> {ask.message} You can still save, and you will be asked to confirm.</p></div>
  const [g, l] = [lines(ask.answer, names, 'gain'), lines(ask.answer, names, 'lose')]
  return (
    <div class="panel" role="status">
      {g.map(x => <p key={x}><strong>{x}</strong></p>)}
      {l.map(x => <p key={x}>{x}</p>)}
      {!g.length && !l.length && <p>No profile or friend sees more or fewer of your titles after this.</p>}
      <p class="help">A friend's title is named with the friend. It is judged for profiles, and a friend never sees one from another friend.</p>
    </div>
  )
}
