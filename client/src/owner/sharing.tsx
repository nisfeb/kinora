import { useEffect, useState } from 'preact/hooks'
import { ApiError, Card, forget, SHIP as ALONE, useApi } from '../api'
import { useRestore } from '../focus'
import { Art } from '../ui'
import { adm, Busy, Confirm, Empty, enc, Err, Fail, Field, Head, Lib, Modal, Switch, useAct, when, fresh } from './common'
import { useOpens } from './foldertools'
import { groupNote, useGroups } from './groups'
import { describe, Limits, LimitsForm, NO_LIMITS, useLibRefs } from './limits'

type Share = { ship: string; limits: Limits; accepted: boolean; comet: boolean; since: number; cut?: number }
type Friend = { ship: string; state: 'invited' | 'live' | 'gone'; libraries: number; items: number; downloads: boolean; height: number | null; since: number }

const SHIP = /^~[a-z]+(--?[a-z]+)*$/ // a comet has a double hyphen

type Save = { id: string; ref: string; title: string; lid: string; state: 'queued' | 'active' | 'waiting' | 'failed' | 'done'; why?: string; part: number; bytes: number }
const WHY: Record<string, string> = {
  offline: 'Their ship cannot be reached.', silent: 'Their ship does not answer.', broken: 'The connection was lost.', closed: 'The connection was lost.', changed: 'The share has changed.',
  streams: 'They allow no more streams at the moment.', busy: 'Their server is busy.', yield: 'Someone here is watching from that ship.', space: 'The disk is almost full.',
  downloads: 'The share no longer allows downloads.', missing: 'It is no longer shared with you.', revoked: 'The share has ended.', stopped: 'They stopped it.',
  exists: 'A file with that name is there already.', 'no-library': 'The library is gone.', damaged: 'What arrived is not the whole film.',
}
const SHOWN = 50

// What is being saved from friends into our own libraries.
function Saving({ libs }: { libs: Lib[] | undefined }) {
  const { data, error, reload } = useApi<{ folder: string; saves: Save[] }>('/api/admin/saves')
  const { busy, run } = useAct()
  const list = data?.saves ?? [], open = list.filter(s => s.state !== 'done' && s.state !== 'failed')
  useEffect(() => {
    if (!open.length) return
    const t = setTimeout(reload, 3000)
    return () => clearTimeout(t)
  }, [data, error]) // also after a lost answer
  if (!list.length) return null
  const act = (path: string, method: string, done: string) => run(async () => { await adm('/saves' + path, method); reload() }, done)
  const say = (s: Save) => {
    const pct = Math.floor(s.part * 100) + '%', why = WHY[s.why ?? ''] ?? (s.why ? 'Something went wrong.' : '')
    return s.state === 'active' ? 'Saving, ' + pct : s.state === 'queued' ? 'Waits for its turn' : s.state === 'done' ? 'Saved'
      : s.state === 'failed' ? 'Not saved. ' + why : `Paused at ${pct}. ${why} It goes on by itself.`
  }
  return (
    <section aria-labelledby="h-saves">
      <Head title="Saved to your library" id="h-saves">{list.length > 1 && <button class="btn" disabled={busy} onClick={() => act('', 'DELETE', 'The list is empty')}>{open.length ? 'Stop all' : 'Clear list'}</button>}</Head>
      <p class="muted lede">The files go in {data!.folder}. A saved title is yours. It follows the limits of the library it is in, also for your profiles and the ships you share with.</p>
      <ul class="cards">
        {list.slice(0, SHOWN).map(s => {
          const over = s.state === 'done' || s.state === 'failed'
          return (
            <li key={s.id} class="oc">
              <div class="oc-main">
                <h3>{s.title}</h3>
                <p class={s.state === 'failed' ? 'err' : 'muted'}>{s.ref.split(':')[0]} to {libs?.find(l => l.lid === s.lid)?.name ?? s.lid} · {say(s)}</p>
                {s.state === 'active' && <progress value={s.part} max={1} aria-label={'Saving ' + s.title} />}
              </div>
              <div class="row-btns">
                {(s.state === 'failed' || s.state === 'waiting') && <button class="btn" data-fk={'va' + s.id} disabled={busy} aria-label={'Try again: ' + s.title} onClick={() => act(`/${s.id}/again`, 'POST', 'Trying again')}>Try again</button>}
                <button class="btn" data-fk={'vd' + s.id} disabled={busy} aria-label={(over ? 'Take off the list: ' : 'Stop saving ') + s.title} onClick={() => act('/' + s.id, 'DELETE', over ? 'Taken off the list' : 'Stopped')}>{over ? 'Take off the list' : 'Stop'}</button>
              </div>
            </li>
          )
        })}
      </ul>
      {list.length > SHOWN && <p class="muted">And {list.length - SHOWN} more.</p>}
    </section>
  )
}

