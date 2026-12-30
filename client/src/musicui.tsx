// The bar, the queue and the track lists. The engine is in music.ts.
import { useEffect, useState } from 'preact/hooks'
import { api, Card, Detail, fmtTime, img } from './api'
import { cycleRepeat, enqueue, jump, mute, next, playQueue, prev, Q, remove, seek, setVolume, stop, toggle, toggleShuffle, toQ, useMusic, useTime } from './music'
import { href } from './route'
import { Art, Icon, Menu, Modal, Slider, toast } from './ui'

const clock = (secs: number) => (isFinite(secs) ? fmtTime(secs * 1000) : '0:00')
const ic = (n: string, label: string, onClick: () => void, extra = '', on?: boolean) => (
  <button type="button" class={'btn round ' + extra} aria-label={label} title={label} aria-pressed={on} onClick={onClick}><Icon n={n} /></button>
)

function Seek() {
  const t = useTime()
  const max = isFinite(t.dur) ? t.dur : 0
  return (
    <div class="mseek">
      <span class="time">{clock(t.t)}</span>
      <Slider label="Seek" value={Math.min(t.t, max)} max={max} step={5} text={`${clock(t.t)} of ${clock(max)}`} onChange={seek} />
      <span class="time">{clock(max)}</span>
    </div>
  )
}

function Modes() {
  const shuffle = useMusic(s => s.shuffle), repeat = useMusic(s => s.repeat)
  return (
    <>
      {ic('shuffle', shuffle ? 'Shuffle on' : 'Shuffle off', toggleShuffle, '', shuffle)}
      {ic(repeat === 'one' ? 'repeat1' : 'repeat', 'Repeat ' + repeat, cycleRepeat, '', repeat !== 'off')}
    </>
  )
}

function Queue({ onClose }: { onClose: () => void }) {
  const q = useMusic(s => s.q), i = useMusic(s => s.i)
  return (
    <Modal label="Queue" onClose={onClose}>
      <h2>Queue</h2>
      <div class="mq-modes"><Modes /></div>
      <ol class="mq">
        {q.map((e, k) => (
          <li key={e.uid} aria-current={k === i ? 'true' : undefined}>
            <button type="button" class="mq-go" onClick={() => jump(k)}><b>{e.title}</b><small>{[e.artist, e.album].filter(Boolean).join(' \u00b7 ')}</small></button>
            <button type="button" class="btn round small" aria-label={'Remove ' + e.title} onClick={() => remove(e)}><Icon n="close" /></button>
          </li>
        ))}
      </ol>
      <button type="button" class="btn" onClick={() => { onClose(); void stop() }}>Clear queue and close player</button>
      <button type="button" class="btn" data-autofocus onClick={onClose}>Close</button>
    </Modal>
  )
}

export function Bar() {
  const e = useMusic(s => s.q[s.i]), playing = useMusic(s => s.playing), busy = useMusic(s => s.busy)
  const vol = useMusic(s => s.vol), muted = useMusic(s => s.muted)
  const shuffle = useMusic(s => s.shuffle), repeat = useMusic(s => s.repeat)
  const [queue, setQueue] = useState(false)
  useEffect(() => {
    document.documentElement.toggleAttribute('data-bar', !!e)
    if (!e) setQueue(false) // or it would open by itself with the next queue
    return () => document.documentElement.removeAttribute('data-bar')
  }, [!!e])
  if (!e) return null
  return (
    <>
    <div class="mbar" data-dock role="region" aria-label="Music player">
      <a class="mnow" href={href('i', e.ref)} aria-label={`Now playing ${e.title}${e.artist ? ' by ' + e.artist : ''}. Open the track.`}>
        <span class="mart">{e.art ? <img src={img(e.art, 96)} alt="" /> : <Icon n="audio" />}</span>
        <span class="mt"><b>{e.title}</b><small>{[e.artist, e.from].filter(Boolean).join(' \u00b7 ')}</small></span>
      </a>
      <div class="mctl">
        <span class="mdesk">{ic('shuffle', shuffle ? 'Shuffle on' : 'Shuffle off', toggleShuffle, '', shuffle)}</span>
        {ic('prev', 'Previous track', prev)}
        <button type="button" class="btn big round" aria-label={playing ? 'Pause' : 'Play'} aria-busy={busy} onClick={toggle}>
          {busy && !playing ? <span class="spin" /> : <Icon n={playing ? 'pause' : 'play'} />}
        </button>
        {ic('next', 'Next track', next)}
        <span class="mdesk">{ic(repeat === 'one' ? 'repeat1' : 'repeat', 'Repeat ' + repeat, cycleRepeat, '', repeat !== 'off')}</span>
      </div>
      <Seek />
      <div class="mvol">
        {ic(muted || !vol ? 'mute' : 'volume', muted ? 'Unmute' : 'Mute', mute)}
        <Slider class="vol" label="Volume" value={muted ? 0 : vol} max={1} step={0.1} text={Math.round((muted ? 0 : vol) * 100) + '%'} live onChange={setVolume} />
      </div>
      {ic('queue', 'Queue', () => setQueue(true))}
      <span class="mdesk">{ic('close', 'Close player', () => { void stop() })}</span>
    </div>
    {queue && <Queue onClose={() => setQueue(false)} />}
    </>
  )
}

