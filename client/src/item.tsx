import { useEffect, useRef, useState } from 'preact/hooks'
import { api, Card, Detail, fmtRun, fmtTime, forget, img, isMusic, isTrack, SHIP, useApi } from './api'
import { isTv, useRestore } from './focus'
import { Face, TmdbCredit } from './person'
import { PlayButtons, TrackList } from './musicui'
import { AddToFolder } from './folders'
import { AddToPlaylist, refsOf } from './playlists'
import { go, href } from './route'
import { WrongMatch } from './wrong'
import { WatchTogether } from './together'
import { Trailer } from './trailer'
import { Art, CardView, hue, Icon, SkStrip, Strip, toast, Menu } from './ui'

// A HEAD asks the same questions as the download, so a refusal is shown here and not as a failed file.
async function download(e: MouseEvent) {
  const a = e.currentTarget as HTMLAnchorElement
  e.preventDefault()
  const r = await fetch(a.href, { method: 'HEAD' }).catch(() => null)
  if (r?.ok) location.assign(a.href)
  else toast(!r ? 'The server cannot be reached.' : r.status === 429 ? 'Other downloads are still running. Try again when one is done.' : r.status === 403 ? 'Downloads are not allowed here.' : r.status === 404 ? 'That item is not here.' : 'It cannot be downloaded now.')
}

function Episode({ c }: { c: Card }) {
  const w = c.watch
  const pct = w && !w.done && w.duration ? (w.pos / w.duration) * 100 : 0
  return (
    <div class="ep">
      <a class="thumb" href={href('play', c.ref)} data-fk={'p' + c.ref} aria-label={'Play ' + c.title}>
        <Art c={c} kind="wide" w={480} />
        <span class="playmark"><Icon n="play" /></span>
        {pct > 0 && <span class="bar"><i style={{ width: pct + '%' }} /></span>}
      </a>
      <a class="eptext" href={href('i', c.ref)} data-fk={c.ref}>
        <b>{c.index != null && <span class="num">{c.index}</span>}{c.title}{w?.done && <span class="done in"><Icon n="check" /></span>}</b>
        <small>{c.duration ? fmtRun(c.duration) : ''}</small>
        <span class="sum">{c.summary}</span>
      </a>
    </div>
  )
}

