import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { api, ApiError, Library, SHIP, listen, Me, onEvent, useApi, wipe } from './api'
import { applyLayout, getLayout, installKeys, Layout, remember, setLayout, tvAgent } from './focus'
import { Brand, Notice, Picker, SignIn, SignOutAsk } from './gate'
import { FoldersPage, useFolders } from './folders'
import { Home } from './home'
import type { PhotoLib } from './photolist'
import { stop } from './music'
import { Bar } from './musicui'
import { ItemPage } from './item'
import { LibraryPage } from './library'
import { PlaylistPage, PlaylistsPage, LaterPage, HistoryPage } from './playlists'
import { go, href, useRoute } from './route'
import { Person } from './person'
import { Search } from './search'
import { Invites, useRooms } from './together'
import { Avatar, Icon, Logo, Menu, toast, Toaster, Waiting } from './ui'

const NEXT: Record<Layout, Layout> = { auto: 'tv', tv: 'normal', normal: 'auto' }
const LAYOUT_NAME: Record<Layout, string> = { auto: 'automatic', tv: 'TV', normal: 'normal' }

function PlayerRoute({ ref0, q, owner }: { ref0: string; q: URLSearchParams; owner: boolean }) {
  const [C, setC] = useState<any>(null)
  const [bad, setBad] = useState(false)
  // A film ends the music first, so that two streams are never open at once.
  useEffect(() => { Promise.all([import('./player'), stop()]).then(([m]) => setC(() => m.Player), () => setBad(true)) }, [bad])
  if (bad) return <Notice state="load" retry={() => setBad(false)} />
  return C ? <C ref0={ref0} q={q} owner={owner} /> : <div class="playshell"><Waiting /></div>
}

// The owner's area is its own chunk, so the screens everyone uses stay small.
function OwnerRoute({ me }: { me: Me }) {
  const [C, setC] = useState<any>(null)
  const [bad, setBad] = useState(false)
  useEffect(() => { import('./owner').then(m => setC(() => m.Owner), () => setBad(true)) }, [bad])
  if (bad) return <Notice state="load" retry={() => setBad(false)} />
  return C ? <C me={me} /> : <div class="splash"><Waiting /></div>
}

// The photo libraries are their own chunk, as the owner's area is, and a ship with no gateway never asks for it.
function PhotosRoute({ id, q, owner }: { id: string; q: URLSearchParams; owner: boolean }) {
  const [C, setC] = useState<any>(null)
  const [bad, setBad] = useState(false)
  useEffect(() => { import('./photos').then(m => setC(() => m.PhotoPage), () => setBad(true)) }, [bad])
  if (bad) return <Notice state="load" retry={() => setBad(false)} />
  return C ? <C id={id} q={q} owner={owner} /> : <div class="splash"><Waiting /></div>
}

