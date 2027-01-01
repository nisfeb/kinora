import './trailer.css'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Modal } from './ui'

// YouTube's privacy host. It is asked only when the viewer presses Trailer, since it tells Google about them.
const HOST = 'https://www.youtube-nocookie.com'
const KEY = /^[\w-]{11}$/

// The frame is never given the focus or the pointer, so that Back and OK stay with our page, which cannot hear keys
// inside a frame of another site. The player is driven with its postMessage API (the state events are 0 ended, 1 playing, 2 paused).
export function Trailer({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [state, setState] = useState(1) // autoplay: it is taken to play until the player says otherwise
  const [failed, setFailed] = useState(false)
  const send = (func: string) => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), HOST)
  const playing = state === 1 || state === 3
  const toggle = () => send(playing ? 'pauseVideo' : 'playVideo')
  const close = () => { send('stopVideo'); onClose() }
  const later = useRef({ toggle, close })
  later.current = { toggle, close }
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      if (e.origin !== HOST || e.source !== frame.current?.contentWindow || typeof e.data !== 'string') return
      let m: any
      try { m = JSON.parse(e.data) } catch { return }
      const s = m?.event === 'onStateChange' ? m.info : m?.event === 'infoDelivery' ? m.info?.playerState : undefined
      if (Number.isInteger(s)) { setState(s); if (s === 0) onClose() } // at the end it closes
      if (m?.event === 'onError') setFailed(true)
    }
    const key = (e: KeyboardEvent) => {
      const k = e.key
      if (k === 'MediaPlayPause' || k === 'MediaPlay' || k === 'MediaPause') { e.preventDefault(); later.current.toggle() }
      else if (k === 'MediaStop') { e.preventDefault(); later.current.close() }
    }
    addEventListener('message', heard)
    addEventListener('keydown', key)
    return () => { removeEventListener('message', heard); removeEventListener('keydown', key) }
  }, [])
  if (!KEY.test(id)) return null
  // `listening` asks the player for its events. The frame is told again until it answers, since it may not be ready at load.
  const listen = () => {
    const w = frame.current?.contentWindow
    for (const ms of [0, 500, 1500]) setTimeout(() => w?.postMessage(JSON.stringify({ event: 'listening', id: 'kinora', channel: 'widget' }), HOST), ms)
  }
  const src = `${HOST}/embed/${id}?enablejsapi=1&autoplay=1&controls=0&disablekb=1&fs=0&rel=0&playsinline=1&iv_load_policy=3&origin=${encodeURIComponent(location.origin)}`
  return (
    <Modal label={'Trailer of ' + title} class="dialog trailer" onClose={close}>
      <div class="screen" onClick={toggle}>
        {/* referrerpolicy: the page sends none, and YouTube refuses a frame with no origin (error 153) */}
        <iframe ref={frame} src={src} title={'Trailer of ' + title} tabIndex={-1} onLoad={listen}
          sandbox="allow-scripts allow-same-origin allow-presentation" referrerpolicy="strict-origin-when-cross-origin"
          allow="autoplay; encrypted-media; picture-in-picture" />
      </div>
      {failed && <p class="muted" role="status">YouTube does not play this trailer here.</p>}
      <div class="actions">
        <button class="btn primary" data-autofocus onClick={toggle} aria-pressed={playing}><Icon n={playing ? 'pause' : 'play'} />{playing ? 'Pause' : 'Play'}</button>
        <button class="btn" onClick={close}><Icon n="close" />Close</button>
      </div>
    </Modal>
  )
}
