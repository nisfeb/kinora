// What this browser can play, in the shape of docs/API.md section 4.
const MS: typeof MediaSource | undefined = (window as any).ManagedMediaSource || window.MediaSource

const ok = (type: string) => { try { return !!MS?.isTypeSupported(type) } catch { return false } }
const H264 = [[5.2, '34'], [5.1, '33'], [5, '32'], [4.2, '2a'], [4.1, '29'], [4, '28'], [3.1, '1f']] as const

export function capabilities() {
  const mp4 = (c: string) => ok(`video/mp4; codecs="${c}"`)
  const h264 = H264.find(([, h]) => mp4('avc1.6400' + h))
  return {
    h264: h264 ? h264[0] : false,
    hevc: mp4('hvc1.1.6.L120.90') || mp4('hev1.1.6.L120.90'),
    av1: mp4('av01.0.08M.08'),
    vp9: mp4('vp09.00.10.08'),
    aac: mp4('mp4a.40.2'),
    opus: mp4('opus'),
    ac3: mp4('ac-3'),
    flac: !!document.createElement('audio').canPlayType('audio/flac'),
    maxHeight: Math.min(2160, Math.max(480, Math.round(Math.min(screen.width, screen.height) * (devicePixelRatio || 1)))),
  }
}
