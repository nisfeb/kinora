import './folders.css'
import { useEffect, useState } from 'preact/hooks'
import { api, Card, forget, img, Items, SHIP, useApi } from './api'
import { useRestore } from './focus'
import { ListView, useBarHeight, useView, ViewMenu } from './libview'
import { go, href } from './route'
import { CardView, Icon, Menu, toast } from './ui'

// What a profile may know of a folder. The gateway sends only folders it may see, with counts and posters of the titles it may see.
export type Folder = { fid: string; name: string; parent: string | null; count: number; art: string[]; has?: boolean }
export const useFolders = (ref?: string) => useApi<Folder[]>('/api/folders' + (ref ? '?ref=' + encodeURIComponent(ref) : ''))

// Folders in tree order with their depth. One whose parent is not in the list is a top one, so a hidden parent is never hinted at.
export function tree(list: Folder[]) {
  const ids = new Set(list.map(f => f.fid))
  const kids = new Map<string | null, Folder[]>()
  for (const f of list) { const p = f.parent && ids.has(f.parent) && f.parent !== f.fid ? f.parent : null; kids.set(p, [...kids.get(p) ?? [], f]) }
  const out: { f: Folder; depth: number }[] = [], seen = new Set<string>()
  const walk = (p: string | null, depth: number) => { for (const f of kids.get(p) ?? []) if (!seen.has(f.fid)) { seen.add(f.fid); out.push({ f, depth }); walk(f.fid, depth + 1) } }
  walk(null, 0)
  return out
}

// The folder tools are for the owner and are their own chunk, like the owner area.
type Tools = typeof import('./owner/foldertools')
function useTools() {
  const [t, set] = useState<Tools | null>(null)
  const load = () => import('./owner/foldertools').then(m => { set(m); return m }, () => { toast('Could not load the folder tools. Try again.'); return null })
  return [t, load] as const
}

// A button for the title page or a selection, for the owner only. The folder gets the titles after a warning, if it opens them to anyone.
// `onResult` hears how each filing ended, with '' for a good end, and which titles were left out because they have gone.
export type OnFiled = (f: { fid: string; name: string }, err: string, gone?: string[]) => void
export function AddToFolder({ refs, owner, onResult, onClosed }: { refs: string[]; owner: boolean; onResult?: OnFiled; onClosed?: () => void }) {
  const [t, load] = useTools()
  const [open, setOpen] = useState<string[] | null>(null) // the dialog keeps the titles it was opened with, also when the selection shrinks behind it
  if (!owner || SHIP || !(refs.length || open)) return null
  return (
    <>
      <button class="btn" data-fk="addfolder" onClick={() => load().then(m => m && setOpen(refs))}><Icon n="folder" />Add to folder</button>
      {t && open && <t.AddToFolderDialog refs={open} onResult={onResult} onClose={() => { setOpen(null); onClosed?.() }} />}
    </>
  )
}

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

function FolderCard({ f }: { f: Folder }) {
  return (
    <a class="card fcard" href={href('folders', f.fid)} data-fk={'f' + f.fid}>
      <div class={'frame fmosaic n' + Math.min(f.art.length, 4)}>
        {f.art.length ? f.art.slice(0, 4).map(u => <img key={u} src={img(u, 200)} alt="" loading="lazy" decoding="async" draggable={false} />) : <Icon n="folder" />}
      </div>
      <div class="cap"><b>{f.name}</b><small>{plural(f.count, 'title')}</small></div>
    </a>
  )
}

const SORTS = [
  { value: 'title', label: 'Title' }, { value: 'added', label: 'Recently added' }, { value: 'year', label: 'Year' },
  { value: 'rating', label: 'Rating' }, { value: 'duration', label: 'Length' },
]
const PAGE = 200

