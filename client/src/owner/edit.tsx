import './owner.css'
import { useEffect, useState } from 'preact/hooks'
import { Card, Detail, forget } from '../api'
import { Icon, toast } from '../ui'
import { adm, Busy, Confirm, enc, Fail, Field, Modal, useAct } from './common'
import { Limits, words } from './limits'

// The item as the agent keeps it: what the scan found, and what the owner changed. Null is not changed.
type Person = { name: string; role: string; job: string }
type Found = {
  title: string; year: number | null; rating: string | null; labels: string[]; summary: string; genres: string[]; collections: string[]
  people: Person[]; studio: string; tagline: string; aired: string
}
type Edit = { [K in keyof Found]: Found[K] | null } & { clear: string[]; tags: string[] }
type Loaded = { scanned: Found; edit: Edit }
type Who = { name: string; limits: Limits }

const JOBS = ['actor', 'director', 'writer', 'artist']
const peopleText = (l: Person[]) => l.map(p => [p.name, p.role, p.job].join(' | ')).join('\n')
const peopleOf = (t: string): Person[] => t.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
  const [name = '', role = '', job = 'actor'] = l.split('|').map(x => x.trim())
  return { name, role, job: job || 'actor' }
})
const listText = (l: string[]) => l.join(', ')

type Spec = { k: keyof Found; label: string; help?: string; kind?: 'area' | 'date' | 'num'; text: (v: any) => string; value: (t: string) => unknown; max?: number }
const str = (v: unknown) => String(v ?? '')
const FIELDS: Spec[] = [
  { k: 'title', label: 'Title', text: str, value: t => t.trim(), max: 300 },
  { k: 'year', label: 'Year', kind: 'num', help: 'Between 1800 and 2200. Empty shows no year.', text: str, value: t => (t.trim() ? Number(t) : null), max: 4 },
  { k: 'rating', label: 'Age rating', help: 'For example G, PG-13, TV-MA. Profiles and shares with an age limit use it.', text: str, value: t => t.trim() || null, max: 24 },
  { k: 'summary', label: 'Summary', kind: 'area', text: str, value: t => t, max: 10000 },
  { k: 'tagline', label: 'Tagline', text: str, value: t => t.trim(), max: 300 },
  { k: 'studio', label: 'Studio', text: str, value: t => t.trim(), max: 300 },
  { k: 'aired', label: 'Release date', kind: 'date', text: str, value: t => t },
  { k: 'genres', label: 'Genres', help: 'Separated by commas.', text: listText, value: words },
  { k: 'collections', label: 'Collections', help: 'Separated by commas.', text: listText, value: words },
  { k: 'labels', label: 'Labels from the files', help: 'Separated by commas. This replaces the labels that the scan found. Tags below are added on top of them.', text: listText, value: words },
  { k: 'people', label: 'People', kind: 'area', help: 'One a line: name | role | job. The job is actor, director, writer or artist.', text: peopleText, value: peopleOf },
]
const low = (l: string[]) => new Set(l.map(x => x.toLowerCase()))
// The rule of the policy for labels alone: other limits still apply.
const sees = (l: Limits, labels: Set<string>) => (!l.allow.length || l.allow.some(a => labels.has(a.toLowerCase()))) && !l.block.some(b => labels.has(b.toLowerCase()))

// Who is let in or kept out by a change of labels. Only those that the change decides.
function Impact({ who, before, after }: { who: Who[]; before: string[]; after: string[] }) {
  const [b, a] = [low(before), low(after)]
  const hid = who.filter(w => sees(w.limits, b) && !sees(w.limits, a)).map(w => w.name)
  const shown = who.filter(w => !sees(w.limits, b) && sees(w.limits, a)).map(w => w.name)
  if (!hid.length && !shown.length) return null
  return (
    <div class="panel" role="status">
      {hid.length > 0 && <p><strong>This change hides the title from {hid.join(', ')}.</strong> Their limits block one of its tags, or allow only other tags.</p>}
      {shown.length > 0 && <p><strong>This change lets {shown.join(', ')} see the title</strong>, as far as labels go. Their other limits still apply.</p>}
    </div>
  )
}

