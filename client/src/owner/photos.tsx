import { useEffect, useState } from 'preact/hooks'
import { forget, useApi } from '../api'
import { useRestore } from '../focus'
import { href } from '../route'
import { Icon } from '../ui'
import { adm, Busy, Confirm, Empty, enc, Err, Fail, Field, Head, Modal, Prof, useAct } from './common'
import { FolderPicker } from './libraries'

type Level = 'all' | 'best'
type Saver = 'best' | 'all' | 'off'
type PLib = { id: string; name: string; paths: string[]; profiles: Record<string, Level>; saver: Saver; count: number; best: number; failed: number }
type Scan = { running: boolean; lib?: string | null; phase?: string; seen?: number; total?: number; errors?: string[] }
type Info = { vips: boolean; ai: 'on' | 'off' | 'failed'; libs: PLib[]; scan: Scan }

// The scan of photos reports itself over the event stream, and the page follows it.
function useScan(first?: Scan) {
  const [s, setS] = useState<Scan | undefined>(first)
  useEffect(() => { if (first) setS(x => x ?? first) }, [first])
  useEffect(() => {
    if (typeof EventSource === 'undefined') return
    const es = new EventSource('/api/events')
    es.addEventListener('photos', e => { try { setS(JSON.parse((e as MessageEvent).data)) } catch { /* a bad frame */ } })
    return () => es.close()
  }, [])
  return [s, setS] as const
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div class="field" role="radiogroup" aria-label={label}>
      <span class="lab">{label}</span>
      <div class="seg pseg">{options.map(([v, l]) => <button key={v} type="button" class="btn" role="radio" aria-checked={value === v} aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}</div>
    </div>
  )
}

function PhotoForm({ lib, done, onClose }: { lib: PLib | null; done: () => void; onClose: () => void }) {
  const [name, setName] = useState(lib?.name ?? '')
  const [paths, setPaths] = useState<string[]>(lib?.paths ?? [])
  const [who, setWho] = useState<Record<string, Level>>(lib?.profiles ?? {})
  const [saver, setSaver] = useState<Saver>(lib?.saver ?? 'best')
  const [pick, setPick] = useState(false)
  const people = useApi<Prof[]>('/api/admin/profiles').data?.filter(p => !p.owner) ?? []
  const { busy, run, err } = useAct()
  const save = (e: Event) => {
    e.preventDefault()
    run(async () => {
      const body = { name: name.trim(), paths, profiles: who, saver }
      if (lib) await adm('/photos/' + enc(lib.id), 'PUT', body)
      else await adm('/photos', 'POST', body)
      forget(); done()
    }, lib ? 'Library saved' : 'Library added')
  }
  return (
    <>
      <Modal label={lib ? 'Edit photo library' : 'Add a photo library'} onClose={onClose}>
        <form class="stack" onSubmit={save}>
          <h2>{lib ? 'Edit photo library' : 'Add a photo library'}</h2>
          <Field label="Name"><input data-autofocus value={name} maxLength={80} required onInput={e => setName(e.currentTarget.value)} /></Field>
          <div class="field">
            <span class="lab">Folders</span>
            {paths.length === 0 && <p class="help">Add at least one folder that holds the photos.</p>}
            <ul class="folders" aria-label="Chosen folders">
              {paths.map(p => <li key={p} class="pathrow"><code>{p}</code><button type="button" class="btn" aria-label={'Remove folder ' + p} onClick={() => setPaths(paths.filter(x => x !== p))}><Icon n="close" /></button></li>)}
            </ul>
            <button type="button" class="btn" onClick={() => setPick(true)}>Add a folder</button>
          </div>
          {people.map(p => <Choice key={p.id} label={'Who sees it: ' + p.name} value={who[p.id] ?? ('' as Level)}
            options={[['' as Level, 'Nothing'], ['best', 'Good photos'], ['all', 'All photos']]}
            onChange={v => setWho(w => { const n = { ...w }; if (v) n[p.id] = v; else delete n[p.id]; return n })} />)}
          <Choice label="Screensaver" value={saver} options={[['best', 'Good photos'], ['all', 'All photos'], ['off', 'None']]} onChange={setSaver} />
          <p class="help">Which photos are good is a guess. Screenshots, receipts and small or odd pictures are left out. You can change any picture in the viewer.</p>
          <Fail err={err} />
          <div class="row-btns">
            <button type="button" class="btn" onClick={onClose}>Cancel</button>
            <button class="btn primary" disabled={busy || !name.trim() || !paths.length}><Busy on={busy}>{lib ? 'Save' : 'Add library'}</Busy></button>
          </div>
        </form>
      </Modal>
      {pick && <FolderPicker onClose={() => setPick(false)} onPick={p => { setPaths(x => (x.includes(p) ? x : [...x, p])); setPick(false) }} />}
    </>
  )
}