function Preview({ ship, onClose }: { ship: string; onClose: () => void }) {
  const { data, error } = useApi<{ total: number; items: Card[] }>('/api/admin/shares/' + enc(ship) + '/preview')
  return (
    <Modal label={'What ' + ship + ' sees'} onClose={onClose} wide>
      <h2>What {ship} sees</h2>
      {!data && !error && <p class="muted"><span class="spin" /> Asking your ship</p>}
      {error && <p class="err" role="alert">{error.message}</p>}
      {data && <p class="muted" role="status">{data.total === 0 ? 'Nothing at the moment.' : `${data.total} title${data.total > 1 ? 's' : ''}${data.total > data.items.length ? `, the first ${data.items.length} shown` : ''}. This is the saved share.`}</p>}
      <ul class="tiles" aria-label="Titles">
        {data?.items.map(c => <li key={c.ref}><div class="frame"><Art c={c} kind="poster" w={200} /></div><b>{c.title}</b><small>{[c.year, c.rating].filter(Boolean).join(' · ')}</small></li>)}
      </ul>
      <div class="row-btns"><button class="btn primary" data-autofocus onClick={onClose}>Close</button></div>
    </Modal>
  )
}

function ShareForm({ s, taken, ship, libs, note, done, onClose, onPreview, onExisting }: { s: Share | null; taken: string[]; ship: string; libs: Lib[] | undefined; note: string; done: () => void; onClose: () => void; onPreview: (s: string) => void; onExisting: (ship: string) => void }) {
  const opens = useOpens()
  const [who, setWho] = useState(s?.ship ?? '')
  const [lim, setLim] = useState<Limits>(s?.limits ?? NO_LIMITS)
  const [comet, setComet] = useState(s?.comet ?? false)
  const { busy, run, err } = useAct()
  const [exists, setExists] = useState(false) // the ship said a share with this ship was made since the list was read
  const name = who.trim()
  const has = !s && taken.includes(name) // saving would replace that share and its limits
  const refs = useLibRefs(ship, libs)
  const chosen = lim.libs === null || !!lim.libs.length || !!lim.items.length || !!lim.folders?.length // an empty share invites with nothing in it
  const named = SHIP.test(name) && name !== ship && !has
  const good = named && chosen
  const save = (e: Event) => {
    e.preventDefault()
    // A new share says so, and the gateway refuses it if the share exists by now. Without the gateway nothing can refuse, so the list is read again just before (ponytail: a small gap stays, named in docs/API.md).
    const go = async () => {
      try {
        if (!s && ALONE && (await adm<Share[]>('/shares')).some(x => x.ship === name)) throw new ApiError(409, 'exists', 'You already share with this ship. Edit that share instead.')
        await adm('/shares/' + enc(name), 'PUT', { limits: lim, comet, ...(!s && !ALONE && { create: true }) })
      } catch (e) { if (e instanceof ApiError && e.code === 'exists') setExists(true); throw e }
      forget(); done()
    }
    // Without the gateway there is no agent to ask, and no folders to open.
    if (!s || ALONE) return void run(go, 'Share saved')
    run(() => opens.guard([{ share: { ship: s.ship, limits: lim, comet } }], async () => { await run(go, 'Share saved') }, 'Save anyway'))
  }
  return (
    <Modal label={s ? 'Edit share with ' + s.ship : 'Share with a ship'} onClose={onClose} wide>
      <form class="stack" onSubmit={save}>
        <h2>{s ? 'Share with ' + s.ship : 'Share with a ship'}</h2>
        {!s && <Field label="Ship name" help="For example ~sampel-palnet. They get an invitation and choose whether to accept.">
          <input data-autofocus value={who} placeholder="~sampel-palnet" autocapitalize="off" autocomplete="off" spellcheck={false} onInput={e => setWho(e.currentTarget.value)} aria-invalid={!!name && !named} />
        </Field>}
        {name && !named && <p class="err" role="alert">{name === ship ? 'That is your own ship.' : has ? 'You already share with this ship. Edit that share instead.' : 'That is not a ship name. It starts with ~ and has lowercase letters and dashes.'}</p>}
        <Switch label="They may be a comet" on={comet} onChange={setComet} help="A comet is a ship with no known owner. Off keeps strangers out. On gives a comet a ticket to watch." />
        {note && <p class="help">{note}</p>}
        <LimitsForm share value={lim} onChange={setLim} libs={refs} />
        {!chosen && <p class="help">Choose at least one library or title.</p>}
        {chosen && <p class="help summary">This share: {describe(lim, Object.fromEntries(refs.map(l => [l.ref, l.name])))}.</p>}
        <Fail err={err} />
        {(exists || has) && <button type="button" class="btn" onClick={() => onExisting(name)}>Edit that share</button>}
        <div class="row-btns">
          {s && !ALONE && <button type="button" class="btn" onClick={() => onPreview(s.ship)}>Preview what they see</button>}
          <button type="button" class="btn" onClick={onClose}>Cancel</button>
          <button class="btn primary" disabled={busy || !good}><Busy on={busy}>Save share</Busy></button>
        </div>
        {s && <p class="help">The preview shows the share as saved. Save first to see a change.</p>}
      </form>
      {opens.node}
    </Modal>
  )
}

