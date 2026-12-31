import './libview.css'
import { Component } from 'preact'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Card, fmtRun, seed } from './api'
import { go, href } from './route'
import type { Pick } from './select'
import { load, save } from './store'
import { Icon, Menu } from './ui'

// How a library is shown: posters of three sizes, or a list. The choice is kept on this device.
// Small is made so that three rows fit on a computer's screen and on a TV (libview.css).
export type View = 'small' | 'medium' | 'large' | 'list'
const KEY = 'kinora.view'
const VIEWS: { value: View; label: string }[] = [
  { value: 'small', label: 'Small posters' }, { value: 'medium', label: 'Medium posters' }, { value: 'large', label: 'Large posters' }, { value: 'list', label: 'List' },
]
const read = (): View => VIEWS.find(v => v.value === load(KEY))?.value ?? 'small'
// every grid follows it, so search and the playlists match the library
const apply = (v: View) => { document.documentElement.dataset.view = v }
apply(read())

export function useView() {
  const [view, set] = useState(read)
  return [view, (v: View) => { save(KEY, v); apply(v); set(v) }] as const
}
// Tells the grid how high the title and the tools are, since CSS cannot know whether they wrapped.
export function useBarHeight() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!, tell = () => el.parentElement!.style.setProperty('--libtop', el.offsetHeight + 'px')
    tell()
    const ro = new ResizeObserver(tell)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return ref
}
export const ViewMenu = ({ view, onPick }: { view: View; onPick: (v: View) => void }) =>
  <Menu label="View" text={'View: ' + VIEWS.find(v => v.value === view)!.label.split(' ')[0]} value={view} options={VIEWS} onPick={onPick} />

const day = (ms?: number) => ms ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : ''
const CELL: Record<string, (c: Card) => string> = {
  year: c => c.year ? String(c.year) : '', rating: c => c.rating ?? '', duration: c => c.duration ? fmtRun(c.duration) : '', added: c => day(c.added),
}

type RowProps = { c: Card; cols: { value: string }[]; pick?: Pick; on: boolean }
class Row extends Component<RowProps> {
  shouldComponentUpdate(n: RowProps) { const p = this.props; return n.c !== p.c || n.cols !== p.cols || n.pick !== p.pick || n.on !== p.on }
  render({ c, cols, pick, on }: RowProps) {
    const open = () => seed('/api/items/' + c.ref, c)
    return (
      <tr onClick={e => {
        if ((e.target as Element).closest('a')) return
        if (pick) e.currentTarget.querySelector('a')!.dispatchEvent(new MouseEvent('click', { cancelable: true, shiftKey: e.shiftKey }))
        else { open(); go(href('i', c.ref)) }
      }}>
        {cols.map(({ value: k }) => k === 'title'
          ? <td key={k}><a href={href('i', c.ref)} data-fk={c.ref} onClick={open} {...pick?.(c, on)}>
              <b>{c.title}</b>{c.from && <small>{c.from}</small>}
              {c.watch?.done && <span class="done in" title="Watched"><Icon n="check" /></span>}
              {!!c.unwatched && !c.watch?.done && <small>{c.unwatched} unwatched</small>}
            </a></td>
          : <td key={k} class={'c-' + k}>{CELL[k](c)}</td>)}
      </tr>
    )
  }
}

export function ListView({ items, sorts, sort, dir, onSort, pick, has }: {
  items: Card[]; sorts: { value: string; label: string }[]; sort: string; dir: string; onSort: (sort: string, dir: string) => void; pick?: Pick; has?: (c: Card) => boolean
}) {
  const cols = useMemo(() => ['title', 'year', 'rating', 'duration', 'added'].flatMap(k => sorts.find(s => s.value === k) ?? []), [sorts.map(s => s.value).join()])
  return (
    <table class={'list by-' + sort}>
      <thead><tr>{cols.map(({ value: k, label }) => (
        <th key={k} class={'c-' + k} scope="col" aria-sort={sort === k ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
          <button type="button" onClick={() => onSort(k, sort === k ? (dir === 'asc' ? 'desc' : 'asc') : '')}>
            {k === 'added' ? 'Added' : label}{sort === k && <Icon n={dir === 'asc' ? 'up' : 'down'} />}
          </button>
        </th>
      ))}</tr></thead>
      <tbody>{items.map(c => <Row key={c.ref} c={c} cols={cols} pick={pick} on={!!has?.(c)} />)}</tbody>
    </table>
  )
}
