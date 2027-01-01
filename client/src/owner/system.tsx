import { useEffect, useState } from 'preact/hooks'
import { Detail, keep, useApi } from '../api'
import { useRestore } from '../focus'
import { TmdbCredit } from '../person'
import { Menu } from '../ui'
import { adm, Busy, Confirm, Empty, enc, Err, Field, Head, Prof, size, Switch, useAct, when } from './common'

type Stream = { id: string; local: boolean; ref?: string; pid?: string; mode?: string; since: number; ship?: string; sid?: string; iid?: string; what?: string; last?: number }
type Settings = { cacheGiB: number; encoder: string; tmdb: boolean; tmdbKey: boolean; subs: boolean; subsKey: boolean; intros: boolean; introProgress: { looked: number; total: number } | null }
type Status = {
  ship: { name: string; up: boolean }; agent: { ship: string; version: number; rev: number } | null; wire: 'ok' | 'no-wire' | 'no-blob' | null; ffmpeg: string | null; encoder: string
  disk: { free: number; total: number } | null; cache: { bytes: number; limit: number }
}

function Title({ r }: { r: string }) {
  const d = useApi<Detail>('/api/items/' + r).data
  return <>{d ? d.title : r.split(':')[1]}</>
}

export function Streams({ ship }: { ship: string }) {
  const { data, error, reload } = useApi<Stream[]>('/api/admin/streams')
  const [del, setDel] = useState<Stream | null>(null)
  const profs = useApi<Prof[]>('/api/admin/profiles').data
  const who = (s: Stream) => s.local ? profs?.find(p => p.id === s.pid)?.name ?? s.pid : s.ship
  const { busy, run } = useAct()
  useRestore(!!data)
  useEffect(() => { const t = setInterval(reload, 5000); return () => clearInterval(t) }, [])
  return (
    <section aria-labelledby="h-str">
      <Head title="Active streams" id="h-str"><button class="btn" onClick={reload}>Refresh</button></Head>
      <p class="muted lede">What is being watched right now, here and by friends. Stopping a stream ends it for the viewer.</p>
      {error && !data && <Err e={error} retry={reload} />}
      {data && !data.length && <Empty>Nothing is playing.</Empty>}
      <ul class="cards">
        {data?.map(s => {
          const ref = s.local ? s.ref! : `${ship}:${s.iid}`
          return (
            <li key={s.id} class="oc">
              <div class="oc-main">
                <h3><Title r={ref} /></h3>
                <p class="muted">{s.local ? `Profile ${who(s)}, ${s.mode}` : `Friend ${s.ship}`} · started {when(s.since)}</p>
              </div>
              <div class="row-btns"><button class="btn" data-fk={'st' + s.id} aria-label={'Stop the stream of ' + who(s)} onClick={() => setDel(s)}>Stop</button></div>
            </li>
          )
        })}
      </ul>
      {del && <Confirm title="Stop this stream?" yes="Stop stream" busy={busy} onNo={() => setDel(null)}
        text="Playback ends for the viewer. They can start it again."
        onYes={() => run(async () => { await adm('/streams/' + enc(del.id), 'DELETE'); setDel(null); reload() }, 'Stream stopped')} />}
    </section>
  )
}

const ENCODERS = [{ value: 'auto', label: 'Automatic' }, { value: 'nvenc', label: 'NVIDIA (nvenc)' }, { value: 'vaapi', label: 'Intel or AMD (vaapi)' }, { value: 'libx264', label: 'Processor only (libx264)' }]