export function Photos() {
  const { data, error, reload } = useApi<Info>('/api/admin/photos')
  const people = useApi<Prof[]>('/api/admin/profiles').data
  const [scan, setScan] = useScan(data?.scan)
  const [form, setForm] = useState<PLib | null | 'new'>(null)
  const [del, setDel] = useState<PLib | null>(null)
  const { busy, run } = useAct()
  useRestore(!!data)
  const [was, setWas] = useState(false)
  useEffect(() => { if (was && scan && !scan.running) reload(); setWas(!!scan?.running) }, [scan?.running])
  const start = (id?: string) => {
    setScan({ running: true, lib: id ?? null, seen: 0, total: 0, errors: [] })
    run(() => adm<Scan>('/photos/scan', 'POST', id ? { id } : {}).then(setScan)).then(ok => { if (!ok) adm<Info>('/photos').then(d => setScan(d.scan), () => {}) })
  }
  const nameOf = (id?: string | null) => data?.libs.find(l => l.id === id)?.name
  const who = (l: PLib) => Object.entries(l.profiles).map(([p, v]) => `${people?.find(x => x.id === p)?.name ?? p} (${v === 'best' ? 'good photos' : 'all'})`).join(', ') || 'Only you'
  return (
    <section aria-labelledby="h-photos">
      <Head title="Photos" id="h-photos">
        <button class="btn" disabled={!!scan?.running || !data?.libs.length} onClick={() => start()}><Icon n="retry" />Scan all now</button>
        <button class="btn primary" data-autofocus onClick={() => setForm('new')}>Add a photo library</button>
      </Head>
      {data && !data.vips && <div class="panel bad" role="group" aria-label="Missing tool"><h3>libvips is missing</h3><p>Pictures cannot be made without it. Install it on the machine that runs the gateway, then scan again.</p><p><code>sudo apt install libvips-tools</code></p></div>}
      {data && data.ai !== 'on' && <div class="panel" role="group" aria-label="Picture search"><h3>{data.ai === 'failed' ? 'The picture search failed' : 'The picture search is off'}</h3>
        <p>Without it, photos are found by name, folder and date, and the good ones are chosen by their file names and camera details alone. To turn it on, run this on the machine that runs the gateway.</p><p><code>scripts/photo-ai.sh</code></p></div>}
      <div class="panel" role="status" aria-live="polite" data-scan={scan?.running ? 'running' : 'idle'}>
        {scan?.running ? <>
          <p><span class="spin" /> {scan.phase === 'ai' ? 'Reading the pictures' : 'Scanning'} {nameOf(scan.lib) ?? 'every photo library'}: {scan.seen ?? 0} of {scan.total || '…'}</p>
          <progress aria-label="Scan progress" max={scan.total || undefined} value={scan.total ? scan.seen ?? 0 : undefined} />
        </> : <p class="muted">No scan is running.</p>}
      </div>
      {!scan?.running && !!scan?.errors?.length && <div class="panel bad" role="group" aria-label="Scan problems"><h3>The last scan had {scan.errors.length} problem{scan.errors.length > 1 ? 's' : ''}</h3>
        <details><summary>Details</summary><ul>{scan.errors.map((e, i) => <li key={i}><code>{e}</code></li>)}</ul></details></div>}
      {error && !data && <Err e={error} retry={reload} />}
      {data && !data.libs.length && <Empty>No photo libraries yet. Add one to start.</Empty>}
      <ul class="cards">
        {data?.libs.map(l => (
          <li key={l.id} class="oc">
            <div class="oc-main">
              <h3>{l.name} <small class="chip">{l.count} photos, {l.best} good</small></h3>
              <ul class="plain">{l.paths.map(p => <li key={p}><code>{p}</code></li>)}</ul>
              <p class="muted">Seen by: {who(l)}. Screensaver: {{ best: 'good photos', all: 'all photos', off: 'none' }[l.saver]}.</p>
              {!!l.failed && <p class="err">{l.failed} {l.failed === 1 ? "picture" : "pictures"} could not be read.</p>}
              <p><a href={href('photos', l.id) + '?best=1'}>Look at the good ones</a> · <a href={href('photos', l.id) + '?best=0'}>Look at the ones left out</a></p>
            </div>
            <div class="row-btns">
              <button class="btn" data-fk={'scan' + l.id} disabled={!!scan?.running} aria-label={'Scan ' + l.name + ' now'} onClick={() => start(l.id)}>Scan now</button>
              <button class="btn" data-fk={'edit' + l.id} aria-label={'Edit ' + l.name} onClick={() => setForm(l)}>Edit</button>
              <button class="btn" data-fk={'del' + l.id} aria-label={'Remove ' + l.name} onClick={() => setDel(l)}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
      {form && <PhotoForm lib={form === 'new' ? null : form} onClose={() => setForm(null)} done={() => { setForm(null); reload() }} />}
      {del && <Confirm title={'Remove ' + del.name + '?'} yes="Remove library" busy={busy} onNo={() => setDel(null)}
        text="The photos disappear from Kinora and their copies are deleted. Your original files are not touched."
        onYes={() => run(async () => { await adm('/photos/' + enc(del.id), 'DELETE'); forget(); setDel(null); reload() }, 'Library removed')} />}
    </section>
  )
}
