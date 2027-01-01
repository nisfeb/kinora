import { useEffect } from 'preact/hooks'
import { load, save } from './store'
import { Card, epLine, fmtRun, img, isMusic, Row, useApi } from './api'
import { useRestore } from './focus'
import { href } from './route'
import { RoomItem, RoomsRow } from './together'
import { SurpriseButton } from './surprise'
import { CardView, Icon, SkStrip, Strip } from './ui'

export function Hero({ c }: { c: Card }) {
  const play = c.kind === 'movie' || c.kind === 'episode'
  const w = c.watch && !c.watch.done && c.watch.pos > 0
  return (
    <section class="hero">
      <img src={img(c.art.backdrop, 1280)} alt="" decoding="async" fetchpriority="high" />
      <div class="hero-in">
        <h1>{c.title}</h1>
        <p class="meta">{[c.kind === 'episode' && epLine(c), c.year, c.rating, c.duration ? fmtRun(c.duration) : '', c.genres.slice(0, 2).join(', ')].filter(Boolean).join('  \u00b7  ')}</p>
        <p class="blurb">{c.tagline || c.summary}</p>
        <div class="actions">
          {play && <a class="btn primary" href={href('play', c.ref) + (w ? '?at=' + c.watch!.pos : '')} data-autofocus data-fk={'hero'}><Icon n="play" />{w ? 'Resume' : 'Play'}</a>}
          <a class="btn" href={href('i', c.ref)} data-autofocus={!play || undefined}>Details</a>
          <SurpriseButton scope="" />
        </div>
      </div>
    </section>
  )
}

export function Home({ rooms, owner }: { rooms: RoomItem[]; owner?: boolean }) {
  const { data, error, reload } = useApi<{ rows: Row[] }>('/api/home')
  useRestore(!!data)
  const empty = !!data && !data.rows.some(r => r.items.length)
  // Only the owner can read the shares. An open invitation is the likely reason for an empty Home.
  const friends = useApi<{ ship: string; state: string }[]>(empty && owner ? '/api/admin/friends' : null).data
  const invited = friends?.filter(f => f.state === 'invited').map(f => f.ship)
  // The loading page draws a hero only if the last Home had one, so that the rows do not jump when the answer comes.
  // The picture at the top is a new title. What was begun has its own row just under it, with its picture.
  const hero = [...data?.rows ?? []].sort((a, b) => +(b.kind === 'recent') - +(a.kind === 'recent')).flatMap(r => r.items).find(c => c.art.backdrop && !isMusic(c) && !c.watch)
    ?? data?.rows.flatMap(r => r.items).find(c => c.art.backdrop && !isMusic(c))
  useEffect(() => { if (data) save('kinora.hero', hero ? '1' : '0') }, [data, !!hero])
  if (error && !data) return <section class="gate"><h1>Could not load</h1><p class="lede">{error.message}</p><button class="btn primary" onClick={reload}><Icon n="retry" />Try again</button></section>
  if (!data) return <>{load('kinora.hero') !== '0' && <div class="hero sk-hero sk" />}<SkStrip wide /><SkStrip /><SkStrip /></>
  const rows = data.rows.filter(r => r.items.length)
  if (!rows.length) return (
    <section class="gate"><h1>Nothing to watch yet</h1>
      {invited?.length ? <><p class="lede">{invited.join(', ')} {invited.length > 1 ? 'have' : 'has'} shared films with you. Accept {invited.length > 1 ? 'them' : 'it'} to see them here.</p><a class="btn primary" href={href('owner', 'sharing')}>Open Sharing</a></> : null}
      <p class="lede">{owner ? 'Once a library is added and scanned, it shows up here.' : 'Ask the owner to share films with this profile.'}</p>
      {owner && <a class="btn" href={href('owner', 'libraries')}>Add a library</a>}
    </section>
  )
  return (
    <>
      {hero ? <Hero c={hero} /> : <div class="actions" style="margin: 1rem 0 0"><SurpriseButton scope="" /></div>}
      <RoomsRow rooms={rooms} />
      {rows.map(r => (
        <Strip key={r.id} title={r.title}>
          {r.items.map(c => <CardView key={c.ref} c={c} wide={r.kind === 'continue' || r.kind === 'next'} />)}
        </Strip>
      ))}
    </>
  )
}
