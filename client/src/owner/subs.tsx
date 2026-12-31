import './owner.css'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from '../api'
import { Busy, enc, Fail, Field, Modal, useAct } from './common'

type Hit = { file: number; lang: string; release: string; hi: boolean; downloads: number | null; have: boolean }
type Have = { lang: string; file: number }
type Got = { on: boolean; key: boolean; lang: string; have: Have[]; results: Hit[]; left: number | null; daily: { until: number } | null; problem?: { error: string; message: string } }
export type Change = { had: number; removed?: number } // how many were kept before, and the place of the one that went

// Find, keep and remove the subtitles of one film or episode. Only the owner reaches this, and the gateway checks it again.
export function SubsPanel({ d, version, onClose, onChange }: { d: { ref: string; title: string }; version?: number | null; onClose: () => void; onChange?: (c: Change) => void }) {
  const [q, setQ] = useState('en')
  const [got, setGot] = useState<Got | null>(null)
  const [err, setErr] = useState('')
  const [file, setFile] = useState<number | null>(null)
  const { busy, run, err: aerr } = useAct()
  const url = '/api/subs/' + enc(d.ref)
  const v = version == null ? '' : '&version=' + version
  const live = useRef(0)
  // A button that is disabled while it works, or that is no longer needed, loses the focus. It goes to the one that took its place.
  const next = useRef('lang')
  useEffect(() => {
    if (!next.current || !got || busy) return
    const to = [...document.querySelectorAll<HTMLElement>('[data-fk]')].find(e => e.dataset.fk === next.current && !(e as HTMLButtonElement).disabled)
    ;(to ?? document.querySelector<HTMLElement>('[data-fk=close]'))?.focus()
    next.current = ''
  }, [got, busy])
  const look = (lang: string) => {
    const n = ++live.current
    setErr(''); setGot(null)
    api<Got>(url + '?lang=' + enc(lang) + v).then(g => { if (n === live.current) setGot(g) }, e => { if (n === live.current) setErr(e.message) })
  }
  useEffect(() => look('en'), [])
  const add = (h: Hit) => { setFile(h.file); return run(async () => {
    const r = await api<{ have: Have[]; left: number | null }>(url, { method: 'POST', body: { lang: h.lang, file: h.file, ...(version == null ? {} : { version }) } })
    setGot(g => g && { ...g, have: r.have, left: r.left, results: g.results.map(x => ({ ...x, have: r.have.some(y => y.lang === x.lang && y.file === x.file) })) })
    next.current = 'k' + h.file
    onChange?.({ had: got!.have.length })
  }, 'Subtitle added') }
  const drop = (h: Have, i: number) => { setFile(h.file); return run(async () => {
    const r = await api<{ have: Have[] }>(url + '?lang=' + enc(h.lang) + '&file=' + h.file + v, { method: 'DELETE' })
    setGot(g => g && { ...g, have: r.have, results: g.results.map(x => ({ ...x, have: r.have.some(y => y.lang === x.lang && y.file === x.file) })) })
    next.current = 's' + h.file
    onChange?.({ had: got!.have.length, removed: i })
  }, 'Subtitle removed') }
  const down = got?.daily && got.daily.until > Date.now()
  const at = got?.daily && new Date(got.daily.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return (
    <Modal label={'Subtitles for ' + d.title} onClose={onClose} wide>
      <div class="stack">
        <h2>Subtitles for {d.title}</h2>
        {got && got.key && got.on && (
          <form class="row-btns" style={{ justifyContent: "flex-start", alignItems: "flex-end" }} onSubmit={e => { e.preventDefault(); if (/^[a-z]{2,3}(-[a-z]{2})?$/i.test(q.trim())) look(q.trim()); else setErr('A language is a code such as en, fr or pt-BR.') }}>
            <Field label="Language"><input data-fk="lang" value={q} maxLength={6} autocapitalize="off" spellcheck={false} onInput={e => setQ(e.currentTarget.value)} /></Field>
            <button class="btn">Search</button>
          </form>
        )}
        {!got && !err && <p class="muted" role="status"><span class="spin" /> Looking…</p>}
        <Fail err={err || aerr || (got?.problem?.message ?? '')} />
        {got && !got.key && <p class="help">No OpenSubtitles key is set in the config file, so nothing can be searched or downloaded. Ask whoever runs this server to add one.</p>}
        {got && got.key && !got.on && <p class="help">Subtitles from the internet are switched off. Switch them on in the owner area, under Settings.</p>}
        {got && got.on && down && <p class="help" role="status">The downloads of the day are used up. They come back at {at}. Searching still works.</p>}
        {got && got.on && !down && got.left != null && <p class="help">Downloads left today: {got.left}.</p>}
        {got && got.on && !got.problem && !got.results.length && <p class="muted">Nothing found for this language. Try another code.</p>}
        {got && got.results.length > 0 && (
          <ul class="stack plain-list" aria-label="Subtitles found">
            {got.results.map(h => (
              <li key={h.file}>
                <button class="btn" disabled={busy || h.have || !!down} data-fk={'s' + h.file} aria-label={(h.have ? 'Kept: ' : 'Download ') + h.release + (h.hi ? ', for the hard of hearing' : '')} onClick={() => add(h)}>
                  <Busy on={busy && file === h.file}><strong>{h.release || 'Unnamed'}</strong></Busy>
                </button>
                <p class="help">{h.lang.toUpperCase()}{h.hi ? ' · for the hard of hearing' : ''}{h.downloads != null ? ' · ' + h.downloads + ' downloads' : ''}{h.have ? ' · kept' : ''}</p>
              </li>
            ))}
          </ul>
        )}
        {got && got.have.length > 0 && (
          <>
            <h3>Kept for this file</h3>
            <ul class="stack plain-list" aria-label="Subtitles kept">
              {got.have.map((h, i) => (
                <li key={h.lang + h.file} class="row-btns" style={{ justifyContent: "space-between" }}>
                  <span>{h.lang.toUpperCase()} · file {h.file}</span>
                  <button class="btn danger" disabled={busy} data-fk={'k' + h.file} aria-label={'Remove ' + h.lang.toUpperCase() + ' subtitle ' + h.file} onClick={() => drop(h, i)}><Busy on={busy && file === h.file}>Remove</Busy></button>
                </li>
              ))}
            </ul>
          </>
        )}
        <div class="row-btns"><button class="btn primary" data-fk="close" onClick={onClose}>Close</button></div>
      </div>
    </Modal>
  )
}
export default SubsPanel
