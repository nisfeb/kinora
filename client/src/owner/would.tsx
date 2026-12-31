import { useEffect, useState } from 'preact/hooks'
import { adm } from './common'

// Who would see more or fewer of our titles after a change. The agent says it, by running the real
// change on a copy of its state, so no rule is copied here. A question that fails or is still on its
// way is never read as "nothing changes".
export type Side = { count: number; titles: { ref: string; title: string }[] }
type Row = { gain: Side; lose: Side }
export type Answer = { covers: string; profiles: Record<string, Row>; ships: Record<string, Row> }
export type Ask = { state: 'idle' } | { state: 'loading' } | { state: 'failed'; message: string } | { state: 'done'; answer: Answer }
export type Question = { path: string; body: unknown }

const join = (a: Side, b: Side): Side => {
  const seen = new Set(a.titles.map(t => t.ref))
  const both = b.titles.filter(t => seen.has(t.ref)).length
  return { count: a.count + b.count - both, titles: [...a.titles, ...b.titles.filter(t => !seen.has(t.ref))].slice(0, 20) }
}
const merge = (a: Answer, b: Answer): Answer => {
  const one = (x: Record<string, Row>, y: Record<string, Row>) => {
    const out = { ...x }
    for (const [k, v] of Object.entries(y)) out[k] = out[k] ? { gain: join(out[k].gain, v.gain), lose: join(out[k].lose, v.lose) } : v
    return out
  }
  return { covers: a.covers, profiles: one(a.profiles, b.profiles), ships: one(a.ships, b.ships) }
}

// Asks after a pause, once for each question, and again when one changes. No question is idle.
export function useWould(qs: Question[]) {
  const [ask, setAsk] = useState<Ask>({ state: 'idle' })
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => { adm<{ id: string; name: string }[]>('/profiles').then(p => setNames(Object.fromEntries(p.map(x => [x.id, x.name]))), () => {}) }, [])
  const key = JSON.stringify(qs)
  useEffect(() => {
    if (!qs.length) { setAsk({ state: 'idle' }); return }
    setAsk({ state: 'loading' })
    let live = true
    const t = setTimeout(() => {
      Promise.all(qs.map(q => adm<Answer>(q.path, 'POST', q.body))).then(
        r => live && setAsk({ state: 'done', answer: r.reduce(merge) }),
        e => live && setAsk({ state: 'failed', message: (e as Error).message }))
    }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [key])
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
  for (const [k, v] of Object.entries(a.ships)) add('The friend ' + k, v)
  return out
}

// What a save must be asked about, or null when the answer is known and nobody sees more.
export function guard(ask: Ask, names: Record<string, string>): { title: string; text: string; yes: string } | null {
  if (ask.state === 'idle') return null
  if (ask.state !== 'done') return { title: 'Cannot tell who this changes', text: 'The ship has not said who would see more or fewer titles after this change. Saving may let someone see a title that you meant to keep from them.', yes: 'Save anyway' }
  const g = lines(ask.answer, names, 'gain')
  return g.length ? { title: 'This lets people see more', text: g.join(' '), yes: 'Save and let them see it' } : null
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
      <p class="help">This covers your own titles. A friend's titles are not checked.</p>
    </div>
  )
}
