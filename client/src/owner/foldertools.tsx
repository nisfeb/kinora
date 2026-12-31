import '../folders.css'
import './owner.css'
import { useEffect, useState } from 'preact/hooks'
import { api, ApiError, Card, forget } from '../api'
import { Folder, OnFiled, tree, useFolders } from '../folders'
import { Icon, Menu, toast } from '../ui'
import { Act, Answer, lines, loadNames, loadView } from './would'
import { lifted, View } from './lifted'
import { adm, Busy, Confirm, Empty, Fail, Field, Modal, Switch, useAct } from './common'

const MAX_DEPTH = 8
const dent = (n: number) => '\u00a0\u00a0'.repeat(n)

// Says what a change would open and to whom, before it is made. Nothing is sent until the owner agrees.
// `lines` is null when the ship could not say who the change reaches.
function Opens({ lines, yes, onYes, onNo }: { lines: string[] | null; yes: string; onYes: () => void; onNo: () => void }) {
  const title = lines ? 'This opens titles to more people' : 'Cannot tell who this changes'
  return (
    <Modal label={title} role="alertdialog" onClose={onNo} wide>
      <h2>{title}</h2>
      {lines
        ? <><ul class="gains">{lines.map(l => <li key={l}>{l}</li>)}</ul><p class="help">A title can still be hidden by an age limit, a blocked label, downloads or an end date. Only your own titles are checked. A friend's titles are not.</p></>
        : <p>The ship has not said who would see more or fewer titles after this change. Saving may let someone see a title that you meant to keep from them.</p>}
      <div class="row-btns">
        <button class="btn" data-autofocus onClick={onNo}>Cancel</button>
        <button class="btn primary" onClick={onYes}>{yes}</button>
      </div>
    </Modal>
  )
}

const LATE = 120000
// Who sees more after these changes: the ship's own answer for the titles, and the limits that lift.
// Null when the ship cannot say, whatever the reason, and never an empty list for that.
export async function whoOpens(acts: Act[]): Promise<string[] | null> {
  const slow = new Promise<null>(r => setTimeout(() => r(null), LATE))
  const ask = (a: Act[]) => adm<Answer>('/would', 'POST', { actions: a }).catch(async (e) => {
    // A title that has gone is named by the ship and left out, and the owner is asked about the rest. Any other failure cannot be told.
    const bad = new Set(e instanceof ApiError && e.code === 'missing' ? e.refs : [])
    if (!bad.size) throw e
    const rest = acts.map(x => 'folder-items' in x ? { 'folder-items': { ...x['folder-items'], add: x['folder-items'].add.filter(r => !bad.has(r)) } } : x)
      .filter(x => !('folder-items' in x) || x['folder-items'].add.length || x['folder-items'].del.length)
    return rest.length ? adm<Answer>('/would', 'POST', { actions: rest }) : null
  })
  try {
    const got = await Promise.race([Promise.all([ask(acts), loadNames(), loadView()]), slow])
    if (!got) return null
    const [answer, names, view] = got
    return [...(answer ? lines(answer, names, 'gain') : []), ...lifted(view, acts)]
  } catch { return null }
}

// Shown while the question is on its way. A long list is asked in parts, so it can take a while, and the button that asked stays off.
function Checking({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])
  const s = Math.floor((now - since) / 1000)
  return s < 1 ? null : <p class="help" role="status">Checking who this reaches{s > 2 ? `. This can take a while for many titles (${s} s)` : ''}</p>
}

// Asks what the change would open. `go` runs at once if it opens nothing, or after the owner says yes.
export function useOpens() {
  const [p, set] = useState<{ lines: string[] | null; go: () => void; no: () => void; yes: string } | null>(null)
  const [since, setSince] = useState<number | null>(null)
  const [err, setErr] = useState('') // a failure after yes, which the caller's own form does not hear of
  return {
    async guard(acts: Act[], go: () => Promise<unknown>, yes: string) {
      setErr('')
      // The button that asked goes disabled while the question is on its way, which drops focus. The question hands it back when it closes.
      const from = document.activeElement as HTMLElement | null
      const back = () => { set(null); setTimeout(() => { if (from?.isConnected) { from.focus({ preventScroll: true }); from.scrollIntoView({ block: 'nearest' }) } }) }
      const fail = (e: Error) => { const m = e?.message || 'Could not do that. Try again.'; toast(m); setErr(m) }
      // After the owner says yes the question is asked again. If it now opens more than was shown, or cannot be answered, the owner is asked again, so a change made elsewhere in between does not go through unseen.
      // An owner who already said yes to "cannot tell" is not asked twice for that.
      const ask = (shown: string[] | null) => set({
        lines: shown, yes, no: back,
        go: () => { set(null); setErr(''); setSince(Date.now()); (shown === null ? Promise.resolve(shown) : whoOpens(acts)).finally(() => setSince(null)).then(now => (shown === null || (now && now.every(l => shown.includes(l)))) ? (back(), go()) : ask(now)).then(undefined, fail) },
      })
      setSince(Date.now())
      const first = await whoOpens(acts).finally(() => setSince(null))
      if (first === null || first.length) ask(first); else await go()
    },
    node: <><Fail err={err} />{since !== null && <Checking since={since} />}{p && <Opens lines={p.lines} yes={p.yes} onYes={p.go} onNo={p.no} />}</>,
  }
}

