import './owner.css'
import { useEffect, useState } from 'preact/hooks'
import { Detail, forget } from '../api'
import { toast } from '../ui'
import { adm, Busy, enc, Fail, Field, Modal, useAct } from './common'

type Hit = { id: number; title: string; year: number | null; summary: string }
type Found = { on: boolean; current: { id: number | null; picked: boolean } | null; results: Hit[] }

// Puts a wrong TMDB match right. The pick is the owner's, and a scan does not change it.
export function ItemMatch({ d, onClose }: { d: Detail; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [err, setErr] = useState('')
  const { busy, run, err: perr } = useAct()
  const url = '/items/' + enc(d.id) + '/match'
  const look = (text: string) => {
    setErr('')
    adm<Found>(url + (text.trim() ? '?query=' + enc(text.trim()) : '')).then(setFound, e => setErr(e.message))
  }
  useEffect(() => look(''), [])
  const set = (body: unknown, ok: string) => run(async () => { await adm(url, 'PUT', body); forget(); onClose(); toast(ok) })
  const cur = found?.current
  return (
    <Modal label={'TMDB match of ' + d.title} onClose={onClose} wide>
      <div class="stack">
        <h2>Which {d.kind} is this on TMDB?</h2>
        <p class="help">
          {!found ? 'Looking…' : !found.on ? 'The TMDB lookup is off. You can still say that none of these fit.'
            : cur?.picked ? (cur.id ? 'You chose TMDB entry ' + cur.id + '.' : 'You said that none of these fit.')
            : cur?.id ? 'The scan matched TMDB entry ' + cur.id + '.' : 'The scan found no match.'}
          {' '}What you choose here is kept. A title shows its new details after the next scan, which starts now.
        </p>
        {(!found || found.on) && (
          <form class="row-btns" onSubmit={e => { e.preventDefault(); look(q) }}>
            <Field label="Search TMDB"><input data-autofocus value={q} maxLength={200} placeholder={d.title} onInput={e => setQ(e.currentTarget.value)} /></Field>
            <button class="btn">Search</button>
          </form>
        )}
        <Fail err={err || perr} />
        {found?.on && !found.results.length && <p class="muted">Nothing found. Try other words.</p>}
        <ul class="stack plain-list">
          {found?.results.map(h => (
            <li key={h.id}>
              <button class="btn" disabled={busy} aria-pressed={cur?.id === h.id} onClick={() => set({ id: h.id }, 'Matched')}>
                <strong>{h.title}</strong>{h.year ? ' (' + h.year + ')' : ''}
              </button>
              {h.summary && <p class="help">{h.summary}</p>}
            </li>
          ))}
        </ul>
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