export function SettingsPage() {
  const { data, error, reload } = useApi<Settings>('/api/admin/settings')
  // Only what was changed here is held and sent, so a change made on another device stays.
  const [mine, setMine] = useState<Partial<Settings>>({})
  const f = data && { ...data, ...mine }
  const { busy, run } = useAct()
  useRestore(!!data)
  if (!f) return <section aria-labelledby="h-set"><Head title="Settings" id="h-set" />{error ? <Err e={error} retry={reload} /> : <p class="muted"><span class="spin" /> Loading</p>}</section>
  const save = (e: Event) => { e.preventDefault(); run(async () => { keep('/api/admin/settings', await adm<Settings>('/settings', 'PUT', mine)); setMine({}) }, 'Settings saved') }
  return (
    <section aria-labelledby="h-set">
      <Head title="Settings" id="h-set" />
      <form class="stack narrow" onSubmit={save}>
        <Field label="Cache size in GiB" help="Room for converted video and scaled pictures. The oldest are removed when it is full.">
          <input data-autofocus type="number" required min={1} max={100000} step={1} inputMode="numeric" value={f.cacheGiB} onInput={e => { const n = e.currentTarget.valueAsNumber; if (Number.isInteger(n)) setMine({ ...mine, cacheGiB: n }) }} />
        </Field>
        <div class="field">
          <span class="lab">Video encoder</span>
          <Menu label="Video encoder" text={ENCODERS.find(o => o.value === f.encoder)?.label ?? f.encoder} value={f.encoder} options={ENCODERS} onPick={encoder => setMine({ ...mine, encoder })} />
          <span class="help">What converts video that a screen cannot play as it is. Automatic picks the best one that works.</span>
        </div>
        <Switch label="Look up posters and descriptions online (TMDB)" on={f.tmdb && f.tmdbKey} disabled={!f.tmdbKey} onChange={tmdb => setMine({ ...mine, tmdb })}
          help={f.tmdbKey ? 'On: titles you scan are sent to TMDB (an online film database) to find pictures and summaries, never age ratings. Off: nothing leaves this machine, and what was found is removed.' + (f.tmdb ? ' This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.' : '') : 'Needs a key set in the config file, so this cannot be switched on yet. Nothing leaves this machine.'} />
        {f.tmdb && f.tmdbKey && <TmdbCredit />}
        <Switch label="Find subtitles online (OpenSubtitles)" on={f.subs && f.subsKey} disabled={!f.subsKey} onChange={subs => setMine({ ...mine, subs })}
          help={f.subsKey ? 'On: you can ask for subtitles on a title page or in the player. The title, year and language are sent to OpenSubtitles when you search, never a file name or a place on this machine. Off: nothing is sent, and the subtitles that were fetched stay.' : 'Needs a key set in the config file, so this cannot be switched on yet. Nothing leaves this machine.'} />
        <Switch label="Find the title sequence of shows" on={f.intros} onChange={intros => setMine({ ...mine, intros })}
          help={'On: in the background, when nothing is playing, the sound of the episodes of a season is compared to find the title sequence, so that the player can offer Skip intro. Nothing leaves this machine. ' + (f.introProgress && f.introProgress.total ? `Looked at ${f.introProgress.looked.toLocaleString()} of ${f.introProgress.total.toLocaleString()} episodes.` : 'No episodes to look at yet.')} />
        <div class="row-btns"><button class="btn primary" disabled={busy || !(f.cacheGiB >= 1)}><Busy on={busy}>Save settings</Busy></button></div>
      </form>
    </section>
  )
}

export function StatusPage() {
  const { data: s, error, reload } = useApi<Status>('/api/admin/status')
  useRestore(!!s)
  const row = (k: string, ok: boolean, text: string, fix?: string, optional?: boolean) => (
    <li class="st" key={k}><span class={'dot ' + (ok ? 'ok' : optional ? 'off' : 'bad')} aria-hidden="true" /><div><b>{k}</b><p class="muted">{ok ? text : fix}</p></div><span class="sr">{ok ? 'Working' : optional ? 'Not used' : 'Missing'}</span></li>
  )
  return (
    <section aria-labelledby="h-sta">
      <Head title="Status" id="h-sta"><button class="btn" data-autofocus onClick={reload}>Refresh</button></Head>
      {error && !s && <Err e={error} retry={reload} />}
      {s && (
        <ul class="cards statuslist">
          {row('Ship', s.ship.up, `${s.ship.name} is running.`, `${s.ship.name} is not answering. Start it, then refresh.`)}
          {row('Kinora agent', !!s.agent, s.agent ? `Version ${s.agent.version}, revision ${s.agent.rev}.` : '', 'The Kinora agent does not answer. Install the kinora desk on your ship.')}
          {row('Streaming between ships', s.wire === 'ok', 'Films and music can go to and come from other ships.', `${s.wire === 'no-wire' ? 'The ship runs without --blob-wire.' : s.wire === 'no-blob' ? 'The ship does not run the blob build of Vere.' : 'The ship did not say if it can stream.'} You can watch your own films and hear your own music, and nothing goes to or comes from other ships. This is only needed to share with other ships.`, true)}
          {row('ffmpeg', !!s.ffmpeg, s.ffmpeg ?? '', 'ffmpeg is not installed, or not on the PATH. Without it Kinora cannot read or convert video or music.')}
          {row('Encoder', true, s.encoder === 'auto' ? 'Automatic' : s.encoder)}
          {row('Disk', !!s.disk, s.disk ? `${size(s.disk.free)} free of ${size(s.disk.total)}.` : '', 'The disk of the gateway data folder cannot be read.')}
          {row('Cache', s.cache.bytes <= s.cache.limit, `${size(s.cache.bytes)} used of ${size(s.cache.limit)}.`, `${size(s.cache.bytes)} used, over the ${size(s.cache.limit)} limit. It is trimmed soon.`)}
        </ul>
      )}
    </section>
  )
}
