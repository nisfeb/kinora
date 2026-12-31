import { useEffect, useRef, useState } from 'preact/hooks'
import { Card, isTrack, SHIP, useApi } from './api'
import { focusEl, isTv, useRestore } from './focus'
import { go } from './route'
import { TrackList } from './musicui'
import { canPick, SelectBar, SelectButton, useSelection } from './select'
import { CardView, Icon } from './ui'

type Found = { items: Card[]; people: { name: string; items: Card[] }[] }

export function Search({ q, owner }: { q: URLSearchParams; owner: boolean }) {
  const term = q.get('q') || ''
  const [text, setText] = useState(term)
  const [live, setLive] = useState(term)
  // Wait for a pause in typing before asking, and keep the address in step.
  useEffect(() => {
    const t = setTimeout(() => { setLive(text.trim()); go('#/search' + (text.trim() ? '?q=' + encodeURIComponent(text.trim()) : ''), true) }, 120)
    return () => clearTimeout(t)
  }, [text])
  // Typing goes into the box on arrival. A phone is left alone, so that its keyboard does not jump up.
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { if (box.current && (isTv() || matchMedia('(hover: hover)').matches)) focusEl(box.current) }, [])
  const { data, error, reload } = useApi<Found>(live ? '/api/search?q=' + encodeURIComponent(live) : null)
  useRestore(!!data)
  const cards = data?.items.filter(c => !isTrack(c)) ?? []
  // The titles of the people that match can be picked too. A title can be in both.
  const every = [...data?.items ?? [], ...data?.people.flatMap(p => p.items) ?? []]
  const pickable = [...new Map(every.filter(canPick).map(c => [c.ref, c])).values()]
  const sel = useSelection({ owner, items: pickable, total: data && pickable.length, filter: live })
  // in select mode everything on the page can be picked, and nothing leaves it
  const shown = (l: Card[]) => sel.on ? l.filter(canPick) : l
  const none = data && !data.items.length && !data.people.length
  return (
    <section class="page">
      <h1 class="vh">Search</h1>
      <label class="searchbox"><Icon n="search" /><input type="search" ref={box} data-autofocus aria-label="Search" placeholder={SHIP ? 'Search films and shows' : 'Search films, shows, music and people'} value={text}
        onInput={e => setText(e.currentTarget.value)} autocomplete="off" enterkeyhint="search" /></label>
      <p class="vh" role="status">{live && data ? (none ? 'Nothing found.' : data.items.length + data.people.length + ' results.') : ''}</p>
      {live && error && <p class="lede" role="alert">{error.message} <button class="btn" onClick={reload}><Icon n="retry" />Try again</button></p>}
      {live && !data && !error && <div class="grid">{Array.from({ length: 8 }, (_, i) => <div key={i} class="sk sk-card" />)}</div>}
      {none && <p class="lede">Nothing found for {'\u201c'}{live}{'\u201d'}.</p>}
      {owner && !SHIP && (pickable.length > 0 || sel.on) && <div class="bar-tools"><SelectButton sel={sel} />{sel.on && !every.every(canPick) && <span class="muted">Episodes and tracks cannot be selected and are left out here.</span>}</div>}
      {sel.on && <SelectBar sel={sel} />}
      {shown(cards).length > 0 && <div class="grid">{shown(cards).map(c => <CardView key={c.ref} c={c} pick={sel.pick} on={sel.has(c)} />)}</div>}
      {!sel.on && data?.items.some(isTrack) && <section class="row"><h2>Tracks</h2><div class="pad"><TrackList items={data.items.filter(isTrack)} /></div></section>}
      {data?.people.map(p => shown(p.items).length > 0 && (
        <section class="row" key={p.name}><h2>{sel.on ? p.name : <a href={'#/p/' + encodeURIComponent(p.name)}>{p.name}</a>}</h2>
          <div class="strip">{shown(p.items).map(c => <CardView key={c.ref} c={c} pick={sel.pick} on={sel.has(c)} />)}</div></section>
      ))}
      {!live && <p class="lede">{SHIP ? 'Type a title.' : 'Type a title, a person, a song or a genre.'}</p>}
    </section>
  )
}

export function Person({ name }: { name: string }) {
  const { data, error, reload } = useApi<{ name: string; items: Card[] }>('/api/person?name=' + encodeURIComponent(name))
  useRestore(!!data)
  return (
    <section class="page">
      <div class="head"><h1>{name}</h1></div>
      {error ? <p class="lede">{error.message} <button class="btn" onClick={reload}><Icon n="retry" />Try again</button></p> : !data ? <div class="grid">{Array.from({ length: 6 }, (_, i) => <div key={i} class="sk sk-card" />)}</div>
        : !data.items.length ? <p class="lede">No titles with {name} that you can see.</p>
        : <div class="grid">{data.items.map(c => <CardView key={c.ref} c={c} />)}</div>}
    </section>
  )
}