export function Sharing({ ship }: { ship: string }) {
  const given = useApi<Share[]>('/api/admin/shares')
  const got = useApi<Friend[]>('/api/admin/friends')
  const libs = useApi<Lib[]>('/api/admin/libraries').data
  const wire = useApi<{ wire: string | null }>('/api/admin/status').data?.wire
  const groups = useGroups().data
  const [form, setForm] = useState<Share | null | 'new'>(null)
  const [look, setLook] = useState<string | null>(null)
  const [del, setDel] = useState<Share | Friend | null>(null)
  const { busy, run } = useAct()
  useRestore(!!given.data && !!got.data)
  const names = Object.fromEntries((libs ?? []).map(l => [`${ship}:${l.lid}`, l.name]))
  const answer = (f: Friend, accept: boolean) => run(async () => { await adm('/friends/' + enc(f.ship), 'POST', { accept }); forget(); got.reload() }, accept ? 'Accepted' : 'Done')
  return (
    <>
      <section aria-labelledby="h-given">
        <Head title="Shares you give" id="h-given"><button class="btn primary" data-autofocus onClick={() => setForm('new')}>Share with a ship</button></Head>
        <p class="muted lede">A share lets another ship watch part of your library. You choose what, and you can end it at any time.</p>
        {wire !== undefined && wire !== 'ok' && <p class="muted lede">Streaming to other ships is not set up on this ship. Only needed to share with other ships. See Status.</p>}
        {given.error && !given.data && <Err e={given.error} retry={given.reload} />}
        {given.data && !given.data.length && <Empty>You are not sharing with anyone.</Empty>}
        <ul class="cards">
          {given.data?.map(s => (
            <li key={s.ship} class="oc">
              <div class="oc-main">
                <h3>{s.ship} {s.comet && <small class="chip">Comets allowed</small>} <small class="chip">{s.accepted ? 'Accepted' : 'Invited'}</small></h3>
                <p class="muted">{describe(s.limits, names)}</p>
                {groupNote(groups, 'ships', s.ship) && <p class="muted">{groupNote(groups, 'ships', s.ship)}</p>}
                {!!s.cut && <p class="err">{s.cut.toLocaleString()} titles do not fit in this share and are left out, songs first. Share fewer libraries to change what is left out.</p>}
              </div>
              <div class="row-btns">
                {!ALONE && <button class="btn" data-fk={'sp' + s.ship} aria-label={'Preview what ' + s.ship + ' sees'} onClick={() => setLook(s.ship)}>Preview</button>}
                <button class="btn" data-fk={'se' + s.ship} aria-label={'Edit share with ' + s.ship} onClick={() => fresh('/shares', (x: Share) => x.ship === s.ship, s).then(setForm)}>Edit</button>
                <button class="btn" data-fk={'sr' + s.ship} aria-label={'Revoke share with ' + s.ship} onClick={() => setDel(s)}>Revoke</button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="h-got">
        <Head title="Shares you receive" id="h-got" />
        {got.error && !got.data && <Err e={got.error} retry={got.reload} />}
        {got.data && !got.data.length && <Empty>No ship is sharing with you.</Empty>}
        <ul class="cards">
          {got.data?.map(f => (
            <li key={f.ship} class="oc">
              <div class="oc-main">
                <h3>{f.ship} <small class="chip">{f.state === 'invited' ? 'Invitation' : f.state === 'live' ? 'Active' : 'Ended'}</small></h3>
                <p class="muted">{f.libraries} librar{f.libraries === 1 ? 'y' : 'ies'}, {f.items} title{f.items === 1 ? '' : 's'}{f.downloads ? ', downloads allowed' : ''}{f.height ? `, up to ${f.height}p` : ''} · since {when(f.since)}</p>
              </div>
              <div class="row-btns">
                {f.state === 'invited' && <button class="btn primary" data-fk={'fa' + f.ship} aria-label={'Accept the share from ' + f.ship} disabled={busy} onClick={() => answer(f, true)}>Accept</button>}
                {f.state === 'invited' && <button class="btn" data-fk={'fd' + f.ship} aria-label={'Decline the share from ' + f.ship} disabled={busy} onClick={() => answer(f, false)}>Decline</button>}
                {f.state !== 'invited' && <button class="btn" data-fk={'fl' + f.ship} aria-label={'Leave the share from ' + f.ship} onClick={() => setDel(f)}>Leave</button>}
              </div>
            </li>
          ))}
        </ul>
      </section>
      {!ALONE && <Saving libs={libs} />}
      {form && <ShareForm key={form === 'new' ? 'new' : form.ship} onExisting={ship => { given.reload(); fresh('/shares', (x: Share) => x.ship === ship, null as unknown as Share).then(x => x && setForm(x)) }} s={form === 'new' ? null : form} taken={(given.data ?? []).map(x => x.ship)} ship={ship} libs={libs} note={form && form !== 'new' ? groupNote(groups, 'ships', form.ship) : ''} onClose={() => setForm(null)} onPreview={setLook} done={() => { setForm(null); given.reload() }} />}
      {look && <Preview ship={look} onClose={() => setLook(null)} />}
      {del && 'limits' in del && <Confirm title={'Revoke the share with ' + del.ship + '?'} yes="Revoke share" busy={busy} onNo={() => setDel(null)}
        text={'They lose access at once, and anything they are watching stops.' + ((groups ?? []).some(g => g.ships.includes(del.ship)) ? ' They leave their groups.' : '')}
        onYes={() => run(async () => { await adm('/shares/' + enc(del.ship), 'DELETE'); forget(); setDel(null); given.reload() }, 'Share revoked')} />}
      {del && !('limits' in del) && <Confirm title={'Leave the share from ' + del.ship + '?'} yes="Leave share" busy={busy} onNo={() => setDel(null)}
        text="Their titles disappear from your Kinora. They can invite you again."
        onYes={() => run(async () => { await adm('/friends/' + enc(del.ship), 'POST', { accept: false }); forget(); setDel(null); got.reload() }, 'You left the share')} />}
    </>
  )
}
