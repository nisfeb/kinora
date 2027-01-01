import './owner.css'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api, Detail, forget } from '../api'
import { toast } from '../ui'
import { adm, Busy, enc, Fail, Field, Modal, useAct } from './common'

type Hit = { id: number; title: string; year: number | null; summary: string; poster: string | null }
type Found = { on: boolean; current: { id: number | null; picked: boolean } | null; results: Hit[] }
type Title = Pick<Detail, 'id' | 'ref' | 'title' | 'kind'>

const shape = (d: Detail) => JSON.stringify([d.title, d.year, d.summary, d.tagline, d.art.poster])

// A choice is taken at once, and the scan that fills in the title, text and poster starts then. The page that shows
// the title reads again when the catalog changes, and this also looks every few seconds, so that it is said when the
// new details are there, and said if they are not there after a minute.
async function follow(ref: string, before: string, late: boolean) {
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 2000))
    const d = await api<Detail>('/api/items/' + ref).catch(() => null)
    if (d && shape(d) !== before) { forget(); toast('Updated: ' + d.title); return }
  }
  if (late) toast('The new details are not there yet. They show when the scan is done.') // a choice of none or of the scan may leave the page as it is
}

// Puts a wrong TMDB match right. The pick is the owner's, and a scan does not change it.
export function ItemMatch({ d, onClose }: { d: Title; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [err, setErr] = useState('')
  const { busy, run, err: perr } = useAct()
  const first = useRef<HTMLButtonElement>(null)
  const toResults = useRef(true) // the results take the focus when they come, and not while the owner types
  const url = '/items/' + enc(d.id) + '/match'
  const look = (text: string) => {
    setErr('')
    toResults.current = true
    adm<Found>(url + (text.trim() ? '?query=' + enc(text.trim()) : '')).then(setFound, e => setErr(e.message))
  }
  useEffect(() => look(''), [])
  useEffect(() => { if (found && toResults.current) { toResults.current = false; first.current?.focus() } }, [found])
  const cur = found?.current
  const set = (body: unknown, ok: string) => run(async () => {
    const before = await api<Detail>('/api/items/' + d.ref).then(shape, () => '')
    await adm(url, 'PUT', body)
    forget(); onClose(); toast(ok)
    if (!('id' in (body as object) && (body as { id: number | null }).id === (cur?.id ?? null))) follow(d.ref, before, typeof (body as { id?: unknown }).id === 'number') // the same entry gives the same details
  })
  return (
    <Modal label={'TMDB match of ' + d.title} onClose={onClose} wide>
      <div class="stack">
        <h2>Which {d.kind} is this on TMDB?</h2>
        <p class="help">
          {!found ? 'Looking…' : !found.on ? 'The TMDB lookup is off. You can still say that none of these fit.'
            : cur?.picked ? (cur.id ? 'You chose TMDB entry ' + cur.id + '.' : 'You said that none of these fit.')
            : cur?.id ? 'The scan matched TMDB entry ' + cur.id + '.' : 'The scan found no match.'}
          {' '}What you choose here is kept. The page shows the new details when the scan, which starts now, has read them.
        </p>
        {found?.on && !found.results.length && <p class="muted">Nothing found. Try other words.</p>}
        <ul class="picks plain-list" aria-label="Results">
          {found?.results.map((h, i) => (
            <li key={h.id}>
              <button class="pick" ref={i === 0 ? first : undefined} disabled={busy} aria-pressed={cur?.id === h.id}
                aria-label={h.title + (h.year ? ' (' + h.year + ')' : '')} onClick={() => set({ id: h.id }, 'Matched')}>
                <span class="frame">{h.poster ? <img src={'/api/admin' + url + '/poster?path=' + enc(h.poster)} alt="" loading="lazy" decoding="async" /> : <span class="none" aria-hidden="true">{h.title}</span>}</span>
                <b>{h.title}</b>
                <small>{h.year ?? ''}</small>
                {!h.poster && h.summary && <small class="sum">{h.summary}</small>}
              </button>
            </li>
          ))}
        </ul>
        {(!found || found.on) && (
          <form class="row-btns" onSubmit={e => { e.preventDefault(); look(q) }}>
            <Field label="Search TMDB"><input value={q} maxLength={200} placeholder={d.title} onInput={e => setQ(e.currentTarget.value)} /></Field>
            <button class="btn">Search</button>
          </form>
        )}
        <Fail err={err || perr} />
        <div class="row-btns">
          <button class="btn" onClick={onClose}>Cancel</button>
          <button class="btn" disabled={busy} onClick={() => set({ id: null }, 'No TMDB details for this title')}><Busy on={busy}>None of these</Busy></button>
          {cur?.picked && <button class="btn" disabled={busy} onClick={() => set({ auto: true }, 'The scan decides again')}>Let the scan decide</button>}
        </div>
      </div>
    </Modal>
  )
}
export default ItemMatch
