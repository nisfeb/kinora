import { useEffect, useState } from 'preact/hooks'
import { api, Card, SHIP } from '../api'
import { Icon, Menu } from '../ui'
import { Field, Lib, Switch, when } from './common'
import { FolderPick } from './foldertools'

// The limits of docs/API.md section 1. One form serves a profile and a share.
export type Limits = {
  libs: string[] | null; items: string[]; age: number | null; unrated: boolean; allow: string[]; block: string[]
  downloads: boolean; height: number | null; streams: number | null; until: number | null
  folders: string[] // granted folders, with the ones inside. Only the gateway keeps them.
}
export const NO_LIMITS: Limits = { libs: [], items: [], age: null, unrated: false, allow: [], block: [], downloads: false, height: null, streams: null, until: null, folders: [] }
export const everything: Limits = { ...NO_LIMITS, libs: null }

const DAY = 86400000
const HEIGHTS = [null, 480, 720, 1080, 2160]
const ENDS = [
  { value: 'never', label: 'Never' }, { value: 'day', label: 'In 1 day' }, { value: 'week', label: 'In 1 week' },
  { value: 'month', label: 'In 30 days' }, { value: 'year', label: 'In 1 year' },
]
const span = { day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY }

export const words = (s: string) => [...new Set(s.split(',').map(x => x.trim()).filter(Boolean))]

export function Labels({ label, help, value, onChange }: { label: string; help: string; value: string[]; onChange: (v: string[]) => void }) {
  const [t, setT] = useState(value.join(', '))
  return <Field label={label} help={help}><input value={t} maxLength={10000} placeholder="for example: horror, gore" autocomplete="off" onInput={e => { setT(e.currentTarget.value); onChange(words(e.currentTarget.value)) }} /></Field>
}

// What is typed stays in the field. A number that is not allowed is not taken over, and the form refuses it.
function Num({ value, onChange, ...at }: { value: number | null; onChange: (n: number | null) => void; min: number; max: number; required?: boolean; placeholder?: string }) {
  const [t, setT] = useState(value == null ? '' : String(value))
  return <input type="number" step={1} inputMode="numeric" {...at} value={t}
    onInput={e => { const i = e.currentTarget; setT(i.value); if (i.validity.valid) onChange(i.value ? i.valueAsNumber : null) }} />
}

// Single titles are picked by searching the owner's catalog.
function Titles({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Card[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!q.trim()) return setHits([])
    const ac = new AbortController()
    const t = setTimeout(() => api<{ items: Card[] }>('/api/search?q=' + encodeURIComponent(q), { signal: ac.signal }).then(r => setHits(r.items.filter(c => !c.from).slice(0, 8)), () => {}), 200)
    return () => { clearTimeout(t); ac.abort() }
  }, [q])
  useEffect(() => { for (const r of value) api<Card>('/api/items/' + r).then(c => setNames(n => ({ ...n, [r]: c.title })), () => {}) }, [])
  const add = (c: Card) => { setNames(n => ({ ...n, [c.ref]: c.title })); onChange([...new Set([...value, c.ref])]) }
  return (
    <fieldset class="field">
      <legend class="lab">Single titles</legend>
      <p class="help" id="titles-help">Share these films, shows or music even when their library is not chosen above. A show brings its episodes. An album or an artist brings its tracks.</p>
      {value.length > 0 && (
        <ul class="chips" aria-label="Chosen titles">
          {value.map(r => <li key={r}><span>{names[r] || r.split(':')[1]}</span><button type="button" class="x" aria-label={'Remove ' + (names[r] || r)} onClick={() => onChange(value.filter(v => v !== r))}><Icon n="close" /></button></li>)}
        </ul>
      )}
      <input type="search" aria-label="Find a title to add" aria-describedby="titles-help" placeholder="Find a title to add" value={q} autocomplete="off" onInput={e => setQ(e.currentTarget.value)} />
      {hits.length > 0 && (
        <ul class="picks" aria-label="Matching titles">
          {hits.map(c => <li key={c.ref}><button type="button" class="btn" disabled={value.includes(c.ref)} onClick={() => add(c)}><Icon n="check" />{c.title}{c.year ? ` (${c.year})` : ''}</button></li>)}
        </ul>
      )}
    </fieldset>
  )
}

