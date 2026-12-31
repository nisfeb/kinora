import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from '../api'
import { isBack } from '../focus'
import { Dialog, Icon, toast } from '../ui'

export const adm = <T,>(path: string, method = 'GET', body?: unknown) => api<T>('/api/admin' + path, { method, body })
export const enc = encodeURIComponent

// A form starts from the row as the ship has it now, not from the list on the page. That list is fetched
// again after a save, and a form opened before the answer came would start from the old row and save it back.
export const fresh = async <T,>(path: string, is: (x: T) => boolean, old: T): Promise<T> => (await adm<T[]>(path).catch(() => [])).find(is) ?? old

export type Lib = { lid: string; name: string; kind: 'movie' | 'show' | 'music'; paths: string[] }
export type Prof = { id: string; name: string; color: string; owner: boolean; pin: boolean; limits: import('./limits').Limits }

// Runs one action. The busy flag is set before the first await, so a tap shows
// its answer at once, and an error is said in words, in a toast and in `err`, and keeps the form open.
export function useAct() {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async (f: () => Promise<unknown>, done?: string) => {
    setBusy(true); setErr('')
    try { await f(); if (done) toast(done); return true }
    catch (e) { toast((e as Error).message); setErr((e as Error).message); return false }
    finally { setBusy(false) }
  }
  return { busy, run, err }
}

// The last error of useAct, kept in the form until the next try.
export const Fail = ({ err }: { err: string }) => (err ? <p class="err" role="alert">{err}</p> : null)

export const Busy = ({ on, children }: { on: boolean; children: ComponentChildren }) => <>{on && <span class="spin" aria-hidden="true" />}{children}</>

// A modal panel. Escape and the remote's Back close it, and focus returns to what opened it.
export function Modal({ label, onClose, children, role, wide }: { label: string; onClose: () => void; children: ComponentChildren; role?: 'alertdialog'; wide?: boolean }) {
  // Read while rendering, before the dialog moves focus into itself.
  const [from] = useState(() => document.activeElement as HTMLElement | null)
  // A list that was drawn again behind the dialog has a new button in the place of the old one, which data-fk finds.
  useEffect(() => () => {
    const k = from?.dataset.fk
    const back = () => (from && document.contains(from) ? from : k ? [...document.querySelectorAll<HTMLElement>('[data-fk]')].find(e => e.dataset.fk === k) : null)?.focus({ preventScroll: true })
    back()
    // a list that is fetched again just after the dialog closes draws its buttons anew, so look once more
    setTimeout(() => { if (document.activeElement === document.body) back() }, 250)
  }, [])
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return // a menu inside the dialog has already taken the key
    const t = e.target as HTMLElement
    const typing = t instanceof HTMLInputElement && /^(text|search|password|number|email|tel|url)$/.test(t.type) || t instanceof HTMLTextAreaElement
    if (e.key === 'Escape' || (!typing && isBack(e))) { e.preventDefault(); e.stopPropagation(); onClose() }
  }
  return (
    <div class="scrim" onKeyDown={key}>
      <Dialog label={label} role={role} class={'dialog sheet' + (wide ? ' wide' : '')}>{children}</Dialog>
    </div>
  )
}

export function Confirm({ title, text, yes, onYes, onNo, busy, wait }: { title: string; text: string; yes: string; onYes: () => void; onNo: () => void; busy?: boolean; wait?: boolean }) {
  return (
    <Modal label={title} role="alertdialog" onClose={onNo}>
      <h2>{title}</h2>
      <p class="muted">{text}</p>
      <div class="row-btns">
        <button type="button" class="btn" data-autofocus onClick={onNo}>Cancel</button>
        <button type="button" class="btn danger" disabled={busy || wait} onClick={onYes}><Busy on={!!busy}>{yes}</Busy></button>
      </div>
    </Modal>
  )
}

// A switch that works with Enter alone: a button, not a checkbox.
export function Switch({ label, on, onChange, help, disabled }: { label: string; on: boolean; onChange: (v: boolean) => void; help?: string; disabled?: boolean }) {
  const id = useRef('h' + Math.random().toString(36).slice(2, 8)).current
  return (
    <div class="field">
      <button type="button" class="switch" role="switch" aria-checked={on} aria-describedby={help ? id : undefined} disabled={disabled} onClick={() => onChange(!on)}>
        <i aria-hidden="true" /><span>{label}</span>
      </button>
      {help && <p class="help" id={id}>{help}</p>}
    </div>
  )
}

export function Field({ label, help, children }: { label: string; help?: string; children: ComponentChildren }) {
  const id = useRef('h' + Math.random().toString(36).slice(2, 8)).current
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (help) box.current?.querySelector('input, textarea')?.setAttribute('aria-describedby', id) })
  return (
    <div class="field" ref={box}>
      <label><span class="lab">{label}</span>{children}</label>
      {help && <span class="help" id={id}>{help}</span>}
    </div>
  )
}

export const Empty = ({ children }: { children: ComponentChildren }) => <p class="muted empty">{children}</p>
export const Head = ({ title, id, children }: { title: string; id: string; children?: ComponentChildren }) => (
  <div class="ohead"><h2 id={id}>{title}</h2><div class="row-btns">{children}</div></div>
)

export const when = (ms: number) => (ms ? new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never')
export const size = (n: number) => (n >= 2 ** 40 ? (n / 2 ** 40).toFixed(1) + ' TiB' : n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GiB' : (n / 2 ** 20).toFixed(0) + ' MiB')

export function Err({ e, retry }: { e: Error; retry: () => void }) {
  return <p class="err" role="alert">{e.message} <button class="btn" onClick={retry}><Icon n="retry" />Try again</button></p>
}
