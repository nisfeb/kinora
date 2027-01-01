import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { App } from './app'
import { SHIP } from './api'
import { useRoute } from './route'
import { Dim } from './ui'
import './style.css'

// The screensaver is a page of its own: no sign-in, no profile, no chrome. It takes its chunk again each minute until it has it.
function SaverRoute() {
  const [C, setC] = useState<any>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (C) return
    import('./photos').then(m => setC(() => m.Saver), () => {})
    const t = setTimeout(() => setTries(n => n + 1), 60000)
    return () => clearTimeout(t)
  }, [tries])
  return C ? <C /> : <Dim />
}
function Root() {
  const r = useRoute()
  return r.path[0] === 'saver' && !SHIP ? <SaverRoute /> : <App />
}
render(<Root />, document.getElementById('app')!)