export function LimitsForm({ value: v, onChange, libs, share }: { value: Limits; onChange: (l: Limits) => void; libs: { ref: string; name: string }[]; share?: boolean }) {
  const set = (p: Partial<Limits>) => onChange({ ...v, ...p })
  const [ends, setEnds] = useState<string>(v.until ? 'keep' : 'never')
  const pickEnd = (k: string) => { setEnds(k); if (k === 'never') set({ until: null }); else if (k in span) set({ until: Date.now() + span[k as keyof typeof span] }) }
  const endOpts = v.until && ends === 'keep' ? [{ value: 'keep', label: 'Ends ' + new Date(v.until).toLocaleDateString() }, ...ENDS] : ENDS
  return (
    <div class="limits" role="group" aria-label="What this person may see and do">
      <Switch label="Every library" on={v.libs === null} onChange={on => set({ libs: on ? null : [] })}
        help="On: all libraries, including ones you add later. Off: only the libraries you switch on below." />
      {v.libs !== null && (
        <div class="sub" role="group" aria-label="Libraries">
          {libs.map(l => <Switch key={l.ref} label={l.name} on={v.libs!.includes(l.ref)} onChange={on => set({ libs: on ? [...v.libs!, l.ref] : v.libs!.filter(x => x !== l.ref) })} />)}
          {!libs.length && <p class="help">There are no libraries yet.</p>}
        </div>
      )}
      {!SHIP && <FolderPick value={v.folders ?? []} onChange={folders => set({ folders })} label="Folders they may see" />}
      {share && <Titles value={v.items} onChange={items => set({ items })} />}
      {share && SHIP ? <p class="help">Age ratings, labels and downloads need the Kinora gateway, so they are not offered here.</p> : (
        <>
      <Switch label="Limit by age rating" on={v.age !== null} onChange={on => set({ age: on ? 12 : null })}
        help="Titles rated for older viewers than the age below are hidden. With an age limit, titles that have no rating are hidden as well, unless you allow them." />
      {v.age !== null && <Field label="Highest age that may be shown"><Num required min={0} max={99} value={v.age} onChange={age => set({ age })} /></Field>}
      <Switch label="Allow titles with no rating" on={v.unrated} disabled={v.age === null} onChange={on => set({ unrated: on })}
        help={v.age === null ? 'Needs an age limit. With no age limit, titles with no rating are shown.' : 'On: titles without a rating are shown. Off: they are hidden because an age limit is set.'} />
      <Labels label="Allowed labels" help="Leave empty to allow every title. If you list labels, a title must have at least one of them to be shown. Separate with commas." value={v.allow} onChange={allow => set({ allow })} />
      <Labels label="Blocked labels" help="A title with any of these labels is hidden, whatever its other labels. Separate with commas." value={v.block} onChange={block => set({ block })} />
      <Switch label="Allow downloads" on={v.downloads} onChange={downloads => set({ downloads })} help={share ? 'Lets them save a copy of a title to their own device or library. What they saved stays with them when the share ends.' : 'Lets them save a copy of a title to their own device.'} />
        </>
      )}
      {share && (
        <>
          <div class="field">
            <span class="lab" id="h-lab">Highest video quality</span>
            <Menu label="Highest video quality" text={v.height ? v.height + 'p' : 'Any'} value={v.height}
              options={HEIGHTS.map(h => ({ value: h, label: h ? h + 'p' : 'Any' }))} onPick={height => set({ height })} />
            <span class="help">{SHIP ? 'Films taller than this are refused. Without the gateway, nothing is scaled down.' : 'Caps the picture size of what they stream. Lower is easier on your upload.'}</span>
          </div>
          <Field label="Streams at once" help="How many things they may watch at the same time. Empty means no limit.">
            <Num min={1} max={100} value={v.streams} placeholder="No limit" onChange={streams => set({ streams })} />
          </Field>
          <div class="field">
            <span class="lab">Share ends</span>
            <Menu label="Share ends" text={endOpts.find(o => o.value === ends)?.label || 'Never'} value={ends} options={endOpts} onPick={pickEnd} />
            <span class="help">{v.until ? `Ends ${when(v.until)}. ` : ''}After this time they lose access by themselves. You can end it sooner by revoking the share.</span>
          </div>
        </>
      )}
    </div>
  )
}

export function useLibRefs(ship: string, libs: Lib[] | undefined) {
  return (libs ?? []).map(l => ({ ref: `${ship}:${l.lid}`, name: l.name }))
}

// One plain line about what limits do, for lists.
export function describe(l: Limits, libNames: Record<string, string>) {
  const out = [l.libs === null ? 'every library' : l.libs.length ? l.libs.map(r => libNames[r] || r).join(', ') : 'no libraries']
  if (l.folders?.length) out.push(`${l.folders.length} folder${l.folders.length > 1 ? 's' : ''}`)
  if (l.items.length) out.push(`${l.items.length} single title${l.items.length > 1 ? 's' : ''}`)
  if (l.age !== null) out.push(`age ${l.age} and under${l.unrated ? ', unrated allowed' : ''}`)
  if (l.allow.length) out.push('only labels ' + l.allow.join(', '))
  if (l.block.length) out.push('blocks ' + l.block.join(', '))
  out.push(l.downloads ? 'downloads on' : 'no downloads')
  if (l.height) out.push(l.height + 'p at most')
  if (l.streams) out.push(l.streams + ' stream' + (l.streams > 1 ? 's' : ''))
  if (l.until) out.push('ends ' + new Date(l.until).toLocaleDateString())
  return out.join(' · ')
}