function Shell({ me, switchProfile, signOut }: { me: Me; switchProfile: () => void; signOut: () => void }) {
  const r = useRoute()
  const libs = useApi<Library[]>('/api/libraries').data
  const photoLibs = useApi<PhotoLib[]>(SHIP ? null : '/api/photos/libraries').data
  const folders = useFolders().data // an error, or a ship with no gateway, is no folders
  const { rooms, reload: reloadRooms } = useRooms()
  const [layout, setL] = useState(getLayout())
  const me1 = me.profiles?.find(p => p.id === me.profile)
  const top = r.path[0] || ''
  // Both the device and the profile must be the owner's. The gateway checks it again.
  const isOwner = !!me.owner && !!me1?.owner
  const waiting = useApi<{ count: number }>(isOwner && !SHIP ? '/api/admin/reports' : null).data?.count // reports of a wrong match, as a number by the owner area
  // Before the page restores its focus, or the scroll to the top would undo it.
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [r.key.split('?')[0]])
  // A new page takes the focus, unless the page or a dialog has it already. Not on the first load.
  const first = useRef(true)
  useEffect(() => {
    const m = document.getElementById('main')
    if (!first.current && m && !m.contains(document.activeElement) && !document.querySelector('[aria-modal]')) m.focus({ preventScroll: true })
    first.current = false
  }, [r.key.split('?')[0]])
  // The title of the tab is the heading of the page, as soon as the page has one.
  useEffect(() => {
    const m = document.getElementById('main')
    if (!m) { document.title = 'Kinora'; return }
    const set = () => { const h = top === '' ? 'Home' : m.querySelector('h1')?.textContent; document.title = h ? h + ' - Kinora' : 'Kinora' }
    set()
    const o = new MutationObserver(set)
    o.observe(m, { childList: true, subtree: true, characterData: true })
    return () => o.disconnect()
  }, [r.key.split('?')[0]])
  // With many libraries the bar scrolls, so keep the current tab in view.
  // Only the bar moves. scrollIntoView would move the page too, each time the libraries are read again.
  useEffect(() => {
    const at = document.querySelector('.top nav [aria-current]'), bar = at?.closest('nav')
    if (!at || !bar) return
    const a = at.getBoundingClientRect(), b = bar.getBoundingClientRect()
    bar.scrollLeft += a.left + a.width / 2 - b.left - b.width / 2
  }, [r.key.split('?')[0], libs])

  if (top === 'play' && r.path[1]) return <PlayerRoute key={r.path[1]} ref0={r.path[1]} q={r.q} owner={isOwner} />
  return (
    <>
      <button type="button" class="btn primary skip" onClick={() => { const m = document.getElementById('main'); m?.focus(); m?.scrollIntoView() }}>Skip to content</button>
      <header class="top">
        <a class="brandlink" href="#/" aria-label="Kinora home"><Logo /></a>
        <nav aria-label="Main">
          <a href="#/" aria-current={top === '' ? 'page' : undefined}>Home</a>
          {libs?.filter(l => !(SHIP && l.kind === 'music')).map(l => <a key={l.ref} href={href('lib', l.ref)} aria-current={top === 'lib' && r.path[1] === l.ref ? 'page' : undefined}>{l.name}{l.from && <small> {l.from}</small>}</a>)}
          {photoLibs?.map(l => <a key={'p' + l.id} href={href('photos', l.id)} aria-current={top === 'photos' && r.path[1] === l.id ? 'page' : undefined}>{l.name}</a>)}
          {folders && (folders.length > 0 || isOwner) && !SHIP && <a href={href('folders')} aria-current={top === 'folders' ? 'page' : undefined}>Folders</a>}
          <a href="#/search" aria-current={top === 'search' ? 'page' : undefined} aria-label="Search"><Icon n="search" /><span class="lbl">Search</span></a>
        </nav>
        <Menu class="who" label="Profile" value={null} plain trigger={me1 ? <Avatar name={me1.name} color={me1.color} /> : <Icon n="tv" />}
          options={[
            { value: '#/later', label: 'Watchlist' },
            { value: '#/history', label: 'History' },
            { value: '#/playlists', label: 'Playlists' },
            { value: '#/all', label: 'All titles' },
            ...(SHIP ? [] : [{ value: 'switch', label: 'Switch profile' }]),
            ...(isOwner ? [{ value: 'owner', label: 'Owner area' + (waiting ? ` (${waiting})` : '') }] : []),
            ...(tvAgent() && layout !== 'normal' ? [] : [{ value: 'layout', label: 'TV layout: ' + LAYOUT_NAME[layout] }]), // a TV keeps its layout
            ...(SHIP ? [] : [{ value: 'out', label: 'Sign out' }]),
          ] as { value: string | null; label: string }[]}
          onPick={v => {
            if (v?.startsWith('#/')) go(v)
            else if (v === 'switch') switchProfile()
            else if (v === 'owner') location.hash = href('owner')
            else if (v === 'out') signOut()
            else if (v === 'layout') { const n = NEXT[layout]; setLayout(n); setL(n) }
          }} />
      </header>
      <Invites rooms={rooms} owner={isOwner} ship={me.ship} reload={reloadRooms} />
      <main id="main" tabIndex={-1} key={r.key.split('?')[0]}>
        {top === '' ? <Home rooms={rooms} owner={isOwner} /> :
          top === 'lib' ? <LibraryPage key={r.path[1]} ref0={r.path[1]} q={r.q} owner={isOwner} /> :
          top === 'all' ? <LibraryPage key="all" ref0="" q={r.q} owner={isOwner} /> :
          top === 'photos' && !SHIP ? <PhotosRoute key={r.path[1] ?? ''} id={r.path[1] ?? ''} q={r.q} owner={isOwner} /> :
          top === 'later' ? <LaterPage /> :
          top === 'history' ? <HistoryPage /> :
          top === 'playlists' ? <PlaylistsPage /> :
          top === 'playlist' && r.path[1] ? <PlaylistPage key={r.path[1]} id={r.path[1]} /> :
          top === 'i' ? <ItemPage key={r.path[1]} ref0={r.path[1]} owner={isOwner} /> :
          top === 'folders' ? <FoldersPage key={r.path[1] ?? ''} fid={r.path[1]} q={r.q} owner={isOwner && !SHIP} /> :
          top === 'owner' && isOwner ? <OwnerRoute me={me} /> :
          top === 'search' ? <Search q={r.q} owner={isOwner} /> :
          top === 'p' ? <Person name={r.path[1]} /> :
          <section class="gate"><h1>Nothing here</h1><a class="btn primary" href="#/">Go home</a></section>}
      </main>
      <Bar />
    </>
  )
}

