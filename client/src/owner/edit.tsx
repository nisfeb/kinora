import './owner.css'
import { Fragment } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { Card, Detail, forget } from '../api'
import { href } from '../route'
import { Icon, toast } from '../ui'
import { adm, Busy, Confirm, enc, Fail, Field, Modal, useAct } from './common'
import { words } from './limits'
import { guard, useSure, useWould, Would } from './would'

// The item as the agent keeps it: what the scan found, and what the owner changed. Null is not changed.
type Person = { name: string; role: string; job: string }
type Found = {
  title: string; year: number | null; rating: string | null; labels: string[]; summary: string; genres: string[]; collections: string[]
  people: Person[]; studio: string; tagline: string; aired: string
}
type Edit = { [K in keyof Found]: Found[K] | null } & { clear: string[]; tags: string[] }
// A limit that the title holds from another copy or title. gone: that one is not there any more, and only then can it be let go of.
type Held = { kind: 'copy' | 'title'; rating: string | null; labels: string[]; gone: boolean; ref: string | null; title: string | null }
type Loaded = { scanned: Found; edit: Edit; held?: Held[] }

const JOBS = ['actor', 'director', 'writer', 'artist']
const blank = (p: Person) => !p.name.trim() && !p.role.trim()
const listText = (l: string[]) => l.join(', ')

type Spec = { k: keyof Found; label: string; help?: string; kind?: 'area' | 'date' | 'num' | 'people'; text: (v: any) => string; value: (t: string) => unknown; max?: number }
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
  { k: 'labels', label: 'Labels from the files', help: 'Separated by commas. This replaces the labels that the scan found, and it also hides labels that a later scan finds in a file. Hiding a label can let a profile see a title that it was kept from. To change who sees a title, use Tags, which no scan changes.', text: listText, value: words },
  { k: 'people', label: 'People', kind: 'people', text: (l: Person[]) => JSON.stringify(l), value: t => (JSON.parse(t) as Person[]).filter(p => !blank(p)).map(p => ({ ...p, name: p.name.trim() })) },
]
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

const COUNTS: Record<string, [number, number]> = { labels: [200, 100], genres: [200, 300], collections: [30, 300] }

// Only what was changed here is sent. The agent keeps the other fields as they are, and null undoes one.
export function ItemEdit({ d, onClose }: { d: Detail; onClose: () => void }) {
  const [got, setGot] = useState<Loaded | null>(null)
  const [loadErr, setLoadErr] = useState('')
  useEffect(() => { adm<Loaded>('/items/' + enc(d.id)).then(setGot, e => setLoadErr(e.message)) }, [])
  return (
    <Modal label={'Edit ' + d.title} onClose={onClose} wide>
      <h2>Edit this {d.kind}</h2>
      {d.versions && <p class="help">You have {d.versions.length} versions of this film. This changes only the one you opened, also who may see it. To tag all of them at once, select the film in its library.</p>}
      {loadErr ? <p class="err" role="alert">{loadErr}</p> : !got ? <p class="muted" role="status">Loading</p> : <Form d={d} got={got} onClose={onClose} />}
      {loadErr && <div class="row-btns"><button type="button" class="btn" onClick={onClose}>Close</button></div>}
    </Modal>
  )
}