// Profiles that are limited, and shares. Groups are not here yet.
function useWho() {
  const [who, set] = useState<Who[]>([])
  useEffect(() => {
    Promise.all([adm<{ name: string; owner: boolean; limits: Limits }[]>('/profiles'), adm<{ ship: string; limits: Limits }[]>('/shares')]).then(([p, s]) =>
      set([...p.filter(x => !x.owner).map(x => ({ name: x.name, limits: x.limits })), ...s.map(x => ({ name: 'friend ' + x.ship, limits: x.limits }))]), () => {})
  }, [])
  return who
}

function TagBox({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [t, setT] = useState('')
  const add = () => {
    const w = words(t).filter(x => x.length <= 100)
    if (w.length) onChange([...new Set([...value, ...w])].slice(0, 50))
    setT('')
  }
  return (
    <fieldset class="field">
      <legend class="lab">Tags</legend>
      <p class="help" id="tags-help">Themes or any word you like, such as Heist or Christmas. Up to 50. Profiles and shares can allow or block a tag, so a tag can change who sees this title. Friends you share this with can see its tags.</p>
      {value.length > 0 && (
        <ul class="chips" aria-label="Tags of this title">
          {value.map(v => <li key={v}><span>{v}</span><button type="button" class="x" aria-label={'Remove tag ' + v} onClick={() => onChange(value.filter(x => x !== v))}><Icon n="close" /></button></li>)}
        </ul>
      )}
      <div class="row-btns">
        <input aria-label="Add a tag" aria-describedby="tags-help" value={t} maxLength={100} placeholder="Add a tag" autocomplete="off" style="flex:1;min-width:10rem"
          onInput={e => setT(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <button type="button" class="btn" disabled={!t.trim()} onClick={add}>Add tag</button>
      </div>
    </fieldset>
  )
}

// Only what was changed here is sent. The agent keeps the other fields as they are, and null undoes one.
export function ItemEdit({ d, onClose }: { d: Detail; onClose: () => void }) {
  const [got, setGot] = useState<Loaded | null>(null)
  const [loadErr, setLoadErr] = useState('')
  useEffect(() => { adm<Loaded>('/items/' + enc(d.id)).then(setGot, e => setLoadErr(e.message)) }, [])
  return (
    <Modal label={'Edit ' + d.title} onClose={onClose} wide>
      <h2>Edit this {d.kind}</h2>
      {loadErr ? <p class="err" role="alert">{loadErr}</p> : !got ? <p class="muted" role="status">Loading</p> : <Form d={d} got={got} onClose={onClose} />}
      {loadErr && <div class="row-btns"><button type="button" class="btn" onClick={onClose}>Close</button></div>}
    </Modal>
  )
}

function Form({ d, got, onClose }: { d: Detail; got: Loaded; onClose: () => void }) {
  const { scanned: sc, edit: ed } = got
  const cleared = (k: string) => ed.clear.includes(k)
  const now = (k: keyof Found) => (cleared(k) ? null : ed[k] ?? sc[k])
  const yours = (k: keyof Found) => ed[k] != null || cleared(k)
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map(f => [f.k, f.text(now(f.k) ?? '')])))
  const [init] = useState(draft)
  const [reset, setReset] = useState<Set<string>>(new Set())
  const [tags, setTags] = useState(ed.tags)
  const [ask, setAsk] = useState(false)
  const { busy, run, err } = useAct()
  const who = useWho()
  const set = (k: string, v: string) => { setDraft(x => ({ ...x, [k]: v })); setReset(r => { const n = new Set(r); n.delete(k); return n }) }
  const back = (f: Spec) => { setDraft(x => ({ ...x, [f.k]: f.text(sc[f.k] ?? '') })); setReset(r => new Set(r).add(f.k)) }
  const changed = (f: Spec) => draft[f.k].trim() !== init[f.k].trim() && !reset.has(f.k)
  const year = draft.year.trim() ? Number(draft.year) : null
  const yearBad = year !== null && !(Number.isInteger(year) && year >= 1800 && year <= 2200)
  const people = peopleOf(draft.people)
  const peopleBad = people.length > 100 || people.some(p => !p.name || p.name.length > 300 || p.role.length > 300 || !JOBS.includes(p.job))
  const aired = draft.aired && !/^\d{4}-\d{2}-\d{2}$/.test(draft.aired)
  const bad = !draft.title.trim() || yearBad || peopleBad || aired || tags.length > 50

  const body = () => {
    const b: Record<string, unknown> = {}
    // clear is per field, so a form that was opened earlier does not undo what another one cleared
    const clear: Record<string, boolean> = {}
    for (const f of FIELDS) {
      if (reset.has(f.k)) { b[f.k] = null; if (f.k === 'year' || f.k === 'rating') clear[f.k] = false } else if (changed(f)) {
        const v = f.value(draft[f.k])
        if (f.k === 'year' || f.k === 'rating') { clear[f.k] = v === null; if (v !== null) b[f.k] = v } else b[f.k] = v
      }
    }
    if (Object.keys(clear).length) b.clear = clear
    return b
  }
  const clearsRating = !reset.has('rating') && draft.rating.trim() === '' && init.rating.trim() !== ''
  const labelsNow = reset.has('labels') ? sc.labels : (FIELDS.find(f => f.k === 'labels')!.value(draft.labels) as string[])
  const labelsWas = ed.labels ?? sc.labels
  const send = () => run(async () => {
    const b = body()
    const add = tags.filter(t => !ed.tags.includes(t)), del = ed.tags.filter(t => !tags.includes(t))
    if (Object.keys(b).length) await adm('/items/' + enc(d.id), 'PUT', b)
    if (add.length || del.length) {
      try { await adm('/tags', 'POST', { refs: [d.ref], add, del }) } catch (e) { forget(); throw new Error('Your other changes were saved. The tags were not: ' + (e as Error).message) }
    }
    forget(); onClose(); toast('Saved')
  })
  const save = (e: Event) => { e.preventDefault(); if (clearsRating) setAsk(true); else send() }

  return (
    <form class="stack" onSubmit={save}>
      <p class="help">Your edits win over anything that a scan or a search finds, and nothing later changes them. Saving sends only the fields that you change here, so two people editing different fields lose nothing.</p>
      {FIELDS.map(f => {
        const mine = !reset.has(f.k) && (changed(f) || yours(f.k))
        const found = f.text(sc[f.k] ?? '')
        const id = 'ef-' + f.k
        const fld = (
          f.kind === 'area' ? <textarea id={id} rows={f.k === 'people' ? 5 : 4} value={draft[f.k]} maxLength={f.max} onInput={e => set(f.k, e.currentTarget.value)} />
            : <input id={id} type={f.kind === 'date' ? 'date' : 'text'} inputMode={f.kind === 'num' ? 'numeric' : undefined} data-autofocus={f.k === 'title' ? true : undefined} value={draft[f.k]} maxLength={f.max}
              aria-invalid={(f.k === 'year' && yearBad) || (f.k === 'aired' && aired) || undefined} onInput={e => set(f.k, e.currentTarget.value)} />
        )
        return (
          <div class="field" key={f.k}>
            <label for={id}><span class="lab">{f.label}</span></label>
            {fld}
            <span class="help"><strong>{mine ? 'Yours' : 'Found'}</strong>
              {mine && !reset.has(f.k) && (found || f.k === 'year' || f.k === 'rating') ? <> {'\u2013'} the scan found {found ? <q>{f.k === 'people' ? found.split('\n').length + ' people' : found}</q> : 'nothing'}. </> : ' '}
              {yours(f.k) && !reset.has(f.k) && <button type="button" class="btn" aria-label={`Use the found ${f.label.toLowerCase()}`} onClick={() => back(f)}>Use the found one</button>}
              {reset.has(f.k) && 'The found one comes back when you save. '}
              {f.help}
            </span>
          </div>
        )
      })}
      <TagBox value={tags} onChange={setTags} />
      <Impact who={who} before={[...labelsWas, ...ed.tags]} after={[...labelsNow, ...tags]} />
      {clearsRating && <p class="err" role="alert">The rating will be empty. An empty rating counts as no rating. A profile that allows unrated titles may then see this title, and a season or episode takes the rating of its show. To go back to the rating that the scan found, use "Use the found one" instead.</p>}
      <Fail err={err} />
      <div class="row-btns">
        <button type="button" class="btn" onClick={onClose}>Cancel</button>
        <button class="btn primary" disabled={busy || bad}><Busy on={busy}>Save</Busy></button>
      </div>
      {ask && <Confirm title="Clear the rating?" yes="Clear the rating" busy={busy} onNo={() => setAsk(false)}
        text="An unrated title may become visible to a profile that allows unrated titles, and a season or an episode takes the rating of its show. This holds for as long as the rating is empty." onYes={() => send().then(() => setAsk(false))} />}
    </form>
  )
}

// Tags for a selection of titles. Adding never replaces the tags that they have.
export function BulkTags({ cards, onClose, onDone }: { cards: Card[]; onClose: () => void; onDone?: () => void }) {
  const mine = cards.filter(c => !c.from)
  const skipped = cards.length - mine.length
  const [add, setAdd] = useState('')
  const [del, setDel] = useState('')
  const [res, setRes] = useState<{ changed: string[]; unchanged: string[]; error: string | null } | null>(null)
  const { busy, run, err } = useAct()
  const who = useWho()
  const [a, r] = [words(add), words(del)]
  const name = (ref: string) => cards.find(c => c.ref === ref)?.title ?? ref
  // Those whose labels decide it: a profile that blocks an added tag, or allows only other tags.
  const hit = (t: string[], f: (l: Limits, x: string) => boolean) => who.filter(w => t.some(x => f(w.limits, x.toLowerCase()))).map(w => w.name)
  const hides = hit(a, (l, x) => l.block.some(b => b.toLowerCase() === x))
  const shows = [...hit(r, (l, x) => l.block.some(b => b.toLowerCase() === x)), ...hit(a, (l, x) => l.allow.some(b => b.toLowerCase() === x))]
  const go = (e: Event) => {
    e.preventDefault()
    run(async () => {
      const x = await adm<NonNullable<typeof res>>('/tags', 'POST', { refs: res?.unchanged ?? mine.map(c => c.ref), add: a, del: r })
      forget(); setRes(x)
      if (!x.unchanged.length) { toast(`Tagged ${(res?.changed.length ?? 0) + x.changed.length} titles`); onDone?.() }
    })
  }
  return (
    <Modal label="Tag titles" onClose={onClose}>
      <form class="stack" onSubmit={go}>
        <h2>Tag {mine.length} {mine.length === 1 ? 'title' : 'titles'}</h2>
        {skipped > 0 && <p class="help">{skipped} {skipped === 1 ? 'title is' : 'titles are'} from a friend and cannot be tagged here. {skipped === 1 ? 'It is' : 'They are'} left out.</p>}
        <Field label="Add tags" help="Separated by commas. The titles keep the tags that they have."><input data-autofocus value={add} placeholder="for example: Heist, Christmas" autocomplete="off" onInput={e => setAdd(e.currentTarget.value)} /></Field>
        <Field label="Remove tags" help="Separated by commas. This takes away tags that were added here. A label that comes from a file stays."><input value={del} autocomplete="off" onInput={e => setDel(e.currentTarget.value)} /></Field>
        <p class="help">Friends you share these titles with can see their tags.</p>
        {(hides.length > 0 || shows.length > 0) && (
          <div class="panel" role="status">
            {hides.length > 0 && <p><strong>Titles with these tags are hidden from {[...new Set(hides)].join(', ')}</strong>, who block a tag that you add.</p>}
            {shows.length > 0 && <p><strong>This may let {[...new Set(shows)].join(', ')} see more titles</strong>, because of the tags that you add or remove. Their other limits still apply.</p>}
          </div>
        )}
        <Fail err={err} />
        {res && res.unchanged.length > 0 && (
          <div class="panel bad" role="alert">
            <h3>Not all titles were tagged</h3>
            <p>{res.error} {res.changed.length} {res.changed.length === 1 ? 'title was' : 'titles were'} changed and {res.unchanged.length} {res.unchanged.length === 1 ? 'was' : 'were'} not.</p>
            <p>Not changed:</p>
            <ul>{res.unchanged.map(x => <li key={x}>{name(x)}</li>)}</ul>
            {res.changed.length > 0 && <><p>Changed:</p><ul>{res.changed.map(x => <li key={x}>{name(x)}</li>)}</ul></>}
          </div>
        )}
        <div class="row-btns">
          <button type="button" class="btn" onClick={onClose}>{res ? 'Close' : 'Cancel'}</button>
          <button class="btn primary" disabled={busy || !mine.length || (!a.length && !r.length)}><Busy on={busy}>{res?.unchanged.length ? 'Try the rest again' : 'Apply'}</Busy></button>
        </div>
      </form>
    </Modal>
  )
}
export default ItemEdit
