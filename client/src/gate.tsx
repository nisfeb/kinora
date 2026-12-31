import { stop } from './music'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api, ApiError, Me } from './api'
import { focusFirst, isBack } from './focus'
import { Avatar, Icon, toast } from './ui'

// The projector, as in public/icon.svg but without its tile: the page is as dark.
export const Brand = () => (
  <span class="brand"><svg viewBox="12 11 40 42" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M19 32L40 20.5V43.5Z" fill="currentColor" fill-opacity=".16" stroke="none" /><path d="M19 32L39.5 20.8M19 32L39.5 43.2M46.5 17V47" /><circle cx="19" cy="32" r="4.4" fill="currentColor" stroke="none" />
  </svg>Kinora</span>
)

const NOTICE: Record<string, [string, string]> = {
  'ship-down': ['The ship is not answering', 'Kinora cannot reach its Urbit ship. It may still be starting up. Try again in a minute.'],
  offline: ['No connection', 'Kinora cannot reach its server. Check your connection. It tries again by itself.'],
  'no-blob': ['This ship cannot stream yet', 'Kinora needs the Vere build with blob wire. Ask the owner to check the install.'],
  load: ['The player did not load', 'Check the connection and try again.'],
  'no-agent': ['Kinora is not installed on this ship', 'The %kinora app is missing or not running. Ask the owner to install the desk.'],
}

export function Notice({ state, retry }: { state: string; retry: () => void }) {
  const [t, d] = NOTICE[state] || ['Something is wrong', 'Try again in a moment.']
  useEffect(() => focusFirst(document.body), [])
  return (
    <main class="gate"><Brand />
      <h1>{t}</h1><p class="lede">{d}</p>
      <button class="btn primary" data-autofocus onClick={retry}><Icon n="retry" />Try again</button>
    </main>
  )
}

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.')