// A switch for each folder, indented by depth. A grant covers the folders inside, so a child of a granted one needs none.
export function FolderPick({ value, onChange, label = 'Folders' }: { value: string[]; onChange: (v: string[]) => void; label?: string }) {
  const { data, error } = useFolders()
  const rows = tree(data ?? [])
  return (
    <fieldset class="field fpick">
      <legend class="lab">{label}</legend>
      <p class="help">A folder also gives the folders inside it, now and later. It only opens the titles. Age, labels and an end date still apply.</p>
      {error && !data && <p class="err" role="alert">{error.message}</p>}
      {data && !rows.length && <p class="help">There are no folders yet. Make some under Folders.</p>}
      {rows.map(({ f, depth }) => <div key={f.fid} style={{ paddingInlineStart: depth * 1.2 + 'rem' }}>
        <Switch label={f.name} on={value.includes(f.fid)} onChange={on => onChange(on ? [...value, f.fid] : value.filter(x => x !== f.fid))} />
      </div>)}
      {value.filter(v => data && !data.some(f => f.fid === v)).length > 0 && <p class="help">Some chosen folders no longer exist and are dropped when you save.</p>}
    </fieldset>
  )
}

// How many levels are at and below a folder, itself counted.
function height(list: Folder[], fid: string, seen = new Set<string>()): number {
  if (seen.has(fid)) return 0
  seen.add(fid)
  return 1 + Math.max(0, ...list.filter(f => f.parent === fid).map(f => height(list, f.fid, seen)))
}
const within = (list: Folder[], fid: string, of: string) => { for (let f: string | null = fid, n = 0; f && n < 12; n++, f = list.find(x => x.fid === f)?.parent ?? null) if (f === of) return true; return false }

// Makes a folder, or renames it and moves it. A move can open a folder to people who are given the new place.
export function FolderForm({ list, folder, parent, onClose, done }: { list: Folder[]; folder?: Folder; parent?: string | null; onClose: () => void; done: (fid: string) => void }) {
  const [name, setName] = useState(folder?.name ?? '')
  const [into, setInto] = useState<string | null>(folder ? folder.parent : parent ?? null)
  const { busy, run, err } = useAct()
  const opens = useOpens()
  const h = folder ? height(list, folder.fid) : 1
  // 8 levels at most, below and above, and never inside itself
  const options = [{ value: '' as string, label: 'Top level' }, ...tree(list).filter(({ f, depth: d }) => (!folder || !within(list, f.fid, folder.fid)) && d + h <= MAX_DEPTH - 1).map(({ f, depth: d }) => ({ value: f.fid, label: dent(d) + f.name }))]
  const where = options.find(o => o.value === (into ?? ''))?.label.replace(/^\u00a0+/, '') ?? 'Top level'
  const save = (e: Event) => {
    e.preventDefault()
    const body = { name: name.trim(), parent: into }
    // only what this form changed is sent, so a stale form does not undo what someone did in the meantime
    const diff = folder ? { ...(body.name !== folder.name && { name: body.name }), ...(into !== folder.parent && { parent: into }) } : body
    run(async () => {
      if (!folder) { const r = await api<{ fid: string }>('/api/folders', { method: 'POST', body }); forget(); toast('Folder made'); return done(r.fid) }
      if (!Object.keys(diff).length) return done(folder.fid)
      const go = async () => { await api('/api/folders/' + folder.fid, { method: 'PUT', body: diff }); forget(); toast('Folder saved'); done(folder.fid) }
      if (into === folder.parent) return go()
      await opens.guard([{ folder: { fid: folder.fid, parent: into } }], go, 'Move it anyway')
    })
  }
  return (
    <Modal label={folder ? 'Rename or move ' + folder.name : 'New folder'} onClose={onClose}>
      <form class="stack" onSubmit={save}>
        <h2>{folder ? 'Rename or move' : 'New folder'}</h2>
        <Field label="Name"><input data-autofocus value={name} maxLength={100} required autocomplete="off" onInput={e => setName(e.currentTarget.value)} /></Field>
        <div class="field">
          <span class="lab">Inside</span>
          <Menu label="Inside" text={where} value={into ?? ''} options={options} onPick={v => setInto(v || null)} />
          <span class="help">Anyone who is given the folder it is in sees this folder too. Folders go 8 levels deep.</span>
        </div>
        <Fail err={err} />
        <div class="row-btns">
          <button type="button" class="btn" onClick={onClose}>Cancel</button>
          <button class="btn primary" disabled={busy || !name.trim()}><Busy on={busy}>{folder ? 'Save' : 'Make folder'}</Busy></button>
        </div>
      </form>
      {opens.node}
    </Modal>
  )
}

