import { useEffect, useRef, useState } from 'preact/hooks'
import { forget, useApi, SHIP } from '../api'
import { useRestore } from '../focus'
import { Icon } from '../ui'
import { adm, Busy, Confirm, Empty, enc, Err, Fail, Field, Head, Lib, Modal, useAct } from './common'

type Scan = { loading?: boolean; running: boolean; lid?: string | null; seen?: number; total?: number; phase?: string; errors?: string[] }
type Folders = { path: string; parent: string | null; dirs: string[] }

// A scan reports itself over the event stream, which keeps this live.
function useScan() {
  const [s, setS] = useState<Scan>({ running: false, loading: true })
  useEffect(() => {
    adm<Scan>('/scan').then(setS, () => setS(x => ({ ...x, loading: false })))
    if (SHIP || typeof EventSource === 'undefined') return
    const es = new EventSource('/api/events')
    es.addEventListener('scan', e => { try { setS(JSON.parse((e as MessageEvent).data)); } catch { /* ignore a bad frame */ } })
    return () => es.close()
  }, [])
  useEffect(() => { // a ship sends no events, so ask while a scan runs
    if (!SHIP || !s.running) return
    const t = window.setInterval(() => { adm<Scan>('/scan').then(setS, () => {}) }, 2000)
    return () => clearInterval(t)
  }, [s.running])
  return [s, setS] as const
}

export function FolderPicker({ onPick, onClose }: { onPick: (p: string) => void; onClose: () => void }) {
  const [path, setPath] = useState('/')
  const { data, error, loading } = useApi<Folders>('/api/admin/folders?path=' + enc(path))
  // A folder that cannot be read leaves the last list, so that there is a way out.
  const last = useRef<Folders>()
  if (data) last.current = data
  const f = data ?? last.current
  const list = useRef<HTMLUListElement>(null)
  // Going into a folder removes the button that had focus, and opening it leaves focus on the dialog itself. Keep focus in the dialog, on the first folder.
  useEffect(() => {
    const a = document.activeElement
    const dlg = list.current?.closest<HTMLElement>('[role=dialog]')
    if (f && dlg && (a === dlg || !dlg.contains(a))) dlg.querySelector<HTMLElement>('.folders button, .btn.primary')?.focus()
  }, [f?.path])
  return (
    <Modal label="Choose a folder" onClose={onClose}>
      <h2>Choose a folder</h2>
      <p class="path" aria-live="polite">{f?.path ?? path}</p>
      {SHIP && <p class="help">Only folders given with --media-dir are listed.</p>}
      {error && <p class="err" role="alert">{error.message}</p>}
      {loading && <p class="muted"><span class="spin" /> Reading</p>}
      <ul class="folders" aria-label="Folders" ref={list}>
        {f?.parent != null && <li><button class="btn" onClick={() => setPath(f.parent!)}><Icon n="back" />Up one level</button></li>}
        {f?.dirs.map(d => <li key={d}><button class="btn" onClick={() => setPath((f.path === '/' ? '' : f.path) + '/' + d)}>{d}</button></li>)}
        {f && !f.dirs.length && <li class="muted">No folders inside.</li>}
      </ul>
      <div class="row-btns">
        <button class="btn" onClick={onClose}>Cancel</button>
        <button class="btn primary" data-autofocus disabled={!f || loading} onClick={() => f && onPick(f.path)}>Use this folder</button>
      </div>
    </Modal>
  )
}