// ---- queues from pages ----
// The tracks of a track, an album or an artist, in order.
export async function tracksOf(d: Detail): Promise<Q[]> {
  if (d.kind !== 'track' && !d.children) d = await api<Detail>('/api/items/' + d.ref) // the page is still loading
  const artist = d.kind === 'artist' ? d : d.parents?.find(p => p.kind === 'artist')
  const album = d.kind === 'album' ? d : d.parents?.find(p => p.kind === 'album')
  const ctx = { artist: artist?.title, album: album?.title, art: album?.art.poster ?? artist?.art.poster }
  if (d.kind === 'track') return [toQ(d, ctx)]
  if (d.kind === 'album') return (d.children ?? []).map(c => toQ(c, ctx))
  const albums = await Promise.all((d.children ?? []).map(a => api<Detail>('/api/items/' + a.ref)))
  return albums.flatMap(a => (a.children ?? []).map(c => toQ(c, { artist: d.title, album: a.title, art: a.art.poster })))
}

export function PlayButtons({ d }: { d: Detail }) {
  const [busy, setBusy] = useState(false)
  const run = (f: (q: Q[]) => void) => { setBusy(true); tracksOf(d).then(f).catch((e: Error) => toast(e.message)).finally(() => setBusy(false)) }
  const many = d.kind !== 'track'
  return (
    <>
      <button type="button" class="btn primary" data-autofocus disabled={busy} onClick={() => run(q => playQueue(q, 0, false))}><Icon n="play" />Play</button>
      {many && <button type="button" class="btn" disabled={busy} onClick={() => run(q => playQueue(q, undefined, true))}><Icon n="shuffle" />Shuffle</button>}
      {d.kind !== 'artist' && <button type="button" class="btn" disabled={busy} onClick={() => run(q => enqueue(q, true))}>Play next</button>}
      {d.kind !== 'artist' && <button type="button" class="btn" disabled={busy} onClick={() => run(q => enqueue(q, false))}>Add to queue</button>}
    </>
  )
}

// A row of tracks. A press queues the whole list from that track.
export function TrackList({ items, ctx, numbered }: { items: Card[]; ctx?: Partial<Q>; numbered?: boolean }) {
  const qs = items.map(c => toQ(c, ctx))
  return (
    <ol class="trks">
      {items.map((c, k) => (
        <li key={c.ref} class="trk">
          <button type="button" class="trk-go" data-fk={c.ref} aria-label={'Play ' + c.title} onClick={() => playQueue(qs, k, false)}>
            <span class="num">{numbered ? (c.index ?? k + 1) : <Icon n="play" />}</span>
            <span class="trk-t"><b>{c.title}</b>{!numbered && <small>{[qs[k].artist, c.from].filter(Boolean).join(' \u00b7 ')}</small>}</span>
            <span class="trk-d">{c.duration ? clock(c.duration / 1000) : ''}</span>
          </button>
          <Menu icon="queue" label={'Queue ' + c.title} value={null} options={[{ value: 'next', label: 'Play next' }, { value: 'add', label: 'Add to queue' }]}
            onPick={v => enqueue([qs[k]], v === 'next')} />
        </li>
      ))}
    </ol>
  )
}
