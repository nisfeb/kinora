import { useEffect, useRef, useState } from 'preact/hooks'
import { api, Card, img } from './api'
import { Photo } from './photolist'
import { Dim } from './ui'

const EACH = 20000, RETRY = 60000

// The screensaver. It has no keys, no chrome and no sound. Two pictures are ever in memory, and the queue holds addresses only.
export function Saver() {
  const [n, setN] = useState(0) // the pictures shown so far: it turns the layers, the corner and the drift
  const [src, setSrc] = useState<[string, string]>(['', ''])
  const [dim, setDim] = useState(true)
  const [time, setTime] = useState('')
  const [cover, setCover] = useState(false) // backdrops fill the screen, photos are whole
  const queue = useRef<string[]>([]), backdrops = useRef(false), shown = useRef(0)

  useEffect(() => {
    let live = true, timer = 0, busy = false
    const fill = async () => {
      if (busy) return
      busy = true
      try {
        let urls: string[] = []
        if (!backdrops.current) urls = (await api<{ items: Photo[] }>('/api/photos?saver=1&sort=random&limit=50')).items.map(p => p.view)
        if (!urls.length) {
          backdrops.current = true
          urls = (await api<{ items: Card[] }>('/api/items?sort=random&limit=40')).items.flatMap(c => c.art.backdrop ? [img(c.art.backdrop, 1280)!] : [])
          if (!urls.length) backdrops.current = false
        }
        queue.current.push(...urls)
      } catch { /* the queue is left as it is, and the next round asks again */ }
      busy = false
    }
    const next = async () => {
      if (queue.current.length < 5) await fill()
      if (!live) return
      const u = queue.current.shift()
      if (!u) { setDim(true); setSrc(['', '']); timer = window.setTimeout(next, RETRY); return }
      // The picture is read before it is shown, and one that fails is passed over at once.
      const im = new Image()
      im.src = u
      const ok = await im.decode().then(() => true, () => false)
      if (!live) return
      if (!ok) { timer = window.setTimeout(next, 1000); return }
      shown.current++
      const k = shown.current
      setCover(backdrops.current); setDim(false)
      setSrc(s => (k % 2 ? [u, s[1]] : [s[0], u]))
      setN(k); setTime(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
      timer = window.setTimeout(next, EACH)
    }
    void next()
    return () => { live = false; clearTimeout(timer) }
  }, [])
  // The layer that left is emptied once it has faded, so that it holds no picture for hours.
  useEffect(() => {
    if (n < 2) return
    const t = setTimeout(() => setSrc(s => (n % 2 ? [s[0], ''] : ['', s[1]])), 4000)
    return () => clearTimeout(t)
  }, [n])
  if (dim) return <Dim />
  return (
    <div class={'saver' + (cover ? ' cover' : '')} aria-hidden="true">
      {[0, 1].map(k => src[k] && <img key={k} class={'saver-img' + (n % 2 === (k === 0 ? 1 : 0) ? ' on' : '') + ` d${n % 4}`} src={src[k]} alt="" draggable={false} />)}
      <span class={'saver-time c' + (n % 4)}>{time}</span>
    </div>
  )
}
