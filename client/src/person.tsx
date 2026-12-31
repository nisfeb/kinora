import { useState } from 'preact/hooks'
import { Card, img, SHIP, useApi } from './api'
import { useRestore } from './focus'
import { CardView, first, hue, Icon } from './ui'

export type PersonPage = { name: string; items: Card[]; bio: string | null; born: string | null; died: string | null; place: string | null; photo: string | null }

// A round picture of a person, or the first letter of the name when there is none or it does not load.
export function Face({ name, src, w = 185 }: { name: string; src?: string | null; w?: number }) {
  const [bad, setBad] = useState(false)
  return (
    <span class="avatar face" style={{ '--c': `hsl(${hue(name)} 30% 28%)` }} aria-hidden="true">
      {src && !bad ? <img loading="lazy" decoding="async" src={img(src, w)} alt="" draggable={false} onError={() => setBad(true)} /> : first(name)}
    </span>
  )
}

// TMDB asks for its logo and this sentence wherever its data is shown. The logo is smaller than ours.
export const TmdbCredit = () => (
  <p class="tmdb-credit muted"><img src="/tmdb.svg" alt="TMDB" width="154" height="20" loading="lazy" />This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
)

const when = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })

export function Person({ name }: { name: string }) {
  const { data, error, reload } = useApi<PersonPage>('/api/person?name=' + encodeURIComponent(name))
  const [more, setMore] = useState(false)
  useRestore(!!data)
  const life = data && [data.born && 'Born ' + when(data.born), data.died && 'Died ' + when(data.died), data.place].filter(Boolean) as string[]
  const long = !!data?.bio && data.bio.length > 420
  return (
    <section class="page personpage">
      <div class="head pghead">
        <Face name={name} src={data?.photo} w={480} />
        <div><h1>{name}</h1>{life && life.length > 0 && <p class="muted">{life.join(' \u00b7 ')}</p>}</div>
      </div>
      {data?.bio && (
        <div class="bio">
          <p class={more || !long ? '' : 'clamp'}>{data.bio}</p>
          {long && <button class="btn small" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Show less' : 'Read more'}</button>}
        </div>
      )}
      {error ? <p class="lede">{error.message} <button class="btn" onClick={reload}><Icon n="retry" />Try again</button></p> : !data ? <div class="grid">{Array.from({ length: 6 }, (_, i) => <div key={i} class="sk sk-card" />)}</div>
        : !data.items.length ? <p class="lede">No titles with {name} that you can see.</p>
        : <div class="grid">{data.items.map(c => <CardView key={c.ref} c={c} />)}</div>}
      {data?.bio && !SHIP && <TmdbCredit />}
    </section>
  )
}
