import './owner.css'
import './artwork.css'
import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { ApiError, Detail, forget, img } from '../api'
import { toast } from '../ui'
import { adm, Busy, enc, Fail, Modal, useAct } from './common'

type Kind = 'poster' | 'backdrop' | 'thumb'
type Mine = Record<Kind, { found: string | null; yours: string | null }>
type Choices = { on: boolean; choices: { path: string; w: number; h: number; lang: string | null }[] }

const MAX = 20 * 1024 * 1024
const NAME: Record<Kind, string> = { poster: 'Poster', backdrop: 'Backdrop', thumb: 'Picture' }

// The raw file is the body. api() sends JSON, so this has its own call. The gateway looks at the bytes and never at the name or the type.
async function upload(url: string, file: File) {
  let res: Response
  try { res = await fetch(url, { method: 'PUT', headers: { 'X-Kinora': '1' }, body: file }) }
  catch { throw new ApiError(0, 'network', 'Cannot reach the server. Check your connection.') }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, data?.error || 'error', data?.message || `Something went wrong (${res.status}).`)
  return data as { tag: string }
}

export function Artwork({ d, onClose }: { d: Detail; onClose: () => void }) {
  const kinds: Kind[] = d.kind === 'episode' ? ['thumb'] : ['poster', 'backdrop']
  const [kind, setKind] = useState<Kind>(kinds[0])
  const [file, setFile] = useState<File | null>(null)
  const [url, setUrl] = useState('')
  const [bad, setBad] = useState(false)
  const [mine, setMine] = useState<Mine | null>(null)
  const [got, setGot] = useState<(Choices & { kind: Kind }) | null>(null)
  const tmdb = got?.kind === kind ? got : null // an answer for the other kind is not shown
  const { busy, run, err } = useAct()
  const base = `/items/${enc(d.id)}/art`
  const wide = kind !== 'poster'
  useEffect(() => { adm<Mine>(base).then(setMine, () => setMine(null)) }, [])
  useEffect(() => {
    let live = true
    adm<Choices>(`${base}/${kind}/choices`).then(c => live && setGot({ ...c, kind }), () => live && setGot({ on: false, choices: [], kind }))
    return () => { live = false }
  }, [kind])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  const choose = (e: Event) => {
    const f = (e.currentTarget as HTMLInputElement).files?.[0] ?? null
    setFile(f); setBad(false); setUrl(f ? URL.createObjectURL(f) : '')
  }
  // Left and right move to the next tab and choose it, with one tab stop. Up and down are left to the page, and to a TV's focus.
  const arrows = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const i = (kinds.indexOf(kind) + d + kinds.length) % kinds.length
    pickKind(kinds[i])
    ;((e.currentTarget as HTMLElement).children[i] as HTMLElement).focus()
  }
  const pickKind = (k: Kind) => { setKind(k); setFile(null); setUrl('') }
  const done = (msg: string) => { forget(); onClose(); toast(msg) }
  const save = (e: Event) => {
    e.preventDefault()
    if (!file) return
    if (file.size > MAX) return void run(async () => { throw new Error('That file is larger than 20 MB.') })
    run(async () => { await upload(`/api/admin/items/${enc(d.id)}/art/${kind}`, file); done('Picture saved') })
  }
  const back = () => run(async () => { await adm(`${base}/${kind}`, 'DELETE'); done('The found picture is back') })
  const pick = (path: string) => run(async () => { await adm(`${base}/${kind}/pick`, 'POST', { path }); done('Picture saved') })
  const yours = mine?.[kind]?.yours
  return (
    <Modal label={'Pictures of ' + d.title} onClose={onClose} wide>
      <div class="stack">
        <h2>Pictures</h2>
        <p class="help">Your picture stays when a scan finds another. It is never written into your media folders.</p>
        {kinds.length > 1 && (
          <div class="seg" role="radiogroup" aria-label="Which picture" onKeyDown={arrows}>
            {kinds.map(k => <button key={k} type="button" class="btn" role="radio" aria-checked={kind === k} tabIndex={kind === k ? 0 : -1} onClick={() => pickKind(k)}>{NAME[k]}</button>)}
          </div>
        )}
        <div class={'art-now' + (wide ? ' wide' : '')}>
          <figure>
            {d.art[kind] ? <img src={img(d.art[kind], 480)} alt={'The ' + NAME[kind].toLowerCase() + ' now'} /> : <p class="muted">None yet.</p>}
            <figcaption>{yours ? 'Yours' : 'Found'}</figcaption>
          </figure>
          {url && (
            <figure>
              {bad ? <p class="err" role="alert">This file is not a picture that the browser can show. It may still be refused.</p>
                : <img src={url} alt="Preview of the new picture" onError={() => setBad(true)} />}
              <figcaption>New, not saved yet</figcaption>
            </figure>
          )}
        </div>
        <form class="stack" onSubmit={save}>
          <label class="field art-file">
            <span class="lab">Upload from this device</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={choose} />
            <span class="help">JPEG, PNG or WebP, up to 20 MB. It is made smaller, and its location and other data are removed.</span>
          </label>
          <Fail err={err} />
          <div class="row-btns">
            <button type="button" class="btn" onClick={onClose}>Cancel</button>
            {yours && <button type="button" class="btn" disabled={busy} onClick={back}>Go back to the found picture</button>}
            <button class="btn primary" disabled={busy || !file}><Busy on={busy}>Use this picture</Busy></button>
          </div>
        </form>
        {tmdb && tmdb.on && kind !== 'thumb' && (
          <div class="field">
            <span class="lab">Or choose one from TMDB</span>
            {tmdb.choices.length === 0 ? <p class="help">TMDB has no other pictures for this title.</p> : (
              <ul class={'art-choices' + (wide ? ' wide' : '')}>
                {tmdb.choices.map(c => (
                  <li key={c.path}>
                    <button type="button" disabled={busy} aria-label={`Use TMDB ${NAME[kind].toLowerCase()} ${c.w} by ${c.h}${c.lang ? ', ' + c.lang : ''}`} onClick={() => pick(c.path)}>
                      <img loading="lazy" src={`/api/admin/items/${enc(d.id)}/art/${kind}/choices/preview?path=${enc(c.path)}`} alt="" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p class="help">TMDB allows its pictures to be kept for six months, and Kinora asks again after three. To keep a picture for good, upload it.</p>
          </div>
        )}
        {tmdb && !tmdb.on && kind !== 'thumb' && <p class="help">Pictures from TMDB are offered when a TMDB key is set and the lookup is on. Until then, upload your own.</p>}
      </div>
    </Modal>
  )
}

// Opens the panel over the page, with its own root, so that the page that asked has nothing to add but a button.
export function openArtwork(d: Detail) {
  const el = document.body.appendChild(document.createElement('div'))
  const close = () => { render(null, el); el.remove() }
  render(<Artwork d={d} onClose={close} />, el)
}