export function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [switching, setSwitching] = useState(false)
  const [autoFailed, setAutoFailed] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const refresh = () => api<Me>('/api/me').then(setMe, e => setMe({ ship: '', state: e instanceof ApiError && e.status === 0 ? 'offline' : 'ship-down' }))
  useEffect(() => {
    applyLayout()
    refresh()
    const stops = [
      installKeys(() => location.hash.length > 2),
      onEvent(e => { if (e === 'unauth') { void stop(); wipe(); refresh() } }),
    ]
    const onHash = (e: HashChangeEvent) => remember(new URL(e.oldURL).hash)
    // A page out of the browser's back cache has ended its play and left its room.
    const back = (e: PageTransitionEvent) => { if (e.persisted) location.reload() }
    addEventListener('pageshow', back)
    addEventListener('hashchange', onHash)
    addEventListener('resize', applyLayout)
    return () => { stops.forEach(f => f()); removeEventListener('pageshow', back); removeEventListener('hashchange', onHash); removeEventListener('resize', applyLayout) }
  }, [])
  useEffect(() => (me?.state === 'ok' && me.profile ? listen() : undefined), [me?.state, me?.profile])
  // A ship or gateway that starts again needs a moment. The page comes back by itself.
  useEffect(() => {
    if (!me || me.state === 'ok' || me.state === 'login') return
    const t = setTimeout(refresh, 5000)
    return () => clearTimeout(t)
  }, [me])
  // the chooser stays until we know who it is now, or the menus of the last profile would show
  const done = () => { wipe(); setAutoFailed(false); return refresh().then(() => setSwitching(false)) }

  // A device with one open profile has nothing to choose.
  const only = me?.state === 'ok' && !me.profile && !autoFailed && me.profiles?.length === 1 && !me.profiles[0].pin ? me.profiles[0].id : null
  useEffect(() => { if (only) api('/api/profile', { method: 'POST', body: { id: only } }).then(done, () => setAutoFailed(true)) }, [only])

  let body
  if (!me || only) body = <div class="splash"><Brand /></div>
  else if (me.state === 'login') body = <SignIn me={me} done={done} />
  else if (me.state !== 'ok') body = <Notice state={me.state} retry={refresh} />
  else if (!me.profile || switching) body = <Picker me={me} done={done} cancel={me.profile ? () => setSwitching(false) : undefined} />
  else body = <Shell me={me} switchProfile={() => { void stop(); refresh(); setSwitching(true) }} signOut={() => setLeaving(true)} />
  const out = () => stop().then(() => api('/api/logout', { method: 'POST' })).then(done, e => toast('You are still signed in. ' + e.message))
  return <>{body}{leaving && <SignOutAsk no={() => setLeaving(false)} yes={() => { setLeaving(false); out() }} />}<Toaster /></>
}
