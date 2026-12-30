import { useEffect, useState } from 'preact/hooks'

export type Route = { path: string[]; q: URLSearchParams; key: string }

const parse = (): Route => {
  const raw = location.hash.replace(/^#\/?/, '')
  const [p, qs = ''] = raw.split('?')
  let path: string[]
  try { path = p.split('/').filter(Boolean).map(decodeURIComponent) } catch { path = [] }
  // Refs go raw into API paths, so anything but ~ship:id is not a route.
  if (['lib', 'i', 'play'].includes(path[0]) && !/^~[a-z-]+:[\w-]+$/.test(path[1] ?? '')) path = []
  return { path, q: new URLSearchParams(qs), key: raw }
}

export function useRoute() {
  const [r, set] = useState(parse)
  useEffect(() => {
    const f = () => set(parse())
    addEventListener('hashchange', f)
    if (parse().key !== r.key) f() // it changed after the first paint and before anyone listened
    return () => removeEventListener('hashchange', f)
  }, [])
  return r
}

export const href = (...parts: string[]) => '#/' + parts.map(encodeURIComponent).join('/')
export const go = (to: string, replace = false) => {
  if (!replace) { location.hash = to; return }
  const oldURL = location.href
  history.replaceState(null, '', to)
  if (location.href !== oldURL) dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }))
}
