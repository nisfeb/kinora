import { useState } from 'preact/hooks'
import { api, Detail } from './api'
import { toast } from './ui'

// "Wrong film?" on the page of a film or show. The owner fixes the match. Anybody else only tells the owner, and nothing changes.
export function WrongMatch({ d, owner }: { d: Detail; owner: boolean }) {
  const [Panel, setPanel] = useState<any>(null)
  const [sent, setSent] = useState(false)
  const word = d.kind === 'movie' ? 'film' : 'show'
  const press = () => {
    if (owner) return import('./owner/match').then(m => setPanel(() => m.ItemMatch), () => toast('Could not load the form. Try again.'))
    if (sent) return toast('Thanks. The owner will look at it.')
    api('/api/report', { method: 'POST', body: { ref: d.ref } }).then(() => { setSent(true); toast('Thanks. The owner will look at it.') }, e => toast(e.message))
  }
  return (
    <>
      <button class="btn" onClick={press}>{sent ? 'Reported' : `Wrong ${word}?`}</button>
      {Panel && <Panel d={d} onClose={() => setPanel(null)} />}
    </>
  )
}
