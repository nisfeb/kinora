import { ComponentChild, render } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { api, Card, Detail, epLine, fmtRun, img, Items } from './api'
import { href } from './route'
import { Icon, Menu, Modal } from './ui'

const TIMES = [{ value: '', label: 'Any length' }, { value: '90', label: 'Under 90 minutes' }, { value: '120', label: 'Under 2 hours' }]

// One unwatched title, drawn by the gateway from the same list as the library page, so a profile is never offered what it may not see.
// `scope` is the library ('' for all of them), `extra` the filters of the page that count as well, `shows` true for a library of shows only.
export function SurpriseButton({ scope, extra = '', genre = '', shows = false }: { scope: string; extra?: string; genre?: string; shows?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button class="btn surprisebtn" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Surprise me" title="Surprise me"><Icon n="shuffle" /><span>Surprise me</span></button>
      {/* at the root of the page: the banner of Home styles every picture inside it, and lies under the top bar */}
      {open && <AtRoot><Surprise scope={scope} extra={extra} genre={genre} shows={shows} onClose={() => setOpen(false)} /></AtRoot>}
    </>
  )
}

// ponytail: createPortal needs preact/compat, which changes the input events of the whole app
export function AtRoot({ children }: { children: ComponentChild }) {
  const box = useRef<HTMLDivElement>()
  useLayoutEffect(() => { const b = box.current = document.body.appendChild(document.createElement('div')); return () => { render(null, b); b.remove() } }, [])
  useLayoutEffect(() => render(children, box.current!))
  return null
}

function Surprise({ scope, extra, genre: g0, shows, onClose }: { scope: string; extra: string; genre: string; shows: boolean; onClose: () => void }) {
  const [time, setTime] = useState('')
  const [genre, setGenre] = useState(g0)
  const [genres, setGenres] = useState<string[]>([])
  const [pick, setPick] = useState<Card | null>(null)
  const [next, setNext] = useState<Card | null>(null) // the episode that a show plays
  const [state, setState] = useState<'wait' | 'ok' | 'none' | 'error'>('wait')
  const [done, setDone] = useState('') // the filters that the shown title was drawn for
  const play = useRef<HTMLAnchorElement>(null), first = useRef(true)
  // What was shown and what is still to show, for these filters. A title comes again only when all of them were shown.
  const seen = useRef(new Set<string>()), queue = useRef<Card[]>([]), gen = useRef(0)
  const url = `/api/items?sort=random&limit=40&unwatched=1${scope ? '&lib=' + encodeURIComponent(scope) : ''}${genre ? '&genre=' + encodeURIComponent(genre) : ''}${time && !shows ? '&maxDuration=' + time : ''}${extra}`

  const draw = async (mine: number) => {
    setState('wait')
    try {
      for (let tries = 0; !queue.current.length; tries++) {
        const d = await api<Items>(url)
        if (mine !== gen.current) return
        setGenres(d.genres)
        queue.current = d.items.filter(c => !seen.current.has(c.ref))
        if (queue.current.length) break
        if (!d.total || tries > 3) return void (setPick(null), setState('none'), setDone(url))
        if (seen.current.size >= d.total) seen.current.clear() // all were shown
      }
      const c = queue.current.shift()!
      seen.current.add(c.ref)
      setPick(c); setNext(null); setState('ok'); setDone(url)
      if (c.kind === 'show') api<Detail>('/api/items/' + c.ref).then(x => { if (mine === gen.current) setNext(x.next ?? null) }, () => {})
    } catch { if (mine === gen.current) setState('error') }
  }
  // a new draw for each change of the filters
  useEffect(() => { queue.current = []; seen.current.clear(); draw(++gen.current) }, [url])

  const c = pick?.kind === 'show' ? next : pick
  const w = c?.watch && !c.watch.done && c.watch.pos > 0
  const busy = state === 'wait' || done !== url
  const ok = pick && state === 'ok'
  const wait = busy ? { 'aria-disabled': true, onClick: (e: Event) => e.preventDefault() } : {} // a title that is being replaced cannot be opened
  // the first title takes the focus, so that one press of OK plays it. Later the focus stays where the viewer put it.
  useEffect(() => { if (ok && !busy && first.current) { first.current = false; play.current?.focus() } }, [ok && !busy])
  return (
    <Modal label="Surprise me" onClose={onClose}>
      <div class="surprise">
        <h2>Surprise me</h2>
        <div class="bar-tools">
          {!shows && <Menu label="Running time" text={TIMES.find(t => t.value === time)!.label} value={time} options={TIMES} onPick={setTime} />}
          {(genres.length > 0 || genre) && <Menu label="Genre" text={genre || 'Any genre'} value={genre} options={[{ value: '', label: 'Any genre' }, ...genres.map(x => ({ value: x, label: x }))]} onPick={setGenre} />}
        </div>
        {state === 'none' && <p class="lede" role="status">Nothing unwatched fits. Try another length or genre.</p>}
        {state === 'error' && <p class="lede" role="alert">Could not pick one.</p>}
        {pick && state !== 'none' && state !== 'error' && (
          <div class="sp-pick" aria-busy={busy}>
            <div class="sp-pick-art">{pick.art.poster ? <img src={img(pick.art.poster, 300)} alt="" /> : <div class="sk" />}</div>
            <div class="sp-pick-text" aria-live="polite">
              <h3>{pick.title}</h3>
              <p class="meta">{[pick.kind === 'show' ? 'Series' : null, pick.year, pick.duration ? fmtRun(pick.duration) : '', pick.genres.slice(0, 2).join(', ')].filter(Boolean).join('  \u00b7  ')}</p>
              {pick.kind === 'show' && next && <p class="meta">Plays {epLine(next)}{next.title ? ': ' + next.title : ''}</p>}
              <p class="blurb">{pick.summary || pick.tagline}</p>
            </div>
          </div>
        )}
        {busy && !pick && state !== 'none' && <div class="sk" style="height:9rem" />}
        <div class="actions">
          {ok && (c ? <a class="btn primary" ref={play} {...wait} href={href('play', c.ref) + (w ? '?at=' + c.watch!.pos : '')}><Icon n="play" />{w ? 'Resume' : 'Play'}</a> : <button class="btn primary" disabled><Icon n="play" />Play</button>)}
          {ok && <a class="btn" {...wait} href={href('i', pick.ref)}>More about it</a>}
          <button class="btn" data-autofocus onClick={() => draw(++gen.current)}><Icon n="shuffle" />Another one</button>
          <button class="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  )
}
