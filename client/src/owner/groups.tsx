import { useEffect, useState } from 'preact/hooks'
import { forget, useApi } from '../api'
import { useRestore } from '../focus'
import { Folder, useFolders } from '../folders'
import { adm, Busy, Confirm, Empty, enc, Err, Fail, Field, Head, Lib, Modal, Prof, Switch, useAct, fresh } from './common'
import { FolderPick, useOpens, whoOpens } from './foldertools'
import { Labels, useLibRefs } from './limits'

export type Body = { name: string; pids: string[]; ships: string[]; libs: string[]; folders: string[]; age: number | null; unrated: boolean; block: string[] }
export type Group = Body & { gid: string }
// A group that is not made yet is asked about under an id chosen here, which no group has.
const newGid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')
export const useGroups = () => useApi<Group[]>('/api/admin/groups')

// What the groups of one person or ship set, as one line for a list or a form.
export function groupNote(groups: Group[] | undefined, kind: 'pids' | 'ships', id: string) {
  const mine = (groups ?? []).filter(g => g[kind].includes(id))
  if (!mine.length) return ''
  const sets = mine.flatMap(g => [g.age !== null ? `${g.name} sets the age limit ${g.age}` : '', g.block.length ? `${g.name} blocks ${g.block.join(', ')}` : '']).filter(Boolean)
  return `In ${mine.length === 1 ? 'the group' : 'the groups'} ${mine.map(g => g.name).join(', ')}.${sets.length ? ' ' + sets.join('. ') + '. The lowest age limit applies, and leaving the group ends its limits for them.' : ''}`
}

const blank: Body = { name: '', pids: [], ships: [], libs: [], folders: [], age: null, unrated: false, block: [] }
const flip = (l: string[], v: string, on: boolean) => (on ? [...l, v] : l.filter(x => x !== v))

function GroupForm({ g, ship, done, onClose }: { g: Group | null; ship: string; done: () => void; onClose: () => void }) {
  const [v, setV] = useState<Body>(g ? { name: g.name, pids: g.pids, ships: g.ships, libs: g.libs, folders: g.folders, age: g.age, unrated: g.unrated, block: g.block } : blank)
  const profiles = useApi<Prof[]>('/api/admin/profiles').data
  const shares = useApi<{ ship: string }[]>('/api/admin/shares').data
  const libs = useApi<Lib[]>('/api/admin/libraries').data
  const refs = useLibRefs(ship, libs)
  const { busy, run, err } = useAct()
  const opens = useOpens()
  const set = (p: Partial<Body>) => setV({ ...v, ...p })
  const save = (e: Event) => {
    e.preventDefault()
    const full = { ...v, name: v.name.trim() }
    // only what this form changed is sent, so a stale form does not undo what someone did in the meantime
    const body: Partial<Body> = g ? Object.fromEntries(Object.entries(full).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify((g as any)[k]))) : full
    const go = async () => { if (g) await adm('/groups/' + enc(g.gid), 'PUT', body); else await adm('/groups', 'POST', body); forget(); done(); return true }
    run(async () => {
      await opens.guard([{ group: { gid: g?.gid ?? newGid(), group: body } }], async () => { await run(go, 'Group saved') }, 'Save the group')
    })
  }
  const people = (profiles ?? []).filter(p => !p.owner)
  return (
    <Modal label={g ? 'Edit group ' + g.name : 'Add a group'} onClose={onClose} wide>
      <form class="stack" onSubmit={save}>
        <h2>{g ? 'Edit group' : 'Add a group'}</h2>
        <Field label="Name" help="For example Kids or Teens."><input data-autofocus value={v.name} maxLength={100} required autocomplete="off" onInput={e => set({ name: e.currentTarget.value })} /></Field>
        <fieldset class="field">
          <legend class="lab">People in this group</legend>
          <p class="help">Everything below applies to each of them, on top of their own limits. The owner cannot be in a group.</p>
          {people.map(p => <Switch key={p.id} label={p.name} on={v.pids.includes(p.id)} onChange={on => set({ pids: flip(v.pids, p.id, on) })} />)}
          {profiles && !people.length && <p class="help">There are no profiles to add.</p>}
        </fieldset>
        <fieldset class="field">
          <legend class="lab">Ships in this group</legend>
          <p class="help">A ship needs a share before it can be in a group.</p>
          {(shares ?? []).map(s => <Switch key={s.ship} label={s.ship} on={v.ships.includes(s.ship)} onChange={on => set({ ships: flip(v.ships, s.ship, on) })} />)}
          {shares && !shares.length && <p class="help">You are not sharing with any ship.</p>}
        </fieldset>
        <fieldset class="field">
          <legend class="lab">Libraries this group opens</legend>
          {refs.map(l => <Switch key={l.ref} label={l.name} on={v.libs.includes(l.ref)} onChange={on => set({ libs: flip(v.libs, l.ref, on) })} />)}
          {!refs.length && <p class="help">There are no libraries yet.</p>}
        </fieldset>
        <FolderPick value={v.folders} onChange={folders => set({ folders })} label="Folders this group opens" />
        <Switch label="Limit by age rating" on={v.age !== null} onChange={on => set({ age: on ? 12 : null })}
          help="Applies to each member. A member in two groups gets the lowest age limit of them all." />
        {v.age !== null && <Field label="Highest age that may be shown"><input type="number" required min={0} max={99} step={1} inputMode="numeric" value={v.age} onInput={e => { const n = e.currentTarget.valueAsNumber; if (Number.isInteger(n) && n >= 0 && n <= 99) set({ age: n }) }} /></Field>}
        <Switch label="Allow titles with no rating" on={v.unrated} disabled={v.age === null} onChange={on => set({ unrated: on })} help="Only with an age limit." />
        <Labels label="Blocked labels" help="A title with any of these labels is hidden from each member. Separate with commas." value={v.block} onChange={block => set({ block })} />
        <Fail err={err} />
        <div class="row-btns">
          <button type="button" class="btn" onClick={onClose}>Cancel</button>
          <button class="btn primary" disabled={busy || !v.name.trim()}><Busy on={busy}>Save group</Busy></button>
        </div>
      </form>
      {opens.node}
    </Modal>
  )
}

