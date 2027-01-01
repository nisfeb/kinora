import './select.css'
import type { JSX } from 'preact'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { api, Card, Items, SHIP } from './api'
import { focusEl, isBack } from './focus'
import { AddToFolder, OnFiled } from './folders'
import { Icon, toast } from './ui'

// Select mode: the owner picks several titles and does one thing with all of them.
// The cards stay the same links. In select mode they are checkboxes, so a tap picks and does not open.
export type Pick = (c: Card, checked: boolean) => JSX.HTMLAttributes<HTMLAnchorElement>
// what a folder can hold
export const canPick = (c: Card) => c.kind === 'movie' || c.kind === 'show' || c.kind === 'artist' || c.kind === 'album'
const MAX = 5000 // the routes take no more titles in one request, and a folder holds no more
const count = (n: number) => n.toLocaleString()

// `items` are the titles on the page and `total` is how many match, once that is known. `base` is the query that lists them, and without one `items` is all there is.
// `filter` names what is listed, without the order.
export function useSelection({ owner, items, total, base, filter }: { owner: boolean; items: Card[]; total?: number; base?: string; filter: string }) {
  const [active, setActive] = useState(false)
  const [picked, setPicked] = useState<Map<string, { c: Card; filter: string }>>(new Map())
  const [busy, setBusy] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>({}) // by folder, how a filing failed
  const last = useRef('') // where a range starts
  const job = useRef(0)
  const filing = useRef(0)
  const stop = () => { job.current++; setBusy(false) }
  // An answer for a filter that is gone must not pick anything.
  useEffect(() => stop, [filter])
  const on = active && owner && !SHIP

  const put = (cards: Card[], to: boolean) => {
    const next = new Map(picked)
    for (const c of cards) to ? next.set(c.ref, { c, filter }) : next.delete(c.ref)
    if (to && next.size > MAX) return toast(`At most ${count(MAX)} titles can be selected at once. Nothing was added to the selection.`)
    setPicked(next)
  }
  const flip = (c: Card, range: boolean) => {
    const a = range ? items.findIndex(x => x.ref === last.current) : -1, b = items.findIndex(x => x.ref === c.ref)
    // a range does what was done to the title that it starts at
    if (a >= 0 && b >= 0) put(items.slice(Math.min(a, b), Math.max(a, b) + 1), picked.has(last.current))
    else put([c], !picked.has(c.ref))
    last.current = c.ref
  }
  // The same function for as long as select mode is on, so that a card is drawn again only when it is picked or dropped.
  const now = useRef(flip)
  now.current = flip
  const pick = useCallback<Pick>((c, checked) => ({
    role: 'checkbox', 'aria-checked': checked, draggable: false,
    onClick: e => { e.preventDefault(); now.current(c, e.shiftKey) },
    onKeyDown: e => { if (e.key === ' ') { e.preventDefault(); now.current(c, e.shiftKey) } },
  }), [])

  // Reads every page, since most of what matches is not loaded. All of it is picked or nothing is.
  const all = async () => {
    if (!base) return put(items, true)
    if (busy) return
    const id = ++job.current
    setBusy(true)
    try {
      for (let tries = 0; tries < 3; tries++) {
        const got = new Map<string, Card>()
        let n = 0, sum = -1
        while (sum < 0 || n < sum) {
          const d = await api<Items>(`${base}&offset=${n}&limit=200`)
          if (id !== job.current) return
          if (d.total > MAX) return toast(`${count(d.total)} titles match, and at most ${count(MAX)} can be selected at once. Use a filter first.`)
          if (!d.items.length || (sum >= 0 && d.total !== sum)) break
          sum = d.total; n += d.items.length
          for (const c of d.items) got.set(c.ref, c)
        }
        if (got.size && got.size === sum) return add.current([...got.values()])
      }
      toast('The list changed while it was read. Nothing was added to the selection. Try again.')
    } catch (e) { if (id === job.current) toast((e as Error).message + ' Nothing was added to the selection.') }
    finally { if (id === job.current) setBusy(false) }
  }
  const add = useRef((_: Card[]) => {})
  add.current = cards => put(cards, true) // with what was picked meanwhile

  // A filing that failed may have been done in part, or wholly when the answer was lost. The folder itself says what is in it.
  // Those titles leave the selection and the others stay, so what is selected is what is still to do. Titles that have gone leave it too, and the bar names them.
  const filed: OnFiled = async (f, err, gone = []) => {
    const say = (m: string) => setNotes(n => { const { [f.fid]: _, ...rest } = n; return m ? { ...rest, [f.fid]: `${f.name}: ${m}` } : rest })
    const drop = (refs: Set<string>) => setPicked(p => new Map([...p].filter(([r]) => !refs.has(r))))
    const id = ++filing.current
    const lost = new Set(gone), had = [...picked.keys()].filter(r => !lost.has(r)), names = gone.map(r => picked.get(r)?.c.title ?? r)
    if (lost.size) drop(lost)
    const out = !lost.size ? '' : `${count(lost.size)} ${lost.size === 1 ? 'title is' : 'titles are'} gone and no longer selected: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${count(names.length - 5)} more` : ''}.`
    if (!err || !had.length) return say(out) // a refusal of titles that are all gone says no more than that
    const what = out ? err + ' ' + out : err
    say(what)
    try {
      const inside = new Set((await api<{ folders: Record<string, { items: string[] }> }>('/api/admin/access')).folders[f.fid]?.items), done = had.filter(r => inside.has(r)).length
      if (id !== filing.current) return // cleared, or filed again since
      if (!done) return
      drop(inside)
      say(`${what} ${count(done)} of the ${count(had.length)} selected ${done === 1 ? 'is' : 'are'} in the folder and no longer selected.`)
    } catch { if (id === filing.current) say(what + ' Could not look what is in the folder, so all of them are still selected.') }
  }

  const here = new Set(items.map(c => c.ref))
  const away = [...picked].filter(([r]) => !here.has(r)), old = away.filter(([, p]) => p.filter !== filter).length
  return {
    on, pick: on ? pick : undefined, has: (c: Card) => on && picked.has(c.ref), busy, all, total, old, rest: away.length - old, whole: items.length >= (total ?? 0), search: !base,
    cards: [...picked.values()].map(p => p.c), last,
    // with the other copies of each film, which the list shows as one card: a tag that hides a film must be on all of them
    every: [...picked.values()].flatMap(({ c }) => [c, ...(c.copies ?? []).map(ref => ({ ...c, ref, id: ref.split(':')[1] }))]), filed,
    notes: Object.values(notes), hush: () => { filing.current++; setNotes({}) },
    clear: () => { stop(); filing.current++; setPicked(new Map()); setNotes({}) },
    toggle: () => { stop(); filing.current++; setPicked(new Map()); setNotes({}); last.current = ''; setActive(!active) },
  }
}
type Selection = ReturnType<typeof useSelection>

export const SelectButton = ({ sel }: { sel: Selection }) => <button class="btn selbtn" aria-pressed={sel.on} onClick={sel.toggle}>Select</button>

// Tags for the selected titles. The tools are their own chunk, like the folder tools. The dialog keeps the titles it was opened with.
function TagTitles({ cards }: { cards: Card[] }) {
  const [t, set] = useState<typeof import('./owner/edit') | null>(null)
  const [open, setOpen] = useState<Card[] | null>(null)
  const close = () => { setOpen(null); setTimeout(() => { const b = document.querySelector<HTMLElement>('[data-fk="tagtitles"]'); if (b) focusEl(b) }) }
  if (!cards.length && !open) return null
  return (
    <>
      <button class="btn" data-fk="tagtitles" onClick={() => import('./owner/edit').then(m => { set(m); setOpen(cards) }, () => toast('Could not load the tag tools. Try again.'))}>Tag</button>
      {t && open && <t.BulkTags cards={open} onClose={close} onDone={close} />}
    </>
  )
}

// The count and the actions. It comes before the titles in the page, so Tab and a screen reader need not pass them all.
export function SelectBar({ sel }: { sel: Selection }) {
  const box = useRef<HTMLDivElement>(null)
  const { cards, old, rest, total } = sel
  const leave = () => {
    const inside = box.current?.contains(document.activeElement), k = sel.last.current
    sel.toggle()
    const el = inside && ((k && document.querySelector<HTMLElement>(`[data-fk="${CSS.escape(k)}"]`)) || document.querySelector<HTMLElement>('.selbtn'))
    if (el) focusEl(el)
  }
  const first = () => { const b = box.current?.querySelector<HTMLElement>('.selacts .btn'); if (b) focusEl(b) }
  const now = useRef(leave)
  now.current = leave
  useLayoutEffect(() => {
    const el = box.current!, root = document.documentElement
    const ro = new ResizeObserver(() => root.style.setProperty('--sel', el.offsetHeight + 'px'))
    ro.observe(el)
    // Back and Escape go from the titles to the buttons, and from the buttons out of select mode. A menu or a dialog takes its own.
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (!(e.key === 'Escape' || (isBack(e) && !(e.key === 'Backspace' && t instanceof HTMLInputElement))) || document.querySelector('[data-trap]')) return
      e.preventDefault(); e.stopPropagation()
      if (el.contains(t)) now.current(); else el.querySelector<HTMLElement>('button')!.focus({ preventScroll: true })
    }
    addEventListener('keydown', key, true)
    return () => { ro.disconnect(); root.style.removeProperty('--sel'); removeEventListener('keydown', key, true) }
  }, [])
  return (
    <div class="selbar" ref={box} data-dock role="region" aria-label="Selected titles">
      <p class="selnum" role="status">
        <b>{count(cards.length)} selected</b>
        {total !== undefined && old > 0 && <span> {count(old)} from an earlier {sel.search ? 'search' : 'filter'}, not shown here.</span>}
        {total !== undefined && rest > 0 && <span> {count(rest)} {sel.whole ? 'no longer in this list.' : 'further down, not loaded yet.'}</span>}
      </p>
      <div class="selacts">
        <button class="btn" aria-busy={sel.busy} onClick={sel.all}>{sel.busy && <span class="spin" aria-hidden="true" />}Select all{total ? ' ' + count(total) : ''}</button>
        <button class="btn" onClick={sel.clear}>Clear</button>
        <AddToFolder owner refs={sel.every.map(c => c.ref)} onResult={sel.filed}
          onClosed={() => { if (!cards.length) setTimeout(first) }} /> {/* its button goes with the last title, and the focus with it */}
        <TagTitles cards={sel.every} />
        <button class="btn" onClick={leave}><Icon n="close" />Done</button>
      </div>
      <div class="selnotes" role="status">
        {sel.notes.map(n => <p key={n}>{n}</p>)}
        {sel.notes.length > 0 && <button class="btn" onClick={() => { sel.hush(); first() }}>Hide this</button>}
      </div>
      <p class="selhint">Back or Escape goes to these buttons, and from them out of select mode.</p>
    </div>
  )
}
