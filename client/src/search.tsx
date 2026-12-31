import { useEffect, useRef, useState } from 'preact/hooks'
import { Card, isTrack, SHIP, useApi } from './api'
import { focusEl, isTv, useRestore } from './focus'
import { go } from './route'
import { TrackList } from './musicui'
import { CardView, Icon } from './ui'

type Found = { items: Card[]; people: { name: string; items: Card[] }[] }

export function Search({ q }: { q: URLSearchParams }) {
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
      {data && data.items.some(c => !isTrack(c)) && <div class="grid">{data.items.filter(c => !isTrack(c)).map(c => <CardView key={c.ref} c={c} />)}</div>}
      {data && data.items.some(isTrack) && <section class="row"><h2>Tracks</h2><div class="pad"><TrackList items={data.items.filter(isTrack)} /></div></section>}
      {data?.people.map(p => (
        <section class="row" key={p.name}><h2><a href={'#/p/' + encodeURIComponent(p.name)}>{p.name}</a></h2>
          <div class="strip">{p.items.map(c => <CardView key={c.ref} c={c} />)}</div></section>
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
