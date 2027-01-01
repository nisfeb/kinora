import './owner.css'
import { useEffect, useRef } from 'preact/hooks'
import { SHIP, useApi, type Me } from '../api'
import { href, useRoute } from '../route'
import { Devices } from './devices'
import { Groups } from './groups'
import { Health } from './health'
import { Libraries } from './libraries'
import { Photos } from './photos'
import { Profiles } from './profiles'
import { Sharing } from './sharing'
import { SettingsPage, StatusPage, Streams } from './system'

const SECTIONS: [string, string][] = [
  ['libraries', 'Libraries'], ['photos', 'Photos'], ['health', 'Library health'], ['profiles', 'Profiles'], ['groups', 'Groups'], ['sharing', 'Sharing'], ['devices', 'Devices'],
  ['streams', 'Streams'], ['settings', 'Settings'], ['status', 'Status'],
].filter(([k]) => !SHIP || k === 'libraries' || k === 'sharing') as [string, string][] // the rest needs the gateway

// The owner's area. Only the owner profile on the owner's device gets here.
export function Owner({ me }: { me: Me }) {
  const r = useRoute()
  const at = r.path[1] || 'libraries'
  const nav = useRef<HTMLElement>(null)
  const waiting = useApi<{ count: number }>(SHIP ? null : '/api/admin/reports').data?.count
  // On a phone the tabs are wider than the screen.
  useEffect(() => nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }), [at])
  return (
    <div class="page owner">
      <h1>Owner</h1>
      <nav class="osub" ref={nav} aria-label="Owner sections">
        {SECTIONS.map(([k, l]) => <a key={k} href={href('owner', k)} aria-current={at === k ? 'page' : undefined}>{l}{k === 'health' && !!waiting && <span class="num" aria-label={` ${waiting} reported`}>{waiting}</span>}</a>)}
      </nav>
      <div class="obody" key={at}>
        {at === 'libraries' ? <Libraries /> : at === 'photos' ? <Photos /> : at === 'health' ? <Health /> : at === 'profiles' ? <Profiles ship={me.ship} /> : at === 'groups' ? <Groups ship={me.ship} /> : at === 'sharing' ? <Sharing ship={me.ship} /> :
          at === 'devices' ? <Devices me={me} /> : at === 'streams' ? <Streams ship={me.ship} /> : at === 'settings' ? <SettingsPage /> :
          at === 'status' ? <StatusPage /> : <p class="lede">Nothing here. <a href={href('owner')}>Back to the owner area</a>.</p>}
      </div>
    </div>
  )
}
export default Owner
