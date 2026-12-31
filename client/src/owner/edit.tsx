import './owner.css'
import { useState } from 'preact/hooks'
import { Detail, forget } from '../api'
import { toast } from '../ui'
import { adm, Busy, enc, Fail, Field, Modal, useAct } from './common'
import { Labels } from './limits'

// Only what was changed here is sent. The gateway keeps the edits of the other fields, and null undoes one.
export function ItemEdit({ d, onClose }: { d: Detail & { labels?: string[] }; onClose: () => void }) {
  const [title, setTitle] = useState(d.title)
  const [year, setYear] = useState(d.year ? String(d.year) : '')
  const [rating, setRating] = useState(d.rating ?? '')
  const [labels, setLabels] = useState<string[]>(d.labels ?? [])
  const [genres, setGenres] = useState<string[]>(d.genres)
  const [summary, setSummary] = useState(d.summary)
  // as it was when this opened: the page behind may load it again meanwhile
  const [old] = useState<Record<string, unknown>>({ ...d, year: d.year || null, rating: d.rating || null, labels: d.labels ?? [] })
  const { busy, run, err } = useAct()
  const y = year.trim() ? Number(year) : null
  const yearBad = y !== null && !(Number.isInteger(y) && y >= 1800 && y <= 2200)
  const save = (e: Event) => {
    e.preventDefault()
    const now = { title: title.trim(), year: y, rating: rating.trim() || null, labels, genres, summary }
    const body = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(old[k])))
    run(async () => { await adm('/items/' + enc(d.id), 'PUT', body); forget(); onClose(); toast('Saved') })
  }
  return (
    <Modal label={'Edit ' + d.title} onClose={onClose} wide>
      <form class="stack" onSubmit={save}>
        <h2>Edit this {d.kind}</h2>
        <p class="help">Your edits win over anything a scan finds. Saving keeps only the fields that you change here as your edit.</p>
        <Field label="Title"><input data-autofocus value={title} maxLength={300} required onInput={e => setTitle(e.currentTarget.value)} /></Field>
        <Field label="Year" help="Between 1800 and 2200. A year that is set cannot be emptied here, only changed."><input inputMode="numeric" value={year} maxLength={4} aria-invalid={yearBad} onInput={e => setYear(e.currentTarget.value)} /></Field>
        <Field label="Age rating" help="For example G, PG-13, TV-MA. A rating that is set cannot be emptied here, only changed. Profiles and shares with an age limit use it.">
          <input value={rating} maxLength={24} onInput={e => setRating(e.currentTarget.value)} />
        </Field>
        <Labels label="Labels" help="Words you choose, separated by commas. Profiles and shares can allow or block them." value={labels} onChange={setLabels} />
        <Labels label="Genres" help="Separated by commas." value={genres} onChange={setGenres} />
        <Field label="Summary"><textarea rows={4} value={summary} maxLength={10000} onInput={e => setSummary(e.currentTarget.value)} /></Field>
        <Fail err={err} />
        <div class="row-btns">
          <button type="button" class="btn" onClick={onClose}>Cancel</button>
          <button class="btn primary" disabled={busy || !title.trim() || yearBad}><Busy on={busy}>Save</Busy></button>
        </div>
      </form>
    </Modal>
  )
}
export default ItemEdit