function People({ value, onChange, bad }: { value: Person[]; onChange: (v: Person[]) => void; bad: string }) {
  const put = (i: number, p: Partial<Person>) => onChange(value.map((x, j) => (j === i ? { ...x, ...p } : x)))
  return (
    <fieldset class="field" aria-describedby={bad ? 'ef-people-err' : undefined}>
      <legend class="lab">People</legend>
      {value.map((p, i) => (
        <div class="row-btns" key={i} role="group" aria-label={'Person ' + (i + 1)}>
          <input id={'ef-people-' + i} aria-label={'Name of person ' + (i + 1)} aria-invalid={(bad && !p.name.trim() && !blank(p)) || undefined} value={p.name} maxLength={300} placeholder="Name" style="flex:2;min-width:8rem" onInput={e => put(i, { name: e.currentTarget.value })} />
          <input aria-label={'Role of person ' + (i + 1)} value={p.role} maxLength={300} placeholder="Role" style="flex:2;min-width:8rem" onInput={e => put(i, { role: e.currentTarget.value })} />
          <select class="sel" aria-label={'Job of person ' + (i + 1)} value={p.job} onChange={e => put(i, { job: e.currentTarget.value })}>{JOBS.map(j => <option key={j}>{j}</option>)}</select>
          <button type="button" class="btn" aria-label={'Remove person ' + (i + 1)} onClick={() => onChange(value.filter((_, j) => j !== i))}><Icon n="close" /></button>
        </div>
      ))}
      {bad && <p class="err" id="ef-people-err">{bad}</p>}
      <div class="row-btns"><button type="button" class="btn" onClick={() => onChange([...value, { name: '', role: '', job: 'actor' }])}>Add a person</button></div>
    </fieldset>
  )
}

const LET_GO = { title: 'Let go of this limit?', text: 'It goes for good. No profile or friend sees more titles after this.', yes: 'Let go of it' }

// One limit of another copy or title. Only one from a copy that is gone has a button. The title that is still there is the one to edit.
// The question who sees more is asked when the line shows, and the confirm is the one of every change that lets people see more.
function HeldLine({ id, h, gone }: { id: string; h: Held; gone: () => void }) {
  const body = { rating: h.rating, labels: h.labels }
  const { ask, names } = useWould(h.gone ? { path: '/would', body: { release: { iid: id, ...body } } } : null)
  const who = useSure(guard(ask, names) ?? LET_GO)
  const { busy, run, err } = useAct()
  const send = () => run(async () => { await adm('/items/' + enc(id) + '/release', 'POST', body); gone(); toast('Let go of it') })
  const what = h.labels.length && h.rating ? 'labels and age rating' : h.rating ? 'age rating' : 'labels'
  const detail = [h.rating, ...h.labels].filter(Boolean).join(', ')
  return (
    <div class="stack">
      <p class="help">Also {h.labels.length && !h.rating ? 'hidden' : 'limited'} by the {what} of {h.gone ? 'a copy that is gone' : <>another {h.kind}{h.ref && <>: <a href={href('i', h.ref)}>{h.title ?? 'that one'}</a></>}</>} ({detail}).
        {!h.gone && ' To change it, edit that one.'}</p>
      {h.gone && <div class="row-btns"><button type="button" class="btn" disabled={ask.state === 'loading'} aria-label={'Let go of the limit from a copy that is gone: ' + detail} onClick={who.open}>Let go of it</button></div>}
      <Fail err={err} />
      {who.sure && <Confirm title={who.sure.title} yes={who.sure.yes} busy={busy} onNo={who.close} text={who.sure.text} onYes={() => who.yes(send)} />}
    </div>
  )
}