function Titles({ f, q, owner, onAdd }: { f: Folder; q: URLSearchParams; owner: boolean; onAdd: () => void }) {
  const manage = owner && q.get('manage') === '1'
  const sort = SORTS.some(s => s.value === q.get('sort')) ? q.get('sort')! : 'title'
  const dir = q.get('dir') || (sort === 'title' ? 'asc' : 'desc')
  const genre = q.get('genre') || '', year = q.get('year') || '', unwatched = q.get('unwatched') === '1'
  // Managing shows what is filed in this folder itself, so that a title can be taken out of the right one.
  const base = `/api/items?folder=${f.fid}${manage ? '' : '&deep=1'}&sort=${sort}&dir=${dir}` + (genre ? '&genre=' + encodeURIComponent(genre) : '') + (year ? '&year=' + encodeURIComponent(year) : '') + (unwatched ? '&unwatched=1' : '')
  const first = useApi<Items>(base + `&offset=0&limit=${PAGE}`)
  const [more, setMore] = useState<{ base: string; items: Card[] }>({ base, items: [] })
  const [busy, setBusy] = useState(false)
  const [view, setView] = useView()
  const rest = more.base === base ? more.items : []
  const seen = new Set<string>()
  const items = first.data ? [...first.data.items, ...rest].filter(c => !seen.has(c.ref) && seen.add(c.ref)) : []
  const nav = (p: Record<string, string>) => {
    const n = new URLSearchParams(q)
    for (const k in p) p[k] ? n.set(k, p[k]) : n.delete(k)
    go(href('folders', f.fid) + (String(n) ? '?' + n : ''), true)
  }
  const take = async (c: Card) => {
    setBusy(true)
    try { await api(`/api/folders/${f.fid}/items`, { method: 'POST', body: { del: [c.ref] } }); toast(`Took ${c.title} out of ${f.name}.`); forget() }
    catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  const total = first.data?.total ?? 0
  const genres = first.data?.genres ?? [], years = first.data?.years ?? []
  return (
    <>
      <div class="bar-tools">
        <Menu label="Sort by" text={'Sort: ' + SORTS.find(s => s.value === sort)!.label} value={sort} options={SORTS} onPick={v => nav({ sort: v, dir: '' })} />
        <button class="btn" aria-label={dir === 'asc' ? 'Ascending' : 'Descending'} title="Change order" onClick={() => nav({ dir: dir === 'asc' ? 'desc' : 'asc' })}>{dir === 'asc' ? 'Ascending' : 'Descending'}</button>
        <ViewMenu view={view} onPick={setView} />
        {genres.length > 0 && <Menu label="Genre" text={genre || 'All genres'} value={genre} options={[{ value: '', label: 'All genres' }, ...genres.map(g => ({ value: g, label: g }))]} onPick={v => nav({ genre: v })} />}
        {(years.length > 0 || year) && <Menu label="Year" text={year || 'All years'} value={year} options={[{ value: '', label: 'All years' }, ...years.map(y => ({ value: String(y), label: String(y) }))]} onPick={v => nav({ year: v })} />}
        <button class="btn" aria-pressed={unwatched} onClick={() => nav({ unwatched: unwatched ? '' : '1' })}>Unwatched</button>
        {(genre || year || unwatched) && <button class="btn" onClick={() => nav({ genre: '', year: '', unwatched: '' })}>Clear filters</button>}
      </div>
      {first.error && !first.data ? <p class="lede">{first.error.message} <button class="btn" onClick={first.reload}>Try again</button></p> :
        !first.data ? <div class="grid">{Array.from({ length: 12 }, (_, i) => <div key={i} class="sk sk-card" />)}</div> :
        !items.length ? <p class="lede">{owner && !genre && !year && !unwatched ? (manage ? 'Nothing is filed in this folder itself.' : 'This folder is empty.') : 'Nothing matches.'} {owner && <button class="btn" onClick={onAdd}>Add titles</button>}</p> :
        manage ? (
          <ul class="ftake" aria-label={'Titles filed in ' + f.name}>
            {items.map(c => <li key={c.ref}><a href={href('i', c.ref)} data-fk={c.ref}><b>{c.title}</b>{c.year ? <small> {c.year}</small> : null}</a><button class="btn" disabled={busy} aria-label={`Take ${c.title} out of ${f.name}`} data-fk={'t' + c.ref} onClick={() => take(c)}><Icon n="trash" />Take out</button></li>)}
          </ul>
        ) :
        view === 'list' ? <ListView items={items} sorts={SORTS} sort={sort} dir={dir} onSort={(s, d) => nav({ sort: s, dir: d })} /> :
        <div class="grid">{items.map(c => <CardView key={c.ref} c={c} />)}</div>}
      {/* ponytail: the items route lists films and shows only. Artists and albums count in the folder but are not listed, so say it until that route lists them. */}
      {first.data && !genre && !year && !unwatched && total < f.count && <p class="help" role="note">{plural(f.count - total, 'title')} in this folder {f.count - total === 1 ? 'is an artist or album' : 'are artists or albums'} and cannot be listed here yet.</p>}
      {first.data && first.data.items.length + rest.length < total && (
        <p class="more"><button class="btn" disabled={busy} onClick={() => {
          setBusy(true)
          api<Items>(base + `&offset=${first.data!.items.length + rest.length}&limit=${PAGE}`).then(d => setMore({ base, items: [...rest, ...d.items] }), e => toast(e.message)).finally(() => setBusy(false))
        }}>Show more</button></p>
      )}
    </>
  )
}

export function FoldersPage({ fid, q, owner }: { fid?: string; q: URLSearchParams; owner: boolean }) {
  const list = useFolders()
  const [tools, load] = useTools()
  const [dlg, setDlg] = useState<'new' | 'edit' | 'del' | 'add' | null>(null)
  const open = (k: 'new' | 'edit' | 'del' | 'add') => load().then(m => m && setDlg(k))
  const bar = useBarHeight()
  useRestore(!!list.data)
  const all = list.data ?? []
  const f = fid ? all.find(x => x.fid === fid) : undefined
  const mine = (fid ? all.filter(x => x.parent === fid) : tree(all).filter(x => x.depth === 0).map(x => x.f))
  const up: Folder[] = []
  for (let p = f, n = 0; p?.parent && n < 12; n++) { p = all.find(x => x.fid === p!.parent); if (p) up.unshift(p) }
  // A page that cannot be shown says the same for a folder that is hidden and one that never was.
  useEffect(() => { if (fid && list.data && !f && owner) toast('That folder is not here any more.') }, [!!f])
  if (!list.data) return list.error
    ? <section class="gate"><h1>Could not load</h1><p class="lede">{list.error.message}</p><button class="btn primary" onClick={list.reload}><Icon n="retry" />Try again</button></section>
    : <section class="page library"><div class="grid">{Array.from({ length: 6 }, (_, i) => <div key={i} class="sk sk-card" />)}</div></section>
  if (fid && !f) return <section class="gate"><h1>Not available</h1><p class="lede">That folder is not here.</p><a class="btn primary" href={href('folders')}>All folders</a></section>
  const manage = owner && q.get('manage') === '1'
  const where = (m: boolean) => href('folders', ...(fid ? [fid] : [])) + (m ? '?manage=1' : '')
  return (
    <section class="page library fpage">
      <div class="libtop" ref={bar}>
        {fid && <p class="crumbs" aria-label="Where this folder is">
          <a href={href('folders')}>Folders</a>
          {up.map(p => <span key={p.fid}> / <a href={href('folders', p.fid)}>{p.name}</a></span>)}
          {f && <span> / {f.name}</span>}
        </p>}
        <div class="head">
          <h1>{f ? f.name : 'Folders'}</h1>
          <span class="muted">{f ? plural(f.count, 'title') : plural(all.length, 'folder')}</span>
        </div>
        {owner && !SHIP && (
          <div class="bar-tools" role="group" aria-label="Folder tools">
            <button class="btn" onClick={() => open('new')}><Icon n="plus" />New folder</button>
            {f && <button class="btn" onClick={() => open('add')}><Icon n="plus" />Add titles</button>}
            {f && <button class="btn" aria-pressed={manage} onClick={() => go(where(!manage))}>Take titles out</button>}
            {f && <button class="btn" onClick={() => open('edit')}>Rename or move</button>}
            {f && <button class="btn danger" onClick={() => open('del')}><Icon n="trash" />Delete</button>}
          </div>
        )}
      </div>
      {mine.length > 0 && <div class="grid fgrid" role="list" aria-label={fid ? 'Folders inside' : 'Folders'}>{mine.map(x => <div role="listitem" key={x.fid}><FolderCard f={x} /></div>)}</div>}
      {f && <Titles key={fid} f={f} q={q} owner={owner} onAdd={() => open('add')} />}
      {!f && !mine.length && <p class="lede">{owner ? 'You have no folders yet. A folder holds films and shows, and you choose who may see it.' : 'There are no folders to show.'}</p>}
      {tools && dlg === 'new' && <tools.FolderForm list={all} parent={fid ?? null} onClose={() => setDlg(null)} done={id => { setDlg(null); go(href('folders', id)) }} />}
      {tools && dlg === 'edit' && f && <tools.FolderForm list={all} folder={f} onClose={() => setDlg(null)} done={() => setDlg(null)} />}
      {tools && dlg === 'del' && f && <tools.DeleteFolder list={all} folder={f} onClose={() => setDlg(null)} done={() => { setDlg(null); go(f.parent && all.some(x => x.fid === f.parent) ? href('folders', f.parent) : href('folders')) }} />}
      {tools && dlg === 'add' && f && <tools.AddTitles folder={f} onClose={() => setDlg(null)} />}
    </section>
  )
}