export function SignIn({ me, done }: { me: Me; done: () => void }) {
  const [mode, setMode] = useState<'pair' | 'owner'>('pair')
  const [name, setName] = useState('This device')
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [pair, setPair] = useState<{ code: string; poll: string } | null>(null)

  useEffect(() => {
    if (!pair) return
    let live = true
    const t = setInterval(async () => {
      try {
        const r = await api<{ state: string }>('/api/pair/' + pair.poll)
        if (!live) return
        if (r.state === 'ok') done()
        else if (r.state === 'gone') { setPair(null); setErr('That code expired. Get a new one.') }
      } catch { /* keep trying, the network may blink */ }
    }, 2000)
    return () => { live = false; clearInterval(t) }
  }, [pair])

  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr('')
    try { await f() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const owner = (e: Event) => { e.preventDefault(); run(async () => { await api('/api/login', { method: 'POST', body: { code: code.trim(), name: name.trim() || 'This device' } }); setCode(''); done() }) }
  const start = (e: Event) => { e.preventDefault(); run(async () => setPair(await api('/api/pair', { method: 'POST', body: { name: name.trim() || 'This device' } }))) }

  return (
    <main class="gate"><Brand />
      <h1>{me.ship}</h1>
      <p class="lede">Sign in to watch.</p>
      <div class="seg" role="tablist">
        <button role="tab" aria-selected={mode === 'pair'} class="btn" onClick={() => { setMode('pair'); setErr('') }}>Pair this device</button>
        <button role="tab" aria-selected={mode === 'owner'} class="btn" onClick={() => { setMode('owner'); setErr(''); setPair(null) }}>I am the owner</button>
      </div>
      {mode === 'owner' ? (
        <form key="owner" class="stack" onSubmit={owner}>
          <label>Access code<input type="password" autocomplete="off" autocapitalize="off" spellcheck={false} value={code} onInput={e => setCode(e.currentTarget.value)} placeholder="the +code of your ship" required /></label>
          <label>Name this device<input value={name} onInput={e => setName(e.currentTarget.value)} maxLength={40} /></label>
          <button class="btn primary" disabled={busy || !code.trim()}>{busy ? 'Checking' : 'Sign in'}</button>
        </form>
      ) : pair ? (
        <div class="stack pairing" aria-live="polite">
          <p>Ask the owner to approve this code in Kinora.</p>
          <output class="paircode">{pair.code}</output>
          <p class="muted"><span class="spin" /> Waiting for approval</p>
        </div>
      ) : (
        <form key="pair" class="stack" onSubmit={start}>
          <label>Name this device<input value={name} onInput={e => setName(e.currentTarget.value)} maxLength={40} /></label>
          <button class="btn primary" disabled={busy}>{busy ? 'One moment' : 'Get a pairing code'}</button>
        </form>
      )}
      <p class="err" role="alert">{err}</p>
    </main>
  )
}

function PinPad({ name, onSubmit, onCancel, err, busy }: { name: string; onSubmit: (p: string) => void; onCancel: () => void; err: string; busy: boolean }) {
  const [pin, setPin] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const typed = useRef(false) // the last key was a digit from the keyboard
  useEffect(() => { box.current?.querySelector<HTMLElement>('button')?.focus() }, [])
  useEffect(() => { if (err) setPin('') }, [err])
  const add = (d: string) => setPin(p => (p.length < 8 ? p + d : p))
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && typed.current && pin.length >= 4 && !busy) { e.preventDefault(); return onSubmit(pin) }
    typed.current = /^\d$/.test(e.key) || (typed.current && e.key === 'Backspace')
    if (/^\d$/.test(e.key)) { add(e.key); e.preventDefault() }
    else if (e.key === 'Backspace') { setPin(p => p.slice(0, -1)); e.preventDefault() }
    else if (e.key === 'Escape' || isBack(e)) { e.preventDefault(); onCancel() }
  }
  return (
    <div class="scrim" onKeyDown={key}>
      <div class="dialog" role="dialog" aria-modal="true" aria-label={'PIN for ' + name} data-trap ref={box}>
        <h2>PIN for {name}</h2>
        <div class="dots" aria-label={pin.length + ' digits entered'}>{[...Array(Math.max(4, pin.length))].map((_, i) => <i key={i} class={i < pin.length ? 'on' : ''} />)}</div>
        <div class="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button class="btn" key={d} onClick={() => add(d)}>{d}</button>)}
          <button class="btn" aria-label="Delete" onClick={() => setPin(p => p.slice(0, -1))}><Icon n="back" /></button>
          <button class="btn" onClick={() => add('0')}>0</button>
          <button class="btn primary" aria-label="Enter" disabled={pin.length < 4 || busy} onClick={() => onSubmit(pin)}><Icon n="check" /></button>
        </div>
        <p class="err" role="alert">{err}</p>
        <button class="btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

export function Picker({ me, done, cancel }: { me: Me; done: () => void; cancel?: () => void }) {
  const [ask, setAsk] = useState<NonNullable<Me['profiles']>[number] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!ask) focusFirst(document.body) }, [ask])
  const signOut = () => stop().then(() => api('/api/logout', { method: 'POST' })).then(done, e => toast('You are still signed in. ' + e.message))
  const pick = async (p: NonNullable<typeof ask>, pin?: string) => {
    const id = p.id
    setBusy(true); setErr('')
    try { await stop(); await api('/api/profile', { method: 'POST', body: pin ? { id, pin } : { id } }); done() }
    // it may have got its PIN after this list was made
    catch (e) { setErr(errText(e)); if ((e as ApiError).code === 'pin') setAsk(p) } finally { setBusy(false) }
  }
  return (
    <main class="gate wide"><Brand />
      <h1>Who is watching?</h1>
      <div class="profiles">
        {me.profiles?.map((p, i) => (
          <button key={p.id} class="profile" data-autofocus={i === 0 || undefined} onClick={() => (p.pin ? (setErr(''), setAsk(p)) : pick(p))}>
            <Avatar name={p.name} color={p.color} /><span>{p.name}</span>{p.pin && <small>PIN</small>}
          </button>
        ))}
      </div>
      {!me.profiles?.length && <p class="lede">No profiles are available on this device.</p>}
      {!ask && <p class="err" role="alert">{err}</p>}
      {cancel ? <button class="btn" onClick={cancel}>Cancel</button> : <button class="btn" onClick={signOut}>Sign out</button>}
      {ask && <PinPad name={ask.name} err={err} busy={busy} onCancel={() => setAsk(null)} onSubmit={p => pick(ask, p)} />}
    </main>
  )
}