function Form({ d, got, onClose }: { d: Detail; got: Loaded; onClose: () => void }) {
  const { scanned: sc, edit: ed } = got
  const cleared = (k: string) => ed.clear.includes(k)
  const now = (k: keyof Found) => (cleared(k) ? null : ed[k] ?? sc[k])
  const yours = (k: keyof Found) => ed[k] != null || cleared(k)
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map(f => [f.k, f.text(now(f.k) ?? (f.k === 'people' ? [] : ''))])))
  const [init] = useState(draft)
  const [reset, setReset] = useState<Set<string>>(new Set())
  const [tags, setTags] = useState(ed.tags)
  const [step, setStep] = useState<'rating' | 'who' | null>(null)
  const [dropped, setLet] = useState<Set<string>>(new Set())
  const held = (got.held ?? []).filter(h => !dropped.has(JSON.stringify(h)))
  const { busy, run, err } = useAct()
  const set = (k: string, v: string) => { setDraft(x => ({ ...x, [k]: v })); setReset(r => { const n = new Set(r); n.delete(k); return n }) }
  const back = (f: Spec) => { setDraft(x => ({ ...x, [f.k]: f.text(sc[f.k] ?? (f.k === 'people' ? [] : '')) })); setReset(r => new Set(r).add(f.k)) }
  const changed = (f: Spec) => draft[f.k].trim() !== init[f.k].trim() && !reset.has(f.k)
  // Only a field that was changed is checked, so a value that the scan found and that is out of range does not block a save.
  const problem = (f: Spec): string => {
    if (!changed(f)) return ''
    const t = draft[f.k]
    if (f.k === 'title') return t.trim() ? '' : 'The title cannot be empty.'
    if (f.k === 'year') { const y = Number(t); return !t.trim() || (Number.isInteger(y) && y >= 1800 && y <= 2200) ? '' : 'Use a year between 1800 and 2200, or leave the year empty.' }
    if (f.k === 'aired') return !t || /^\d{4}-\d{2}-\d{2}$/.test(t) ? '' : 'Use a date such as 1999-12-31, or leave it empty.'
    if (f.k === 'people') {
      const p = (f.value(t) as Person[])
      return p.length > 100 ? 'At most 100 people.' : p.some(x => !x.name) ? 'Every person needs a name.' : ''
    }
    const c = COUNTS[f.k]
    if (c) { const l = f.value(t) as string[]; return l.length > c[0] || l.some(x => x.length > c[1]) ? `At most ${c[0]} entries of ${c[1]} characters.` : '' }
    return ''
  }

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
  const add = tags.filter(t => !ed.tags.includes(t)), del = ed.tags.filter(t => !tags.includes(t))
  const first = FIELDS.find(f => problem(f))
  const b = body()
  const fields = !first && Object.keys(b).length > 0, tagged = add.length > 0 || del.length > 0
  const { ask, names } = useWould(fields || tagged ? { path: '/would', body: { ...(fields && { iid: d.id, edit: b }), ...(tagged && { tags: { refs: [d.ref], add, del } }) } } : null)
  const gate = guard(ask, names)
  const who = useSure(gate)
  // The ship says which poke opens fewer titles, and that one goes first. If the second is refused, the
  // first has been saved and nobody has seen more than the answer said.
  const send = () => run(async () => {
    const parts: Record<string, () => Promise<unknown>> = {
      edit: () => adm('/items/' + enc(d.id), 'PUT', b),
      tags: () => adm('/tags', 'POST', { refs: [d.ref], add, del }),
    }
    const order = (ask.state === 'done' && ask.answer.order) || ['edit', 'tags']
    const todo = order.filter(k => (k === 'edit' ? Object.keys(b).length > 0 : add.length > 0 || del.length > 0))
    for (const [i, k] of todo.entries()) {
      try { await parts[k]() } catch (e) {
        if (i) forget()
        throw new Error((i ? `The ${todo[0] === 'edit' ? 'field changes' : 'tags'} were saved. The ${k === 'edit' ? 'field changes were' : 'tags were'} not: ` : '') + (e as Error).message)
      }
    }
    forget(); onClose(); toast('Saved')
  })
  const after = () => { if (gate) { who.open(); setStep('who') } else { setStep(null); send() } }
  const save = (e: Event) => {
    e.preventDefault()
    if (first) { document.getElementById(first.k === 'people' ? 'ef-people-0' : 'ef-' + first.k)?.focus(); return }
    if (clearsRating) setStep('rating'); else after()
  }
  const found = (f: Spec) => f.text(sc[f.k] ?? (f.k === 'people' ? [] : ''))
  const status = (f: Spec) => {
    const mine = !reset.has(f.k) && (changed(f) || yours(f.k))
    const was = found(f)
    const shown = f.k === 'people' ? ((sc.people.length ? sc.people.length + ' people' : '')) : was
    return (
      <span class="help" id={'ef-' + f.k + '-help'}><strong>{mine ? 'Yours' : shown ? 'Found.' : 'Nothing found.'}</strong>
        {mine && !reset.has(f.k) && (shown || f.k === 'year' || f.k === 'rating') ? <> {'\u2013'} the scan found {shown ? <q>{shown}</q> : 'nothing'}. </> : ' '}
        {yours(f.k) && !reset.has(f.k) && <button type="button" class="btn" aria-label={`Use the found ${f.label.toLowerCase()}`} onClick={() => back(f)}>Use the found one</button>}
        {reset.has(f.k) && 'The found one comes back when you save. '}
        {f.help && <span class="hint">{f.help}</span>}
      </span>
    )
  }

  return (
    <form class="stack" onSubmit={save} noValidate>
      <p class="help">Your edits win over anything that a scan or a search finds, and nothing later changes them. Saving sends only the fields that you change here, so two people editing different fields lose nothing.</p>
      {FIELDS.map(f => {
        const id = 'ef-' + f.k
        const bad = problem(f)
        const desc = id + '-help' + (bad ? ' ' + id + '-err' : '')
        const fld = f.kind === 'people' ? <People value={JSON.parse(draft.people)} bad={bad} onChange={v => set('people', JSON.stringify(v))} />
          : f.kind === 'area' ? <textarea id={id} rows={4} value={draft[f.k]} maxLength={f.max} aria-describedby={desc} onInput={e => set(f.k, e.currentTarget.value)} />
            : <input id={id} type={f.kind === 'date' ? 'date' : 'text'} inputMode={f.kind === 'num' ? 'numeric' : undefined} data-autofocus={f.k === 'title' ? true : undefined} value={draft[f.k]} maxLength={f.max}
              aria-invalid={!!bad || undefined} aria-describedby={desc} onInput={e => set(f.k, e.currentTarget.value)} />
        return (
          <Fragment key={f.k}>
            {f.k === 'labels' && <TagBox value={tags} onChange={setTags} />}
            <div class="field">
              {f.kind === 'people' ? null : <label for={id}><span class="lab">{f.label}</span></label>}
              {fld}
              {f.kind === 'people' ? null : status(f)}
              {bad && f.kind !== 'people' && <p class="err" id={id + '-err'}>{bad}</p>}
            </div>
            {f.k === 'labels' && held.length > 0 && (
              <div class="field" role="group" aria-label="Limits from other copies and titles">
                <span class="lab">Limits from other copies and titles</span>
                {held.map(h => <HeldLine key={JSON.stringify(h)} id={d.id} h={h} gone={() => setLet(x => new Set(x).add(JSON.stringify(h)))} />)}
              </div>
            )}
          </Fragment>
        )
      })}
      <Would ask={ask} names={names} />
      {clearsRating && <p class="err" role="alert">The rating will be empty. An empty rating counts as no rating. A profile that allows unrated titles may then see this title, and a season or episode takes the rating of its show. To go back to the rating that the scan found, use "Use the found one" instead.</p>}
      <Fail err={err} />
      <div class="row-btns">
        <button type="button" class="btn" onClick={onClose}>Cancel</button>
        <button class="btn primary" disabled={busy}><Busy on={busy}>Save</Busy></button>
      </div>
      {step === 'rating' && <Confirm title="Clear the rating?" yes="Clear the rating" busy={busy} onNo={() => setStep(null)}
        text="An unrated title may become visible to a profile that allows unrated titles, and a season or an episode takes the rating of its show. This holds for as long as the rating is empty." onYes={after} />}
      {step === 'who' && who.sure && <Confirm title={who.sure.title} yes={who.sure.yes} busy={busy} onNo={() => { who.close(); setStep(null) }} text={who.sure.text} onYes={() => who.yes(send)?.then(() => setStep(null))} />}
    </form>
  )
}

