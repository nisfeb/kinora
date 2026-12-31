import { useEffect, useState } from 'preact/hooks'
import { api, ApiError, Card, forget, onRoom, useApi } from './api'
import { Seat } from './room'
import { go, href } from './route'
import { Art, Icon, Modal, Strip } from './ui'

// An open room, as GET /api/rooms says it. `ref` and `card` are null for a film that is not shared with us, and only the owner is told of those.
export type RoomItem = { id: string; host: string; ref: string | null; card: Card | null; seats: Seat[]; mine: boolean; open: boolean }
const enc = encodeURIComponent
export const joinHref = (x: Pick<RoomItem, 'host' | 'id'> & { ref: string }) => href('play', x.ref) + '?room=' + enc(x.host + '/' + x.id)

// The list is fetched again only when a room appears or goes, or when the stream comes back. A pause by a friend is no news here.
export function useRooms() {
  const { data, reload } = useApi<RoomItem[]>('/api/rooms')
  useEffect(() => onRoom(e => {
    if (e.type === 'open' || e.type === 'room-over' || (e.type === 'room' && !data?.some(x => x.id === e.data?.id && x.host === e.data?.host))) reload()
  }), [data])
  return { rooms: data ?? [], reload }
}

const hide = (x: RoomItem, reload: () => void) => api(`/api/rooms/${enc(x.host)}/${enc(x.id)}`, { method: 'DELETE' }).then(reload, reload)

// On every screen but the player. Invitations of this device's own rooms are not invitations.
// A room of this ship has no Hide: for the ship that hosts it, the same request ends the room for everybody.
export function Invites({ rooms, owner, ship, reload }: { rooms: RoomItem[]; owner: boolean; ship: string; reload: () => void }) {
  const list = rooms.filter(x => !x.mine)
  if (!list.length) return null
  return (
    <section class="invites" aria-label="Invitations to watch together" aria-live="polite">
      {list.slice(0, 3).map(x => (
        <div class="invite" key={x.host + x.id}>
          <Icon n="people" />
          <p>{x.card ? <><b>{x.host}</b> invites you to watch <b>{x.card.title}</b></> : `${x.host} invites you to a film that is not shared with you`}</p>
          {x.ref && x.card && <a class="btn primary small" href={joinHref({ ...x, ref: x.ref })} aria-label={'Join ' + x.card.title}>Join</a>}
          {owner && x.host !== ship && <button class="btn small" onClick={() => hide(x, reload)} aria-label={'Hide the invitation from ' + x.host}>Hide</button>}
        </div>
      ))}
      {list.length > 3 && <p class="muted more">and {list.length - 3} more</p>}
    </section>
  )
}

export function RoomsRow({ rooms }: { rooms: RoomItem[] }) {
  const open = rooms.filter(x => x.card && x.ref)
  if (!open.length) return null
  return (
    <Strip title="Watching together">
      {open.map(x => (
        <a key={x.host + x.id} class="card" href={joinHref({ ...x, ref: x.ref! })} data-fk={'room' + x.host + x.id}>
          <div class="frame"><Art c={x.card!} kind="poster" w={320} /><span class="tag">{x.host}</span></div>
          <div class="cap"><b>{x.card!.title}</b><small>{x.mine ? 'Your room' : x.seats.map(s => s.ship).join(', ')}</small></div>
        </a>
      ))}
    </Strip>
  )
}

type Share = { ship: string; accepted: boolean }
type Friend = { ship: string; state: string }

export function WatchTogether({ d, owner }: { d: Card; owner: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button class="btn" onClick={() => setOpen(true)}><Icon n="people" />Watch together</button>
      {open && <Start d={d} owner={owner} close={() => setOpen(false)} />}
    </>
  )
}

// The ships to ask are the ones that have a live share with this one, in either direction. Only the owner reads those lists.
// The gateway and the agent still refuse a ship that cannot be invited, and a friend who cannot see the film is told only that it was a film.
function Start({ d, owner, close }: { d: Card; owner: boolean; close: () => void }) {
  const given = useApi<Share[]>(owner ? '/api/admin/shares' : null)
  const got = useApi<Friend[]>(owner ? '/api/admin/friends' : null)
  const [pick, setPick] = useState<string[]>([])
  const [everyone, setEveryone] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const ships = owner && given.data && got.data
    ? [...new Set([...given.data.filter(s => s.accepted).map(s => s.ship), ...got.data.filter(f => f.state === 'live').map(f => f.ship)])] : null
  // The friends come late. Focus goes to the first one then, not to Start.
  useEffect(() => { if (ships?.length) document.querySelector<HTMLElement>('.pick [data-autofocus]')?.focus() }, [!!ships])
  const go1 = async () => {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const r = await api<{ id: string; host: string }>('/api/rooms', { method: 'POST', body: { ref: d.ref, ships: owner ? pick : [], open: everyone } })
      forget()
      go(joinHref({ ...r, ref: d.ref }))
    } catch (e) { setErr((e as ApiError).message); setBusy(false) }
  }
  return (
    <Modal label="Watch together" onClose={close}>
      <h2>Watch together</h2>
      <p class="muted">{d.title}</p>
      {!owner && <p class="muted">Only people in this household can join.</p>}
      {owner && !ships && !(given.error || got.error) && <span class="spin" role="status" aria-label="Loading" />}
      {owner && (given.error || got.error) && <p class="err" role="alert">{(given.error || got.error)!.message}</p>}
      {ships && !ships.length && <p class="muted">No friends are connected yet. You can still start a room for this household.</p>}
      {ships && ships.length > 0 && (
        <div class="pick" role="group" aria-label="Invite friends">
          {ships.map((s, i) => (
            <button key={s} class="btn" data-autofocus={i === 0 || undefined} aria-pressed={pick.includes(s)}
              onClick={() => setPick(p => (p.includes(s) ? p.filter(x => x !== s) : [...p, s]))}>{s}</button>
          ))}
        </div>
      )}
      {ships && ships.length > 0 && <p class="muted">A friend needs the Kinora gateway to see the invitation.</p>}
      <div class="pick" role="group" aria-label="Who can pause and seek">
        <button class="btn" aria-pressed={everyone} onClick={() => setEveryone(true)}>Everybody can steer</button>
        <button class="btn" aria-pressed={!everyone} onClick={() => setEveryone(false)}>Only me</button>
      </div>
      <p class="err" role="alert">{err}</p>
      <button class="btn primary" data-autofocus={(!owner || (ships && !ships.length)) || undefined} disabled={busy} onClick={go1}><Icon n="play" />{busy ? 'Starting\u2026' : 'Start'}</button>
      <button class="btn" onClick={close}>Cancel</button>
    </Modal>
  )
}
