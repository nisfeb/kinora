import './owner.css'
import { lazy, Suspense } from 'preact/compat'
import { useState } from 'preact/hooks'
import { forget, useApi } from '../api'
import { useRestore } from '../focus'
import { adm, Empty, enc, Err, Head, size, useAct, when } from './common'

const ItemMatch = lazy(() => import('./match'))

type Item = { ref: string; id: string; kind: 'movie' | 'show'; title: string; year: number | null; library: string }
type Cut<T> = { count: number; items: T[] }
type File = { path: string; size: number; ms: number; height: number | null; width: number | null }
type Health = {
  tmdb: boolean
  reported: Cut<Item & { who: string; at: number }>
  nomatch: Cut<Item>
  copies: Cut<Item & { files: File[]; differ: boolean }>
  damaged: { files: Cut<{ path: string; error: string; size: number; library: string }>; short: Cut<Item & { path: string; ms: number; runtime: number }> }
  missing: Cut<Item & { total: number; lines: string[] }> & { misfit: Cut<Item> }
}

const name = (i: Item) => i.title + (i.year ? ` (${i.year})` : '')
const mins = (ms: number) => (ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min` : `${Math.round(ms / 60_000)} min`)
const more = (c: Cut<unknown>) => c.count > c.items.length && <p class="muted">Showing the first {c.items.length} of {c.count}.</p>

// One part of the page. A part with nothing in it says so in one line and takes no room.
function Part({ id, title, what, c, children }: { id: string; title: string; what: string; c: Cut<unknown>; children?: preact.ComponentChildren }) {
  return (
    <section class="hpart" aria-labelledby={id}>
      <h3 id={id}>{title} <small class="chip">{c.count}</small></h3>
      <p class="muted">{what}</p>
      {c.count ? <>{children}{more(c)}</> : <p class="muted">Nothing here.</p>}
    </section>
  )
}

export function Health() {
  const { data, error, reload } = useApi<Health>('/api/admin/health')
  const [fix, setFix] = useState<Item | null>(null)
  const { busy, run } = useAct()
  useRestore(!!data)
  const right = (i: Item) => run(() => adm('/reports/' + enc(i.id), 'DELETE').then(() => forget()), 'Closed the report.')
  const af = data?.reported.items[0]?.id ?? data?.nomatch.items[0]?.id // a TV starts on the first thing to do, not on the tabs
  const match = (i: Item, label = 'Choose the match') => <button class="btn" data-autofocus={i.id === af || undefined} data-fk={'m' + i.id} onClick={() => setFix(i)}>{label}<span class="vh"> for {name(i)}</span></button>
  return (
    <section aria-labelledby="h-health">
      <Head title="Library health" id="h-health" />
      <p class="muted">What in your libraries needs a look. Kinora never deletes or renames a media file. It only tells you.</p>
      {error && !data && <Err e={error} retry={reload} />}
      {!data && !error && <p class="muted"><span class="spin" /> Reading</p>}
      {data && (
        <>
          <Part id="h-rep" title="Reported as wrong" what="Somebody pressed Wrong film or Wrong show on these." c={data.reported}>
            <ul class="cards">{data.reported.items.map(i => (
              <li key={i.id} class="oc"><div class="oc-main"><h4>{name(i)}</h4><p class="muted">{i.library}. Reported by {i.who} on {when(i.at)}.</p></div>
                <div class="row-btns">{match(i, 'Wrong match?')}<button class="btn" data-fk={'r' + i.id} disabled={busy} onClick={() => right(i)}>It is right<span class="vh">: {name(i)}</span></button></div></li>
            ))}</ul>
          </Part>
          <Part id="h-no" title="No match" what={data.tmdb ? 'TMDB found nothing for these. Choose the right title by hand.' : 'The lookup on TMDB is off, so nothing is listed here.'} c={data.nomatch}>
            <ul class="cards">{data.nomatch.items.map(i => (
              <li key={i.id} class="oc"><div class="oc-main"><h4>{name(i)}</h4><p class="muted">{i.library}, {i.kind === 'movie' ? 'film' : 'show'}</p></div><div class="row-btns">{match(i)}</div></li>
            ))}</ul>
          </Part>
          <Part id="h-copies" title="Several copies" what="Films that are in a library more than once. Decide by hand which to keep. Kinora never deletes or renames a media file." c={data.copies}>
            <ul class="cards">{data.copies.items.map(i => (
              <li key={i.id + i.library} class="oc"><div class="oc-main"><h4>{name(i)}</h4>
                {i.differ && <p class="err">The running times differ by more than 3 minutes. These may be different cuts, or one may be damaged.</p>}
                <ul class="plain-list files">{i.files.map(f => <li key={f.path}><b>{f.height ? f.height + 'p' : 'size unknown'}</b>, {f.ms ? mins(f.ms) : 'length unknown'}, {size(f.size)}<br /><code>{f.path}</code></li>)}</ul></div></li>
            ))}</ul>
          </Part>
          <Part id="h-bad" title="Damaged or unreadable files" what="Files the scan could not read, and films much shorter than TMDB says. Check or replace these files yourself." c={{ count: data.damaged.files.count + data.damaged.short.count, items: [...data.damaged.files.items, ...data.damaged.short.items] }}>
            <ul class="cards">
              {data.damaged.files.items.map(f => <li key={f.path} class="oc"><div class="oc-main"><h4>{f.library}</h4><p><code>{f.path}</code></p><p class="err">{f.error}</p></div></li>)}
              {data.damaged.short.items.map(f => <li key={f.id} class="oc"><div class="oc-main"><h4>{name(f)}</h4><p>Runs {mins(f.ms)}, TMDB says {mins(f.runtime)}.</p><p><code>{f.path}</code></p></div></li>)}
            </ul>
          </Part>
          <Part id="h-miss" title="Missing episodes" what="Aired episodes that are not in your library, by season." c={data.missing}>
            <ul class="cards">{data.missing.items.map(i => (
              <li key={i.id} class="oc"><div class="oc-main"><h4>{name(i)} <small class="chip">{i.total} missing</small></h4><ul class="plain-list">{i.lines.map(l => <li key={l}>{l}</li>)}</ul></div></li>
            ))}</ul>
          </Part>
          {data.missing.misfit.count > 0 && (
            <section class="hpart" aria-labelledby="h-fit">
              <h3 id="h-fit">Does not fit TMDB numbering <small class="chip">{data.missing.misfit.count}</small></h3>
              <p class="muted">These shows number their episodes in another way than TMDB, so missing episodes are not listed for them: {data.missing.misfit.items.map(name).join(', ')}.</p>
              {more(data.missing.misfit)}
            </section>
          )}
        </>
      )}
      {fix && <Suspense fallback={null}><ItemMatch d={fix} onClose={() => { setFix(null); reload() }} /></Suspense>}
    </section>
  )
}