function LibForm({ lib, done, onClose }: { lib: Lib | null; done: () => void; onClose: () => void }) {
  const [name, setName] = useState(lib?.name ?? '')
  const [kind, setKind] = useState<'movie' | 'show' | 'music'>(lib?.kind ?? 'movie')
  const [paths, setPaths] = useState<string[]>(lib?.paths ?? [])
  const [pick, setPick] = useState(false)
  const { busy, run, err } = useAct()
  const ok = name.trim() && paths.length
  const save = (e: Event) => {
    e.preventDefault()
    run(async () => {
      if (lib) await adm('/libraries/' + enc(lib.lid), 'PUT', { name: name.trim(), paths })
      else await adm('/libraries', 'POST', { name: name.trim(), kind, paths })
      forget(); done()
    }, lib ? 'Library saved' : 'Library added')
  }
  return (
    <>
    <Modal label={lib ? 'Edit library' : 'Add a library'} onClose={onClose}>
      <form class="stack" onSubmit={save}>
        <h2>{lib ? 'Edit library' : 'Add a library'}</h2>
        <Field label="Name"><input data-autofocus value={name} maxLength={80} required onInput={e => setName(e.currentTarget.value)} /></Field>
        {!lib && !SHIP && (
          <div class="field" role="radiogroup" aria-label="Kind">
            <span class="lab">What it holds</span>
            <div class="seg">
              <button type="button" class="btn" role="radio" aria-checked={kind === 'movie'} aria-pressed={kind === 'movie'} onClick={() => setKind('movie')}>Films</button>
              <button type="button" class="btn" role="radio" aria-checked={kind === 'show'} aria-pressed={kind === 'show'} onClick={() => setKind('show')}>Shows</button>
              <button type="button" class="btn" role="radio" aria-checked={kind === 'music'} aria-pressed={kind === 'music'} onClick={() => setKind('music')}>Music</button>
            </div>
          </div>
        )}
        <div class="field">
          <span class="lab">Folders</span>
          {paths.length === 0 && <p class="help">Add at least one folder that holds the files.</p>}
          <ul class="folders" aria-label="Chosen folders">
            {paths.map(p => <li key={p} class="pathrow"><code>{p}</code><button type="button" class="btn" aria-label={'Remove folder ' + p} onClick={() => setPaths(paths.filter(x => x !== p))}><Icon n="close" /></button></li>)}
          </ul>
          <button type="button" class="btn" onClick={() => setPick(true)}>Add a folder</button>
        </div>
        <Fail err={err} />
        <div class="row-btns">
          <button type="button" class="btn" onClick={onClose}>Cancel</button>
          <button class="btn primary" disabled={busy || !ok}><Busy on={busy}>{lib ? 'Save' : 'Add library'}</Busy></button>
        </div>
      </form>
    </Modal>
    {pick && <FolderPicker onClose={() => setPick(false)} onPick={p => { setPaths(x => (x.includes(p) ? x : [...x, p])); setPick(false) }} />}
    </>
  )
}

type Problem = { iid: string; kind: string; title?: string | null; at?: number }

// The owner's pictures that need a look: a file that is gone, or a choice that TMDB ended.
function ArtProblems() {
  const { data } = useApi<{ missing: Problem[]; ended: Problem[] }>('/api/admin/art/problems')
  if (!data || !(data.missing.length || data.ended.length)) return null
  const name = (p: Problem) => `${p.title ?? 'An item'} (${p.kind})`
  return (
    <div class="panel bad" role="group" aria-label="Picture problems">
      <h3>{data.missing.length + data.ended.length} picture{data.missing.length + data.ended.length > 1 ? 's' : ''} need a look</h3>
      <ul>
        {data.ended.map(p => <li key={'e' + p.iid + p.kind}>{name(p)}: the picture you chose from TMDB is gone from TMDB, so the found picture shows. Choose another under Pictures on the item.</li>)}
        {data.missing.map(p => <li key={'m' + p.iid + p.kind}>{name(p)}: the file of the picture you uploaded is missing, so the found picture shows. Upload it again under Pictures on the item.</li>)}
      </ul>
    </div>
  )
}