type Result = { changed: string[]; unchanged: string[]; unknown: string[]; missing: string[]; error: string | null }

// Tags for a selection of titles. Adding never replaces the tags that they have.
export function BulkTags({ cards, onClose, onDone }: { cards: Card[]; onClose: () => void; onDone?: () => void }) {
  const mine = cards.filter(c => !c.from)
  const skipped = cards.length - mine.length
  const [add, setAdd] = useState('')
  const [del, setDel] = useState('')
  const [res, setRes] = useState<Result | null>(null)
  const [done, setDone] = useState(0)
  const { busy, run, err } = useAct()
  const [a, r] = [words(add), words(del)]
  const refs = res ? res.unchanged : mine.map(c => c.ref)
  const { ask, names } = useWould(refs.length && (a.length || r.length) ? { path: '/would', body: { tags: { refs, add: a, del: r } } } : null)
  const gate = guard(ask, names)
  const who = useSure(gate)
  const name = (ref: string) => cards.find(c => c.ref === ref)?.title ?? ref
  const send = () => run(async () => {
    const x = await adm<Result>('/tags', 'POST', { refs, add: a, del: r })
    forget(); setRes(x); setDone(n => n + x.changed.length)
    if (!x.unchanged.length && !x.unknown.length) { toast(`Tagged ${done + x.changed.length} title${done + x.changed.length === 1 ? '' : 's'}`); onDone?.() }
  })
  const go = (e: Event) => { e.preventDefault(); if (gate) who.open(); else send() }
  const list = (title: string, l: string[]) => l.length > 0 && <><p>{title}</p><ul>{l.map(x => <li key={x}>{name(x)}</li>)}</ul></>
  const bad = res && (res.unchanged.length > 0 || res.unknown.length > 0 || res.missing.length > 0)
  return (
    <Modal label="Tag titles" onClose={onClose}>
      <form class="stack" onSubmit={go}>
        <h2>Tag {mine.length} {mine.length === 1 ? 'title' : 'titles'}</h2>
        {skipped > 0 && <p class="help">{skipped} {skipped === 1 ? 'title is' : 'titles are'} from a friend and cannot be tagged here. {skipped === 1 ? 'It is' : 'They are'} left out.</p>}
        <Field label="Add tags" help="Separated by commas. The titles keep the tags that they have."><input data-autofocus value={add} readOnly={!!res} placeholder="for example: Heist, Christmas" autocomplete="off" onInput={e => setAdd(e.currentTarget.value)} /></Field>
        <Field label="Remove tags" help="Separated by commas. This takes away tags that were added here. A label that comes from a file stays."><input value={del} readOnly={!!res} autocomplete="off" onInput={e => setDel(e.currentTarget.value)} /></Field>
        <p class="help">Friends you share these titles with can see their tags.</p>
        <Would ask={ask} names={names} />
        <Fail err={err} />
        {res && bad && (
          <div class="panel bad" role="alert">
            <h3>Not all titles were tagged</h3>
            <p>{res.error} {done} {done === 1 ? 'title was' : 'titles were'} changed.</p>
            {list('Not changed:', res.unchanged)}
            {list('May or may not be changed. The ship did not say. Look at them before you try again:', res.unknown)}
            {list('Gone, and left out:', res.missing)}
          </div>
        )}
        <div class="row-btns">
          <button type="button" class="btn" onClick={onClose}>{res ? 'Close' : 'Cancel'}</button>
          {(!res || res.unchanged.length > 0) && <button class="btn primary" disabled={busy || !refs.length || (!a.length && !r.length)}><Busy on={busy}>{res ? 'Try the rest again' : 'Apply'}</Busy></button>}
        </div>
      </form>
      {who.sure && <Confirm title={who.sure.title} yes={who.sure.yes} busy={busy} onNo={who.close} text={who.sure.text} onYes={() => who.yes(send)} />}
    </Modal>
  )
}
export default ItemEdit
