import { useEffect, useRef, useState } from 'preact/hooks'
import { api, Card, Detail, epLine, fmtRun, forget, isTrack, Lists, playable, Playlist, savePlaylist, Seen, useApi } from './api'
import { useRestore } from './focus'
import { playQueue, toQ } from './music'
import { go, href } from './route'
import { Art, CardView, hue, Icon, Modal, toast } from './ui'

const when = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
export const listHref = (c: Card, id: string) => (playable(c) ? href('play', c.ref) + '?list=' + id : href('i', c.ref))

// One title as a row: a play thumbnail, the text, and optional buttons.
function MediaRow({ c, play, note, onPlay, children }: { c: Card; play: string; note?: string; onPlay?: () => void; children?: any }) {
  const w = c.watch
  const pct = w && !w.done && w.duration ? (w.pos / w.duration) * 100 : 0
  return (
    <div class="ep pli">
      {onPlay ? (
        <button type="button" class="thumb" data-fk={'p' + c.ref} aria-label={'Play ' + c.title} onClick={onPlay}>
          <Art c={c} kind="wide" w={480} /><span class="playmark"><Icon n="play" /></span>
        </button>
      ) : (
        <a class="thumb" href={play} data-fk={'p' + c.ref} aria-label={'Play ' + c.title}>
          <Art c={c} kind="wide" w={480} />
          <span class="playmark"><Icon n="play" /></span>
          {pct > 0 && <span class="bar"><i style={{ width: pct + '%' }} /></span>}
        </a>
      )}
      <a class="eptext" href={href('i', c.ref)} data-fk={c.ref}>
        <b>{c.title}{w?.done && <span class="done in"><Icon n="check" /></span>}</b>
        <small>{[c.kind === 'episode' ? epLine(c) : c.year, c.duration ? fmtRun(c.duration) : '', c.from, note].filter(Boolean).join('  \u00b7  ')}</small>
      </a>
      {children && <div class="rowbtns">{children}</div>}
    </div>
  )
}

const Failed = ({ e, reload }: { e: { message: string }; reload: () => void }) =>
  <section class="gate"><h1>Could not load</h1><p class="lede">{e.message}</p><button class="btn primary" onClick={reload}><Icon n="retry" />Try again</button></section>
const Grid = () => <div class="grid">{Array.from({ length: 8 }, (_, i) => <div key={i} class="sk sk-card" />)}</div>

export function PlaylistsPage() {
  const { data, error, reload } = useApi<Lists>('/api/lists')
  useRestore(!!data)
  return (
    <section class="page">
      <div class="head"><h1>Playlists</h1>{data && <span class="muted">{data.playlists.length}</span>}</div>
      {error && !data ? <Failed e={error} reload={reload} /> : !data ? <Grid /> :
        !data.playlists.length ? <><p class="lede">No playlists yet. Open a film, show, episode or track and choose Add to playlist.</p><a class="btn primary" data-autofocus href="#/all">Browse films</a></> :
        <div class="grid">{data.playlists.map(p => (
          <a key={p.id} class="card" href={href('playlist', p.id)} data-fk={p.id}>
            <div class="frame">{p.items[0] ? <Art c={p.items[0]} kind="poster" w={320} /> : <div class="tc" style={{ '--h': hue(p.name) }}><span class="tc-t">{p.name}</span></div>}</div>
            <div class="cap"><b>{p.name}</b><small>{p.items.length} {p.items.length === 1 ? 'title' : 'titles'}</small></div>
          </a>))}</div>}
    </section>
  )
}