export function Libraries() {
  const { data, error, reload } = useApi<Lib[]>('/api/admin/libraries')
  const [scan, setScan] = useScan()
  const [form, setForm] = useState<Lib | null | 'new'>(null)
  const [del, setDel] = useState<Lib | null>(null)
  const { busy, run } = useAct()
  useRestore(!!data)
  const was = useRef(false)
  useEffect(() => { if (was.current && !scan.running) reload(); was.current = scan.running }, [scan.running])
  const start = (lid?: string) => {
    setScan({ running: true, lid: lid ?? null, seen: 0, total: 0, errors: [] }) // answer at once, the stream follows
    run(() => adm('/scan', 'POST', lid ? { lid } : {}).then(s => setScan(s as Scan))).then(ok => { if (!ok) adm<Scan>('/scan').then(setScan, () => {}) })
  }
  const nameOf = (lid?: string | null) => data?.find(l => l.lid === lid)?.name
  const pct = scan.total ? Math.round(((scan.seen ?? 0) / scan.total) * 100) : 0
  return (
    <section aria-labelledby="h-libs">
      <Head title="Libraries" id="h-libs">
        <button class="btn" disabled={scan.running || !data?.length} onClick={() => start()}><Icon n="retry" />Scan all now</button>
        <button class="btn primary" data-autofocus onClick={() => setForm('new')}>Add a library</button>
      </Head>
      <div class="panel" role="status" aria-live="polite" data-scan={scan.running ? 'running' : 'idle'}>
        {scan.running ? (
          <>
            <p><span class="spin" /> {scan.phase === 'tmdb' ? 'Looking up titles on TMDB' : 'Scanning ' + (nameOf(scan.lid) ?? 'every library')}: {scan.seen ?? 0} of {scan.total || '…'} {scan.phase === 'tmdb' ? 'titles' : 'files'}</p>
            <progress aria-label="Scan progress" max={scan.total || undefined} value={scan.total ? scan.seen ?? 0 : undefined}>{pct}%</progress>
          </>
        ) : scan.loading ? <p class="muted"><span class="spin" /> Reading</p>
        : <p class="muted">{scan.total ? `Last scan: ${scan.seen ?? 0} of ${scan.total} files read. ` : ''}No scan is running. {SHIP ? 'Scan again after you add files.' : 'Libraries are also scanned by themselves from time to time.'}</p>}
      </div>
      {!scan.running && !!scan.errors?.length && (
        <div class="panel bad" role="group" aria-label="Scan problems">
          <h3>The last scan had {scan.errors.length} problem{scan.errors.length > 1 ? 's' : ''}</h3>
          <p>Some files could not be read.</p>
          <details><summary>Details</summary><ul>{scan.errors.map((e, i) => <li key={i}><code>{e}</code></li>)}</ul></details>
        </div>
      )}
      <ArtProblems />
      {error && !data && <Err e={error} retry={reload} />}
      {data && !data.length && <Empty>No libraries yet. Add one to start.</Empty>}
      <ul class="cards">
        {data?.map(l => (
          <li key={l.lid} class="oc">
            <div class="oc-main">
              <h3>{l.name} <small class="chip">{l.kind === 'movie' ? 'Films' : l.kind === 'music' ? 'Music' : 'Shows'}</small></h3>
              {!l.paths.length && <p class="muted">Kinora no longer knows its folders, so nothing in it can play. Choose Edit to add them again, or remove the library.</p>}
              <ul class="plain">{l.paths.map(p => <li key={p}><code>{p}</code></li>)}</ul>
            </div>
            <div class="row-btns">
              <button class="btn" data-fk={'scan' + l.lid} disabled={scan.running || !l.paths.length} aria-label={'Scan ' + l.name + ' now'} onClick={() => start(l.lid)}>Scan now</button>
              <button class="btn" data-fk={'edit' + l.lid} aria-label={'Edit ' + l.name} onClick={() => setForm(l)}>Edit</button>
              <button class="btn" data-fk={'del' + l.lid} aria-label={'Remove ' + l.name} onClick={() => setDel(l)}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
      {form && <LibForm lib={form === 'new' ? null : form} onClose={() => setForm(null)} done={() => { setForm(null); reload(); if (SHIP) adm<Scan>('/scan').then(setScan, () => {}) }} />}
      {del && <Confirm title={'Remove ' + del.name + '?'} yes="Remove library" busy={busy} onNo={() => setDel(null)}
        text="Its titles disappear from Kinora for everyone, including friends who have it shared. Details you edited by hand, such as ratings, are lost. Your files are not touched."
        onYes={() => run(async () => { await adm('/libraries/' + enc(del.lid), 'DELETE'); forget(); setDel(null); reload() }, 'Library removed')} />}
    </section>
  )
}
