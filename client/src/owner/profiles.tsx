import { useState } from 'preact/hooks'
import { forget, useApi } from '../api'
import { useRestore } from '../focus'
import { SHIP } from '../api'
import { Avatar } from '../ui'
import { adm, Busy, Confirm, Empty, enc, Err, Fail, Field, Head, Lib, Modal, Prof, useAct, fresh } from './common'
import { groupNote, useGroups } from './groups'
import { useOpens } from './foldertools'
import { describe, everything, Limits, LimitsForm, useLibRefs } from './limits'

const COLOURS = ['#c9733a', '#4f7cac', '#7a6a9c', '#4c9a78', '#b5546b', '#c2a13b', '#5f8f9e', '#8a8f98']

function ProfileForm({ p, ship, libs, used, note, done, onClose }: { p: Prof | null; ship: string; libs: Lib[] | undefined; used: string[]; note: string; done: () => void; onClose: () => void }) {
  const opens = useOpens()
  const [name, setName] = useState(p?.name ?? '')
  const [color, setColor] = useState(p?.color ?? COLOURS.find(c => !used.includes(c)) ?? COLOURS[1])
  const [lim, setLim] = useState<Limits>(p?.limits ?? everything)
  const [pin, setPin] = useState<'keep' | 'set' | 'clear'>('keep')
  const [pinText, setPinText] = useState('')
  const { busy, run, err } = useAct()
  const colours = COLOURS.includes(color) ? COLOURS : [color, ...COLOURS]
  const owner = !!p?.owner
  const pinBad = pin === 'set' && !/^\d{4,8}$/.test(pinText)
  const save = (e: Event) => {
    e.preventDefault()
    const body: Record<string, unknown> = { name: name.trim(), color }
    if (!owner) body.limits = lim
    if (pin === 'set') body.pin = pinText
    if (pin === 'clear') body.pin = null
    const go = async () => {
      if (p) await adm('/profiles/' + enc(p.id), 'PUT', body); else await adm('/profiles', 'POST', body)
      forget(); done()
    }
    // A change of limits on a profile that exists can open titles to it. The gateway cannot say so without the agent, so a ship alone does not ask.
    if (!p || owner || SHIP) return void run(go, 'Profile saved')
    run(() => opens.guard([{ profile: { pid: p.id, profile: { limits: lim } } }], async () => { await run(go, 'Profile saved') }, 'Save anyway'))
  }
  return (
    <Modal label={p ? 'Edit profile ' + p.name : 'Add a profile'} onClose={onClose} wide>
      <form class="stack" onSubmit={save}>
        <h2>{p ? 'Edit profile' : 'Add a profile'}</h2>
        <Field label="Name"><input data-autofocus value={name} maxLength={60} required onInput={e => setName(e.currentTarget.value)} /></Field>
        <div class="field" role="radiogroup" aria-label="Colour">
          <span class="lab">Colour</span>
          <div class="swatches">
            {colours.map(c => <button key={c} type="button" class="swatch" role="radio" aria-checked={c === color} aria-label={'Colour ' + c} style={{ '--c': c }} onClick={() => setColor(c)} />)}
          </div>
        </div>
        <div class="field" role="group" aria-label="PIN">
          <span class="lab">PIN</span>
          {pin === 'set' ? (
            <Field label="New PIN" help="4 to 8 digits. Anyone who switches to this profile must type it.">
              <input data-autofocus type="password" inputMode="numeric" autocomplete="off" maxLength={8} value={pinText} onInput={e => setPinText(e.currentTarget.value)} />
            </Field>
          ) : pin === 'clear' ? <p class="help">The PIN is removed when you save.</p>
            : <p class="help">{p?.pin ? 'A PIN is set. Switching to this profile asks for it.' : 'No PIN. Anyone on a device that may use this profile can switch to it.'}</p>}
          <div class="row-btns">
            {pin === 'keep' && <button type="button" class="btn" onClick={() => setPin('set')}>{p?.pin ? 'Change PIN' : 'Set a PIN'}</button>}
            {pin === 'keep' && p?.pin && <button type="button" class="btn" onClick={() => setPin('clear')}>Remove PIN</button>}
            {pin !== 'keep' && <button type="button" class="btn" onClick={() => { setPin('keep'); setPinText('') }}>Keep as it is</button>}
          </div>
        </div>
        {owner ? <p class="help">The owner profile is not limited. It can use every owner tool.</p> : (
          <>
            <h3>What this profile may see and do</h3>
            {note && <p class="help" id="in-groups">{note}</p>}
            <LimitsForm value={lim} onChange={setLim} libs={useLibRefs(ship, libs)} />
          </>
        )}
        <Fail err={err} />
        <div class="row-btns">
          <button type="button" class="btn" onClick={onClose}>Cancel</button>
          <button class="btn primary" disabled={busy || !name.trim() || pinBad}><Busy on={busy}>Save</Busy></button>
        </div>
      </form>
      {opens.node}
    </Modal>
  )
}

