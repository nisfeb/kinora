import { useState } from 'preact/hooks'
import { useApi } from '../api'
import { useRestore } from '../focus'
import { adm, Busy, Confirm, Empty, enc, Err, Fail, Field, Head, Modal, Prof, Switch, useAct, when } from './common'

type Device = { id: string; name: string; owner: boolean; profiles: string[]; profile: string | null; created: number; seen: number }

function Pair({ profiles, done, onClose }: { profiles: Prof[]; done: () => void; onClose: () => void }) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [ids, setIds] = useState<string[]>([])
  const { busy, run, err } = useAct()
  const managed = profiles.filter(p => !p.owner)
  const ok = /^[A-Za-z0-9]{6}$/.test(code.trim()) && name.trim() && ids.length
  const save = (e: Event) => { e.preventDefault(); run(async () => { await adm('/pair', 'POST', { code: code.trim(), name: name.trim(), profiles: ids }); done() }, 'Device paired') }
  return (
    <Modal label="Pair a device" onClose={onClose}>
      <form class="stack" onSubmit={save}>
        <h2>Pair a device</h2>
        <p class="muted">On the new device, choose “Pair this device”. It shows a code of six characters. Type that code here.</p>
        <Field label="Code on the device"><input data-autofocus class="code" value={code} maxLength={6} autocapitalize="characters" autocomplete="off" spellcheck={false} onInput={e => setCode(e.currentTarget.value.toUpperCase())} /></Field>
        <Field label="Name for the device" help="For example Living room TV."><input value={name} maxLength={60} onInput={e => setName(e.currentTarget.value)} /></Field>
        <div class="field" role="group" aria-label="Profiles this device may use">
          <span class="lab">Profiles it may use</span>
          {managed.map(p => <Switch key={p.id} label={p.name} on={ids.includes(p.id)} onChange={on => setIds(on ? [...ids, p.id] : ids.filter(x => x !== p.id))} />)}
          {!managed.length && <p class="err">There are no profiles to give. Add a profile first. A paired device never gets the owner profile.</p>}
        </div>
        <Fail err={err} />
        <div class="row-btns">
          <button type="button" class="btn" onClick={onClose}>Cancel</button>
          <button class="btn primary" disabled={busy || !ok}><Busy on={busy}>Pair device</Busy></button>
        </div>
      </form>
    </Modal>
  )
}

// The new device is on the list once it has asked again, which it does every 2 s.
export function Devices({ me }: { me: { device?: { id: string } | null } }) {
  const { data, error, reload } = useApi<Device[]>('/api/admin/devices')
  const profiles = useApi<Prof[]>('/api/admin/profiles')
  const [pair, setPair] = useState(false)
  const [del, setDel] = useState<Device | null>(null)
  const { busy, run } = useAct()
  useRestore(!!data)
  const pname = (id: string) => profiles.data?.find(p => p.id === id)?.name ?? id
  return (
    <section aria-labelledby="h-dev">
      <Head title="Devices" id="h-dev"><button class="btn primary" data-autofocus onClick={() => setPair(true)}>Pair a device</button></Head>
      <p class="muted lede">A paired device can use only the profiles you give it. Your own devices, signed in with your code, can use any.</p>
      {error && !data && <Err e={error} retry={reload} />}
      {data && !data.length && <Empty>No devices.</Empty>}
      <ul class="cards">
        {data?.map(d => (
          <li key={d.id} class="oc">
            <div class="oc-main">
              <h3>{d.name} {d.owner && <small class="chip">Owner device</small>} {d.id === me.device?.id && <small class="chip">This device</small>}</h3>
              <p class="muted">{d.owner ? 'Any profile' : d.profiles.map(pname).join(', ') || 'No profiles'} · last seen {when(d.seen)}</p>
            </div>
            <div class="row-btns"><button class="btn" data-fk={'dd' + d.id} aria-label={'Remove ' + d.name} onClick={() => setDel(d)}>Remove</button></div>
          </li>
        ))}
      </ul>
      {pair && <Pair profiles={profiles.data ?? []} onClose={() => setPair(false)} done={() => { setPair(false); reload(); setTimeout(reload, 3000) }} />}
      {del && <Confirm title={'Remove ' + (del.name === 'This device' ? 'this device' : del.name) + '?'} yes="Remove device" busy={busy} onNo={() => setDel(null)}
        text={del.id === me.device?.id ? 'This is the device you are using. You will be signed out.' : 'It is signed out at once. It can pair again with a new code.'}
        onYes={() => run(async () => { await adm('/devices/' + enc(del.id), 'DELETE'); setDel(null); reload() }, 'Device removed')} />}
    </section>
  )
}
