import './owner.css'
import { useState } from 'preact/hooks'
import { Detail, forget } from '../api'
import { toast } from '../ui'
import { adm, Busy, enc, Fail, Field, Modal, useAct } from './common'
import { Labels } from './limits'

// Fields that are left empty stay as they are: the gateway reads an empty value as "not edited".
// Saving replaces all of the item's edits, so every field shown here is sent.
export function ItemEdit({ d, onClose }: { d: Detail & { labels?: string[] }; onClose: () => void }) {
  const [title, setTitle] = useState(d.title)
  const [year, setYear] = useState(d.year ? String(d.year) : '')
  const [rating, setRating] = useState(d.rating ?? '')
  const [labels, setLabels] = useState<string[]>(d.labels ?? [])
  const [genres, setGenres] = useState<string[]>(d.genres)
  const [summary, setSummary] = useState(d.summary)
  const { busy, run, err } = useAct()
  const y = year.trim() ? Number(year) : null
  const yearBad = y !== null && !(Number.isInteger(y) && y >= 1800 && y <= 2200)
  const save = (e: Event) => {
    e.preventDefault()
    const body: Record<string, unknown> = { title: title.trim(), labels, genres, summary }
    if (y !== null) body.year = y
    if (rating.trim()) body.rating = rating.trim()
    run(async () => { await adm('/items/' + enc(d.id), 'PUT', body); forget(); onClose(); toast('Saved') })
  }
  return (
    <Modal label={'Edit ' + d.title} onClose={onClose} wide>
      <form class="stack" onSubmit={save}>
        <h2>Edit this {d.kind}</h2>
        <p class="help">Your edits win over anything a scan finds. Saving keeps everything shown here as your edit.</p>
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