// A friend's film or show into a library of our own. The gateway does the work, so the page can be closed.
function SaveTo({ d }: { d: Detail }) {
  const libs = useApi<{ lid: string; name: string; kind: string }[]>('/api/admin/libraries').data?.filter(l => l.kind === (d.kind === 'movie' ? 'movie' : 'show'))
  const [busy, setBusy] = useState(false)
  const save = async (lid?: string | null) => {
    if (busy) return
    setBusy(true)
    try {
      const r = await api<{ queued: number; library: string }>('/api/admin/saves', { method: 'POST', body: { ref: d.ref, ...(lid && { lid }) } })
      toast(r.queued ? `Saving ${r.queued > 1 ? r.queued + ' episodes ' : ''}to ${r.library}. The Sharing page shows how far it is.` : 'You have all of it, or it is being saved already.')
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  return (libs?.length ?? 0) > 1
    ? <Menu plain icon="folder" text="Save to my library" label="Save to my library" value={null} options={libs!.map(l => ({ value: l.lid as string | null, label: l.name }))} onPick={save} />
    : <button class="btn" aria-busy={busy} onClick={() => save()}><Icon n="folder" />Save to my library</button>
}

// "4K, 2 h 32 min, 5.6 GB", with what the file name says of the cut first
const nameOf = (v: NonNullable<Detail['versions']>[number]) => [v.edition && v.edition[0].toUpperCase() + v.edition.slice(1), v.height >= 2000 ? '4K' : v.height ? v.height + 'p' : '', fmtRun(v.duration), v.size ? (v.size / 1e9).toFixed(1) + ' GB' : ''].filter(Boolean).join(', ')

export function ItemPage({ ref0, owner }: { ref0: string; owner?: boolean }) {
  const { data: d, error, reload } = useApi<Detail>('/api/items/' + ref0)
  const [patch, setPatch] = useState<{ later?: boolean; done?: boolean }>({})
  const saving = useRef(0)
  // What came after our own save is newer than the click, and may be a change from another device.
  useEffect(() => { if (!saving.current) setPatch({}) }, [d])
  const [edit, setEdit] = useState<any>(null)
  const [fix, setFix] = useState<any>(null)
  const [findSubs, setFindSubs] = useState<any>(null)
  const [trailer, setTrailer] = useState(false) // YouTube is asked only after the button was pressed
  const openMatch = () => import('./owner/match').then(m => setFix(() => m.ItemMatch), () => toast('Could not load the form. Try again.'))
  const openSubs = () => import('./owner/subs').then(m => setFindSubs(() => m.SubsPanel), () => toast('Could not load the panel. Try again.'))
  const openEdit = () => import('./owner/edit').then(m => setEdit(() => m.ItemEdit), () => toast('Could not load the editor. Try again.'))
  useRestore(!!d?.children || !!d?.related)
  if (!d) return error
    ? <section class="gate"><h1>{error.status === 404 ? 'Not available' : 'Could not load'}</h1><p class="lede">{error.message}</p>
        {error.status === 404 ? <a class="btn primary" href="#/">Go home</a> : <button class="btn primary" onClick={reload}><Icon n="retry" />Try again</button>}</section>
    : <section class="item"><div class="backdrop sk" /><div class="info"><div class="poster sk" /><div class="text"><div class="sk sk-line" /><div class="sk sk-line short" /><div class="sk sk-line big" /><div class="actions"><span class="sk sk-pill" /><span class="sk sk-pill" /></div></div></div></section>

  // A season or episode with no art of its own wears its show's.
  const inherit = (k: 'poster' | 'backdrop') => d.art[k] || [...d.parents ?? []].reverse().find(p => p.art[k])?.art[k]
  const art = { ...d.art, poster: inherit('poster'), backdrop: inherit('backdrop') }
  const later = patch.later ?? d.later
  // The agent marks only the ref it is given, so a show or season is marked through its episodes.
  const whole = d.kind === 'show' || d.kind === 'season'
  const done = patch.done ?? (whole ? d.unwatched === 0 && !!d.children?.length : !!d.watch?.done)
  const music = isMusic(d)
  const target = music ? null : d.kind === 'movie' || d.kind === 'episode' ? d : d.next
  // A film that was seen and is being seen again still has a place to go on from, unless it stands at the end.
  const resume = target?.watch && target.watch.pos > 0 && (!target.watch.done || (target.watch.pos > 5000 && target.watch.pos < (target.watch.duration || target.duration || 0) * 0.9)) ? target.watch : null
  const directors = d.people.filter(p => p.job === 'director').map(p => p.name)
  const cast = d.people.filter(p => p.job === 'actor')
  const loaded = !!(d.children || d.related || d.parents)
  const waits = (d.kind === 'episode' || d.kind === 'season') && !d.parents // the show's art comes with the answer

  // Optimistic: flip at once, undo with a message if the server says no.
  const toggle = (k: 'later' | 'done') => {
    const on = k === 'later' ? !later : !done
    setPatch(p => ({ ...p, [k]: on }))
    const mark = async () => {
      // one watched copy makes the film watched, so to undo that is to undo it for each
      const refs = whole ? await refsOf(d) : on ? [d.ref] : [d.ref, ...(d.versions ?? []).map(v => v.ref).filter(r => r !== d.ref)]
      for (let i = 0; i < refs.length; i += 200) await api('/api/watched', { method: 'POST', body: { refs: refs.slice(i, i + 200), done: on } })
    }
    const req = k === 'later' ? api('/api/later', { method: 'POST', body: { ref: d.ref, on } }) : mark()
    saving.current++
    req.finally(() => { saving.current-- }).then(() => forget(), e => { setPatch(p => ({ ...p, [k]: undefined })); toast(e.message) })
  }
  const season = d.kind === 'episode' ? [...d.parents ?? []].reverse().find(p => p.kind === 'season') : undefined
  const meta = [season && d.index != null ? `Season ${season.index} \u00b7 Episode ${d.index}` : '', d.year, d.duration ? (isTrack(d) ? fmtTime(d.duration) : fmtRun(d.duration)) : '', d.genres.slice(0, 3).join(', '), d.studio, d.height && (d.kind === 'movie' || d.kind === 'episode') ? (d.height >= 2160 ? '4K' : d.height + 'p') : ''].filter(Boolean)

  return (
    <section class={'item' + (art.backdrop || waits ? '' : ' plain') + (music ? ' sq' : '')}>
      <div class="backdrop" style={{ '--h': hue(d.title) }}>{art.backdrop && <img src={img(art.backdrop, 1600)} alt="" decoding="async" />}</div>
      <div class="info">
        <div class="poster"><Art c={{ ...d, art }} kind="poster" w={480} /></div>
        <div class="text">
          {d.parents && d.parents.length > 0 && (
            <p class="crumbs">{d.parents.map((p, i) => <span key={p.ref}>{i > 0 && ' / '}<a href={href('i', p.ref)}>{p.title}</a></span>)}</p>
          )}
          <h1>{d.title}</h1>
          <p class="meta">
            {d.rating && <span class="chip">{d.rating}</span>}
            {meta.map((m, i) => <span key={i}>{m}</span>)}
            {!!d.unwatched && <span>{d.unwatched} unwatched</span>}
          </p>
          {d.tagline && <p class="tagline">{d.tagline}</p>}
          <p class="summary">{d.summary}</p>
          {directors.length > 0 && <p class="muted">Directed by {directors.map((n, i) => <span key={n}>{i > 0 && ', '}<a class="plain" href={href('p', n)}>{n}</a></span>)}</p>}
          {((d.collections?.length ?? 0) > 0 || (d.labels?.length ?? 0) > 0) && (
            <p class="tags">
              {d.collections?.map(c => <a key={'c' + c} class="btn small" href={'#/all?collection=' + encodeURIComponent(c)}>{c}</a>)}
              {d.labels?.map(l => <a key={'l' + l} class="btn small" href={'#/all?label=' + encodeURIComponent(l)}>{l}</a>)}
            </p>
          )}
          <div class="actions">
            {music && <PlayButtons d={d} />}
            {target && (
              <a class="btn primary" data-autofocus href={href('play', target.ref) + (resume ? '?at=' + resume.pos : '')}>
                <Icon n="play" />{resume ? `Resume ${fmtTime(resume.pos)}` : d.kind === 'movie' || d.kind === 'episode' ? 'Play' : `Play ${target.kind === 'episode' && target.index != null ? 'episode ' + target.index : target.title}`}
              </a>
            )}
            {target && resume && <a class="btn" href={href('play', target.ref) + '?at=0'}>From the start</a>}
            {d.trailer && <button class="btn" onClick={() => setTrailer(true)}><Icon n="play" />Trailer</button>}
            {d.versions && <Menu icon="layers" label="Version" text={nameOf(d.versions.find(v => v.ref === d.ref)!)} value={d.ref} options={d.versions.map(v => ({ value: v.ref, label: nameOf(v) }))} onPick={r => go(href('i', r), true)} />}
            {!SHIP && (d.kind === 'movie' || d.kind === 'episode') && <WatchTogether d={d} owner={!!owner} />}
            <button class="btn" aria-pressed={later} onClick={() => toggle('later')}><Icon n={later ? 'laterOn' : 'later'} />{later ? 'On watchlist' : 'Watchlist'}</button>
            {d.download && !isTv() && (
              <a class="btn" href={'/api/download/' + d.ref} download onClick={download}>Download</a>
            )}
            {owner && d.save && !SHIP && <SaveTo d={d} />}
            {(!music || isTrack(d)) && <button class="btn" aria-pressed={done} onClick={() => toggle('done')}><Icon n="check" />{done ? 'Watched' : 'Mark watched'}</button>}
            <AddToPlaylist d={d} />
            <AddToFolder owner={!!owner} refs={d.kind === 'movie' || d.kind === 'show' || d.kind === 'artist' || d.kind === 'album' ? [d.ref] : []} />
            {(d.kind === 'movie' || d.kind === 'show') && !d.from && !SHIP && <WrongMatch d={d} owner={!!owner} />}
            {owner && !d.from && !SHIP && (
              <Menu plain icon="gear" text="Edit" label="Edit" value={null} options={[
                { value: 'edit', label: 'Edit details' },
                ...(d.kind === 'movie' || d.kind === 'show' ? [{ value: 'match', label: 'Fix TMDB match' }] : []),
                ...(d.kind === 'movie' || d.kind === 'episode' ? [{ value: 'subs', label: 'Find subtitles online' }] : []),
                { value: 'art', label: 'Pictures' },
              ] as { value: string | null; label: string }[]}
                onPick={v => {
                  if (v === 'edit') openEdit()
                  else if (v === 'match') openMatch()
                  else if (v === 'subs') openSubs()
                  else import('./owner/artwork').then(m => m.openArtwork(d), () => toast('Could not load the picture panel. Try again.'))
                }} />
            )}
          </div>
        </div>
      </div>
      {trailer && d.trailer && <Trailer id={d.trailer} title={d.title} onClose={() => setTrailer(false)} />}
      {findSubs && (() => { const S = findSubs; return <S d={d} onClose={() => setFindSubs(null)} /> })()}
      {fix && (() => { const M = fix; return <M d={d} onClose={() => setFix(null)} /> })()}
      {edit && (() => { const E = edit; return <E d={d} onClose={() => setEdit(null)} /> })()}
      <div class="below">
        {d.kind === 'artist' && (d.children ? <Strip title="Albums">{d.children.map(c => <CardView key={c.ref} c={c} />)}</Strip> : <SkStrip />)}
        {d.kind === 'album' && (d.children ? <section class="row"><h2>Tracks</h2><div class="pad"><TrackList numbered items={d.children} ctx={{ artist: d.parents?.[0]?.title, album: d.title, art: d.art.poster }} /></div></section> : <SkStrip />)}
        {d.kind === 'show' && (d.children ? <Strip title="Seasons">{d.children.map(c => <CardView key={c.ref} c={c} />)}</Strip> : <SkStrip />)}
        {d.kind === 'season' && (d.children ? <section class="row"><h2>Episodes</h2><div class="eps">{d.children.map(c => <Episode key={c.ref} c={c} />)}</div></section> : <SkStrip wide />)}
        {d.kind === 'episode' && d.next && <Strip title="Up next"><CardView c={d.next} wide /></Strip>}
        {cast.length > 0 && (
          <section class="row"><h2>Cast</h2>
            <div class="strip">{cast.map(p => <a key={p.name} class="person" href={href('p', p.name)} data-fk={'c' + p.name}><Face name={p.name} src={d.faces?.[p.name]} /><b>{p.name}</b><small>{p.role}</small></a>)}</div>
          </section>
        )}
        {d.series && <Strip title={'More from ' + d.series.name}>{d.series.items.map(c => <CardView key={c.ref} c={c} />)}</Strip>}
        {d.related && d.related.length > 0 && <Strip title="More like this">{d.related.map(c => <CardView key={c.ref} c={c} />)}</Strip>}
        {d.faces && !SHIP && <TmdbCredit />}
        {!loaded && error && <p class="lede">{error.message} <button class="btn" onClick={reload}>Try again</button></p>}
      </div>
    </section>
  )
}