// Says plainly what goes and what stays.
export function DeleteFolder({ list, folder, onClose, done }: { list: Folder[]; folder: Folder; onClose: () => void; done: () => void }) {
  const { busy, run } = useAct()
  const [world, setWorld] = useState<View | null>(null)
  useEffect(() => { loadView().then(setWorld, () => {}) }, [])
  const kids = list.filter(f => f.parent === folder.fid).length
  const up = list.find(f => f.fid === folder.parent)
  const who = world ? [...Object.keys(world.people).filter(k => world.people[k].limits.folders?.includes(folder.fid)).map(k => world.people[k].name), ...Object.values(world.groups).filter(g => g.folders.includes(folder.fid)).map(g => 'the group ' + g.name)] : []
  const text = [
    `The ${folder.count} title${folder.count === 1 ? '' : 's'} in it stay in their libraries. Only the folder goes.`,
    kids ? `Its ${kids} folder${kids === 1 ? '' : 's'} move${kids === 1 ? 's' : ''} up to ${up ? up.name : 'the top level'}.` : 'It has no folders inside.',
    who.length ? `${who.length > 1 ? who.slice(0, -1).join(', ') + ' and ' + who[who.length - 1] : who[0]} ${who.length === 1 ? 'is' : 'are'} given this folder and lose that grant.` : world ? 'Nobody is given this folder directly.' : 'People who are given it lose that grant.',
    'Nobody gains access to anything.',
  ].join(' ')
  return (
    <Confirm title={`Delete the folder ${folder.name}?`} text={text} yes="Delete folder" busy={busy} onNo={onClose}
      onYes={() => run(async () => { await api('/api/folders/' + folder.fid, { method: 'DELETE' }); forget(); done() }, 'Folder deleted')} />
  )
}

// Files or takes out titles. A partial answer means some went in, so lists are stale, and the message names the titles.
// Titles that have gone since they were chosen must not stop the others, so those are sent again without them. Gives the refs that were left out, and a failure has them too.
async function file(fid: string, body: { add?: string[]; del?: string[] }) {
  const gone: string[] = []
  for (;;) {
    try { await api(`/api/folders/${fid}/items`, { method: 'POST', body }); return gone }
    catch (e) {
      if (!(e instanceof ApiError)) throw e
      if (e.code === 'partial') forget()
      const bad = new Set(e.refs), had = body.add ?? [], add = had.filter(r => !bad.has(r))
      gone.push(...had.filter(r => bad.has(r)))
      if (!add.length || add.length === had.length) { e.refs = gone; throw e }
      body = { ...body, add }
    }
  }
}
const left = (n: number) => n ? ` ${n} ${n === 1 ? 'title is' : 'titles are'} gone and left out.` : ''

const KINDS = ['movie', 'show', 'artist', 'album']