export function PlaylistPage({ id }: { id: string }) {
  const { data, error, reload } = useApi<Lists>('/api/lists')
  const pl = data?.playlists.find(p => p.id === id)
  // What the person just did shows at once. The server's answer replaces it.
  const [loc, setLoc] = useState<{ name?: string; items?: Card[] }>({})
  const [dlg, setDlg] = useState<'' | 'rename' | 'delete'>('')
  const focus = useRef<{ ref: string; k: string } | null>(null)
  // Saves go one after the other. An answer from before the last one would undo what was done since.
  const saves = useRef({ n: 0, last: Promise.resolve() })
  useEffect(() => { if (!saves.current.n) setLoc({}) }, [pl])
  const items = loc.items ?? pl?.items ?? []
  const name = loc.name ?? pl?.name ?? ''
  useRestore(!!pl)
  useEffect(() => {
    const f = focus.current
    if (!f) return
    focus.current = null
    // the button that was used, or another on the same row when that one is now disabled (top, bottom)
    const els = ['up', 'dn', 'rm'].sort((a, b) => +(b === f.k) - +(a === f.k)).map(k => document.querySelector<HTMLButtonElement>(`[data-fk="${k + f.ref}"]`))
    els.find(e => e && !e.disabled)?.focus()
  }, [items])

  if (!pl) return error && !data ? <Failed e={error} reload={reload} /> : !data
    ? <section class="page"><div class="head"><h1>{'\u00a0'}</h1></div><Grid /></section>
    : <section class="gate"><h1>No such playlist</h1><a class="btn primary" href="#/playlists">All playlists</a></section>

  const commit = (next: Card[], nm = name) => {
    setLoc({ name: nm, items: next })
    const w = saves.current
    w.n++
    w.last = w.last.then(() => savePlaylist(id, nm, next.map(c => c.ref))).then(() => { w.n-- }, e => { if (!--w.n) setLoc({}); toast(e.message) })
  }
  const move = (i: number, d: number) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]]
    // keep focus on the same button, or on its partner at either end
    focus.current = { ref: items[i].ref, k: d < 0 ? 'up' : 'dn' }
    commit(next)
  }
  // The first item says what Play does. A track starts the music bar with the tracks. A film opens the player, which steps through the films.
  const tracks = items.filter(isTrack)
  const first = items.find(playable)
  const music = isTrack(items[0]) || (!first && tracks.length > 0)
  return (
    <section class="page">
      <div class="head"><h1>{name}</h1><span class="muted">{items.length} {items.length === 1 ? 'title' : 'titles'}</span></div>
      <div class="bar-tools">
        {music ? <button class="btn primary" data-autofocus onClick={() => playQueue(tracks.map(c => toQ(c)))}><Icon n="play" />Play</button>
          : first && <a class="btn primary" data-autofocus href={listHref(first, id)}><Icon n="play" />Play</a>}
        <button class="btn" onClick={() => setDlg('rename')}>Rename</button>
        <button class="btn" onClick={() => setDlg('delete')}><Icon n="trash" />Delete</button>
      </div>
      {!items.length ? <p class="lede">Nothing here yet. Open a film or episode and choose Add to playlist.</p> :
        <div class="eps flush">{items.map((c, i) => (
          <MediaRow key={c.ref} c={c} play={listHref(c, id)} onPlay={isTrack(c) ? () => playQueue(tracks.map(t => toQ(t)), tracks.indexOf(c), false) : undefined}>
            <button class="btn round" data-fk={'up' + c.ref} disabled={i === 0} aria-label={'Move ' + c.title + ' up'} onClick={() => move(i, -1)}><Icon n="up" /></button>
            <button class="btn round" data-fk={'dn' + c.ref} disabled={i === items.length - 1} aria-label={'Move ' + c.title + ' down'} onClick={() => move(i, 1)}><Icon n="down" /></button>
            <button class="btn round" data-fk={'rm' + c.ref} aria-label={'Remove ' + c.title} onClick={() => { const near = items[i + 1] ?? items[i - 1]; focus.current = near ? { ref: near.ref, k: 'rm' } : null; commit(items.filter(x => x !== c)) }}><Icon n="close" /></button>
          </MediaRow>))}</div>}
      {dlg === 'rename' && <Rename name={name} close={() => setDlg('')} save={n => { setDlg(''); commit(items, n) }} />}
      {dlg === 'delete' && (
        <Modal label="Delete playlist" onClose={() => setDlg('')}>
          <h2>Delete {'\u201c'}{name}{'\u201d'}?</h2>
          <p class="muted">The titles stay in the library.</p>
          <button class="btn" data-autofocus onClick={() => setDlg('')}>Keep it</button>
          <button class="btn primary" onClick={() => { go('#/playlists'); api('/api/lists/' + id, { method: 'DELETE' }).then(forget, e => toast(e.message)) }}>Delete</button>
        </Modal>
      )}
    </section>
  )
}

function Rename({ name, close, save }: { name: string; close: () => void; save: (n: string) => void }) {
  const [v, setV] = useState(name)
  return (
    <Modal label="Rename playlist" onClose={close}>
      <form class="stack" onSubmit={e => { e.preventDefault(); if (v.trim()) save(v.trim()) }}>
        <label>Name<input data-autofocus value={v} maxLength={100} onInput={e => setV(e.currentTarget.value)} /></label>
        <button class="btn primary" type="submit" disabled={!v.trim()}>Save</button>
        <button class="btn" type="button" onClick={close}>Cancel</button>
      </form>
    </Modal>
  )
}