// A group goes with what it opened and what it limited. People keep their own limits.
function DeleteGroup({ g, onClose, done }: { g: Group; onClose: () => void; done: () => void }) {
  const { busy, run } = useAct()
  const [lines, setLines] = useState<string[] | null | 'failed'>(null)
  useEffect(() => { whoOpens([{ 'drop-group': { gid: g.gid } }]).then(l => setLines(l ?? 'failed')) }, [])
  const n = g.pids.length + g.ships.length
  const text = [
    `${n === 0 ? 'Nobody is in it.' : `Its ${n} member${n === 1 ? '' : 's'} stay${n === 1 ? 's' : ''}, with their own limits.`} What the group opened closes for them, unless they have it in another way.`,
    lines === null ? '' : lines === 'failed' ? 'Cannot tell who this changes. Deleting the group may let someone see more.' : lines.length ? 'Its age limit and blocked labels end for them as well, so more can show: ' + lines.join(' ') : 'Nobody sees more.',
  ].filter(Boolean).join(' ')
  return <Confirm title={`Delete the group ${g.name}?`} text={text} yes="Delete group" busy={busy} wait={lines === null} onNo={onClose}
    onYes={() => run(async () => { await adm('/groups/' + enc(g.gid), 'DELETE'); forget(); done() }, 'Group deleted')} />
}

export function Groups({ ship }: { ship: string }) {
  const { data, error, reload } = useGroups()
  const folders = useFolders().data
  const libs = useApi<Lib[]>('/api/admin/libraries').data
  const [form, setForm] = useState<Group | null | 'new'>(null)
  const [del, setDel] = useState<Group | null>(null)
  useRestore(!!data)
  const lib = Object.fromEntries((libs ?? []).map(l => [`${ship}:${l.lid}`, l.name]))
  const fname = (f: string) => (folders ?? []).find((x: Folder) => x.fid === f)?.name ?? 'a folder'
  return (
    <section aria-labelledby="h-grp">
      <Head title="Groups" id="h-grp"><button class="btn primary" data-autofocus onClick={() => setForm('new')}>Add a group</button></Head>
      <p class="muted lede">A group is a set of people and ships, such as Kids or Teens. Give the group folders, libraries or an age limit once, and everyone in it gets them.</p>
      {error && !data && <Err e={error} retry={reload} />}
      {data && !data.length && <Empty>No groups.</Empty>}
      <ul class="cards">
        {data?.map(g => (
          <li key={g.gid} class="oc">
            <div class="oc-main">
              <h3>{g.name}</h3>
              <p class="muted">{[`${g.pids.length} ${g.pids.length === 1 ? 'person' : 'people'}`, g.ships.length ? `${g.ships.length} ship${g.ships.length > 1 ? 's' : ''}` : '',
                g.folders.length ? 'folders ' + g.folders.map(fname).join(', ') : '', g.libs.length ? 'libraries ' + g.libs.map(l => lib[l] || l).join(', ') : '',
                g.age !== null ? `age ${g.age} and under` : '', g.block.length ? 'blocks ' + g.block.join(', ') : ''].filter(Boolean).join(' · ')}</p>
            </div>
            <div class="row-btns">
              <button class="btn" data-fk={'ge' + g.gid} aria-label={'Edit ' + g.name} onClick={() => fresh('/groups', (x: Group) => x.gid === g.gid, g).then(setForm)}>Edit</button>
              <button class="btn" data-fk={'gd' + g.gid} aria-label={'Delete ' + g.name} onClick={() => setDel(g)}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
      {form && <GroupForm g={form === 'new' ? null : form} ship={ship} onClose={() => setForm(null)} done={() => { setForm(null); reload() }} />}
      {del && <DeleteGroup g={del} onClose={() => setDel(null)} done={() => { setDel(null); reload() }} />}
    </section>
  )
}