export function Profiles({ ship }: { ship: string }) {
  const { data, error, reload } = useApi<Prof[]>('/api/admin/profiles')
  const libs = useApi<Lib[]>('/api/admin/libraries').data
  const groups = useGroups().data
  const [form, setForm] = useState<Prof | null | 'new'>(null)
  const [del, setDel] = useState<Prof | null>(null)
  const { busy, run } = useAct()
  useRestore(!!data)
  const names = Object.fromEntries((libs ?? []).map(l => [`${ship}:${l.lid}`, l.name]))
  return (
    <section aria-labelledby="h-prof">
      <Head title="Profiles" id="h-prof"><button class="btn primary" data-autofocus onClick={() => setForm('new')}>Add a profile</button></Head>
      <p class="muted lede">A profile is a person. Limits decide what a profile may see. The owner profile has none.</p>
      {error && !data && <Err e={error} retry={reload} />}
      {data && !data.length && <Empty>No profiles.</Empty>}
      <ul class="cards">
        {data?.map(p => (
          <li key={p.id} class="oc">
            <Avatar name={p.name} color={p.color} />
            <div class="oc-main">
              <h3>{p.name} {p.owner && <small class="chip">Owner</small>} {p.pin && <small class="chip">PIN</small>}</h3>
              <p class="muted">{p.owner ? 'No limits' : describe(p.limits, names)}</p>
              {!p.owner && groupNote(groups, 'pids', p.id) && <p class="muted">{groupNote(groups, 'pids', p.id)}</p>}
            </div>
            <div class="row-btns">
              <button class="btn" data-fk={'pe' + p.id} aria-label={'Edit ' + p.name} onClick={() => fresh('/profiles', (x: Prof) => x.id === p.id, p).then(setForm)}>Edit</button>
              {!p.owner && <button class="btn" data-fk={'pd' + p.id} aria-label={'Delete ' + p.name} onClick={() => setDel(p)}>Delete</button>}
            </div>
          </li>
        ))}
      </ul>
      {form && <ProfileForm p={form === 'new' ? null : form} ship={ship} libs={libs} note={form && form !== 'new' ? groupNote(groups, 'pids', form.id) : ''} used={(data ?? []).map(x => x.color)} onClose={() => setForm(null)} done={() => { setForm(null); reload() }} />}
      {del && <Confirm title={'Delete ' + del.name + '?'} yes="Delete profile" busy={busy} onNo={() => setDel(null)}
        text={'Its watch history, watchlist and playlists are deleted, and devices can no longer use it.' + ((groups ?? []).some(g => g.pids.includes(del.id)) ? ' It leaves its groups.' : '') + ' This cannot be undone.'}
        onYes={() => run(async () => { await adm('/profiles/' + enc(del.id), 'DELETE'); forget(); setDel(null); reload() }, 'Profile deleted')} />}
    </section>
  )
}