// Several titles at once into one folder, found by search.
export function AddTitles({ folder, onClose }: { folder: Folder; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Card[]>([])
  const [chosen, setChosen] = useState<Card[]>([])
  const { busy, run, err } = useAct()
  const opens = useOpens()
  useEffect(() => {
    if (!q.trim()) return setHits([])
    const ac = new AbortController()
    const t = setTimeout(() => api<{ items: Card[] }>('/api/search?q=' + encodeURIComponent(q), { signal: ac.signal }).then(r => setHits(r.items.filter(c => KINDS.includes(c.kind)).slice(0, 20)), () => {}), 200)
    return () => { clearTimeout(t); ac.abort() }
  }, [q])
  const on = (c: Card) => chosen.some(x => x.ref === c.ref)
  const flip = (c: Card) => setChosen(on(c) ? chosen.filter(x => x.ref !== c.ref) : [...chosen, c])
  const refs = chosen.map(c => c.ref)
  const add = () => run(async () => {
    const go = async () => { const gone = (await file(folder.fid, { add: refs })).length, n = refs.length - gone; forget(); toast(`Added ${n} title${n === 1 ? '' : 's'} to ${folder.name}.` + left(gone)); onClose() }
    await opens.guard([{ 'folder-items': { fid: folder.fid, add: refs, del: [] } }], go, 'Add them anyway')
  })
  return (
    <Modal label={'Add titles to ' + folder.name} onClose={onClose} wide>
      <div class="stack">
        <h2>Add titles to {folder.name}</h2>
        <input type="search" data-autofocus aria-label="Find titles to add" placeholder="Find titles to add" value={q} autocomplete="off" onInput={e => setQ(e.currentTarget.value)} />
        {hits.length > 0 && (
          <ul class="picks pickcol" aria-label="Matching titles">
            {hits.map(c => <li key={c.ref}><button type="button" class="btn" aria-pressed={on(c)} onClick={() => flip(c)}><Icon n={on(c) ? 'check' : 'plus'} />{c.title}{c.year ? ` (${c.year})` : ''}</button></li>)}
          </ul>
        )}
        {chosen.length > 0 && <p class="help" role="status">{chosen.length} chosen: {chosen.map(c => c.title).join(', ')}</p>}
        <Fail err={err} />
        <div class="row-btns">
          <button type="button" class="btn" onClick={onClose}>Cancel</button>
          <button class="btn primary" disabled={busy || !chosen.length} onClick={add}><Busy on={busy}>{chosen.length ? `Add ${chosen.length} title${chosen.length === 1 ? '' : 's'}` : 'Add'}</Busy></button>
        </div>
      </div>
      {opens.node}
    </Modal>
  )
}

// One title, or a selection, into any folder. For one title each folder is a switch, so it can come out again too.
export function AddToFolderDialog({ refs, onResult, onClose }: { refs: string[]; onResult?: OnFiled; onClose: () => void }) {
  const one = refs.length === 1
  const { data, error, reload } = useFolders(one ? refs[0] : undefined)
  const { busy, run, err } = useAct()
  const opens = useOpens()
  const [name, setName] = useState('')
  const [made, setMade] = useState<{ name: string; fid: string } | null>(null) // a folder made before a failed filing is used again, not made twice
  const send = (f: { fid: string; name: string }, body: { add?: string[]; del?: string[] }) => file(f.fid, body).then(gone => { onResult?.(f, '', gone); return left(gone.length) }, e => { onResult?.(f, e.message, e.refs); throw e })
  const put = (f: Folder, add: boolean) => { const el = document.activeElement as HTMLElement | null; return run(async () => {
    const go = async () => { const out = await send(f, add ? { add: refs } : { del: refs }); forget(); reload(); toast(add ? `Added to ${f.name}.${out}` : `Taken out of ${f.name}.`) }
    if (!add) return go()
    await opens.guard([{ 'folder-items': { fid: f.fid, add: refs, del: [] } }], go, 'Add it anyway')
  }).then(() => { reload(); setTimeout(() => { if (el?.isConnected && el !== document.activeElement) el.focus({ preventScroll: true }) }, 50) }) } // the switch is off while it works, which drops the focus
  const make = (e: Event) => {
    e.preventDefault()
    run(async () => {
      const n = name.trim()
      let fid = made?.name === n ? made.fid : ''
      if (!fid) { fid = (await api<{ fid: string }>('/api/folders', { method: 'POST', body: { name: n, parent: null } })).fid; setMade({ name: n, fid }); forget(); reload() }
      const out = await send({ fid, name: n }, { add: refs })
      forget(); reload(); setName(''); setMade(null); toast(`Made ${n} and added to it.${out}`)
    })
  }
  const rows = tree(data ?? [])
  return (
    <Modal label={one ? 'Add to folder' : `Add ${refs.length} titles to a folder`} onClose={onClose}>
      <div class="stack">
        <h2>{one ? 'Folders' : `Add ${refs.length} titles to a folder`}</h2>
        {error && !data && <p class="err" role="alert">{error.message}</p>}
        {data && !rows.length && <Empty>There are no folders yet. Make one below.</Empty>}
        <div class="fpick" role="group" aria-label="Folders">
          {rows.map(({ f, depth }) => <div key={f.fid} style={{ paddingInlineStart: depth * 1.2 + 'rem' }}>
            {one ? <Switch label={f.name} on={!!f.has} disabled={busy} onChange={on => put(f, on)} />
              : <button type="button" class="btn" disabled={busy} onClick={() => put(f, true)}><Icon n="plus" />{f.name}</button>}
          </div>)}
        </div>
        <form class="stack" onSubmit={make}>
          <Field label="Or make a new folder"><input value={name} maxLength={100} autocomplete="off" placeholder="Folder name" onInput={e => setName(e.currentTarget.value)} /></Field>
          <button class="btn" disabled={busy || !name.trim()}><Icon n="plus" />Make it and add</button>
        </form>
        <Fail err={err} />
        <div class="row-btns"><button class="btn primary" onClick={onClose}>Done</button></div>
      </div>
      {opens.node}
    </Modal>
  )
}