export function LaterPage() {
  const { data, error, reload } = useApi<Lists>('/api/lists')
  useRestore(!!data)
  return (
    <section class="page">
      <div class="head"><h1>Watchlist</h1>{data && <span class="muted">{data.later.length}</span>}</div>
      {error && !data ? <Failed e={error} reload={reload} /> : !data ? <Grid /> :
        !data.later.length ? <p class="lede">Nothing saved for later. Choose Watchlist on a film or show to keep it here.</p> :
        <div class="grid">{data.later.map(c => <CardView key={c.ref} c={c} />)}</div>}
    </section>
  )
}

export function HistoryPage() {
  const { data, error, reload } = useApi<Seen[]>('/api/history')
  useRestore(!!data)
  return (
    <section class="page">
      <div class="head"><h1>History</h1></div>
      {error && !data ? <Failed e={error} reload={reload} /> : !data ? <Grid /> :
        !data.length ? <p class="lede">Nothing watched yet on this profile.</p> :
        <div class="eps flush">{data.map(h => <MediaRow key={h.item.ref} c={h.item} play={href('play', h.item.ref)} onPlay={isTrack(h.item) ? () => playQueue([toQ(h.item)]) : undefined} note={(h.done ? 'Watched ' : 'Stopped ') + when(h.at)} />)}</div>}
    </section>
  )
}

// The playable refs of an item. A show or season is its episodes, in order.
export async function refsOf(d: Card | Detail): Promise<string[]> {
  if (playable(d) || isTrack(d)) return [d.ref]
  // a card has no children, and a page shows the card until the rest is there
  const kids = (d as Detail).children ?? (await api<Detail>('/api/items/' + d.ref)).children ?? []
  const parts = await Promise.all(kids.map(k => refsOf(k)))
  return parts.flat()
}

export function AddToPlaylist({ d }: { d: Detail }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button class="btn" onClick={() => setOpen(true)}><Icon n="list" />Add to playlist</button>
      {open && <AddDialog d={d} close={() => setOpen(false)} />}
    </>
  )
}

function AddDialog({ d, close }: { d: Detail; close: () => void }) {
  const { data, error } = useApi<Lists>('/api/lists')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const add = async (pl: Playlist | null) => {
    const nm = pl ? pl.name : name.trim()
    if (busy || !nm) return
    setBusy(pl?.id ?? '+')
    try {
      const refs = await refsOf(d)
      if (!refs.length) throw new Error('There is nothing to play here yet.')
      const have = pl ? pl.items.map(c => c.ref) : []
      const fresh = refs.filter(r => !have.includes(r))
      if (!fresh.length) { toast(`Already in ${'\u201c'}${nm}${'\u201d'}.`); return close() }
      let id = pl?.id
      while (!id || (!pl && data?.playlists.some(p => p.id === id))) id = 'p' + Math.random().toString(36).slice(2, 10)
      await savePlaylist(id, nm, [...have, ...fresh])
      toast(`Added ${fresh.length > 1 ? fresh.length + ' titles' : d.title} to ${'\u201c'}${nm}${'\u201d'}.`)
      close()
    } catch (e) { toast((e as Error).message); setBusy('') }
  }
  return (
    <Modal label="Add to playlist" onClose={close}>
      <h2>Add to playlist</h2>
      {data?.playlists.map((p, i) => (
        <button key={p.id} class="btn" data-autofocus={i === 0 || undefined} disabled={!!busy} onClick={() => add(p)}>
          {busy === p.id ? 'Adding\u2026' : p.name}<small class="muted">{p.items.length}</small>
        </button>
      ))}
      {!data && !error && <span class="spin" role="status" aria-label="Loading" />}
      {error && !data && <p class="err" role="alert">{error.message}</p>}
      <form class="stack" onSubmit={e => { e.preventDefault(); add(null) }}>
        <label>New playlist<input data-autofocus={!data?.playlists.length || undefined} value={name} maxLength={100} onInput={e => setName(e.currentTarget.value)} /></label>
        <button class="btn primary" type="submit" disabled={!!busy || !name.trim()}><Icon n="plus" />{busy === '+' ? 'Adding\u2026' : 'Create and add'}</button>
      </form>
      <button class="btn" onClick={close}>Cancel</button>
    </Modal>
  )
}
