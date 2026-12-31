// M11 gate: what the owner does to titles, on real ships. ~fed has the films, ~pel is the friend.
// A folder grant, a chosen poster, a renamed file and the release of a held limit, each seen on ~pel.
// Needs what the M2 gate needs. It uses a library of its own and takes away all that it made.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Gateway, MEDIA, report, sleep, until } from './lib.mjs'

const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel')
const must = (ok, what) => { if (!ok) throw new Error(what) }
const dir = mkdtempSync(join(tmpdir(), 'kinora-m11-'))
const put = (from, to) => { mkdirSync(join(dir, to, '..'), { recursive: true }); cpSync(join(MEDIA, 'Movies', from), join(dir, to)) }
let f, c, lid, fid, undo
try {
  put('Paper Moons (2019)/Paper Moons (2019).mkv', 'Spare Reel (2021)/Spare Reel (2021).mkv')
  put('Quiet Storm (2022)/Quiet Storm (2022).mp4', 'Tin Harbor (2012)/Tin Harbor (2012).mp4')
  // one episode twice, as two different files
  put('Glass Garden (2015)/Glass Garden (2015).mkv', 'Lodgers (2008) - S01E01.mkv')
  put('Long Road (2005)/Long Road (2005).mkv', 'Lodgers (2008)/Season 1/Lodgers - S01E01.mkv')
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  f = await fed.owner(); c = await pel.owner()
  await f.del('/api/admin/shares/~pel', { raw: true })
  for (const l of await f.get('/api/admin/libraries')) if (l.name === 'Eleven') await f.del(`/api/admin/libraries/${l.lid}`)
  for (const x of await f.get('/api/folders')) if (x.name === 'Eleven') await f.del(`/api/folders/${x.fid}`)
  await f.post('/api/admin/libraries', { name: 'Eleven', kind: 'movie', paths: [dir] })
  lid = (await f.get('/api/admin/libraries')).find(l => l.name === 'Eleven').lid

  // two scans, as a file that went is only taken for gone by the second
  const scan = async () => {
    for (let i = 0; i < 2; i++) {
      await until('a free scanner', async () => !(await f.get('/api/admin/scan')).running, 60000)
      await f.post('/api/admin/scan', { lid }); await sleep(300)
      await until('the scan', async () => !(await f.get('/api/admin/scan')).running, 60000)
    }
  }
  const ours = async (d, q = '') => (await d.get(`/api/items?limit=200${q}`)).items.filter(i => i.ref.startsWith('~fed:'))
  const film = async title => (await ours(f, `&lib=${encodeURIComponent('~fed:' + lid)}`)).find(i => i.title === title)
  const friend = (what, ok) => until(`~pel: ${what}`, async () => ok(await ours(c)), 30000)
  // The ship keeps an edit when its title goes, so the edits of an earlier run are undone first, and those of this one at the end.
  undo = async () => {
    const all = async i => [i, ...(await Promise.all(((await f.get(`/api/items/${i.ref}`)).children ?? []).map(all))).flat()]
    for (const i of (await Promise.all((await ours(f, `&lib=${encodeURIComponent('~fed:' + lid)}`)).map(all))).flat()) {
      const at = `/api/admin/items/${i.ref.slice(5)}`, { edit: e } = await f.get(at)
      if (e?.title != null || e?.summary != null || e?.labels != null) await f.put(at, { title: null, summary: null, labels: null })
      if (e?.tags?.length) await f.post('/api/admin/tags', { refs: [i.ref], del: e.tags })
      if (e?.art?.poster) await f.del(at + '/art/poster')
    }
  }
  await scan(); await undo()
  const reel = await until('Spare Reel', () => film('Spare Reel')), tin = await until('Tin Harbor', () => film('Tin Harbor'))

  await r.check('a grant of one folder shows the friend what is in it and nothing else', async () => {
    fid = (await f.post('/api/folders', { name: 'Eleven', parent: null })).fid
    await f.post(`/api/folders/${fid}/items`, { add: [reel.ref], del: [] })
    await f.put('/api/admin/shares/~pel', { limits: { libs: [], items: [], folders: [fid], age: null, unrated: true, allow: [], block: ['adult'], downloads: false, height: null, streams: null, until: null }, comet: false })
    await until('the share is live', async () => {
      const s = (await c.get('/api/admin/friends')).find(x => x.ship === '~fed')?.state
      if (s === 'invited') await c.post('/api/admin/friends/~fed', { accept: true })
      return s === 'live'
    })
    await friend('only Spare Reel', t => t.length === 1 && t[0].ref === reel.ref)
    await f.post(`/api/folders/${fid}/items`, { add: [tin.ref], del: [] })
    await friend('both', t => t.length === 2)
    await f.post(`/api/folders/${fid}/items`, { add: [], del: [tin.ref] })
    await friend('Spare Reel alone again', t => t.length === 1 && t[0].ref === reel.ref)
    must(!(await c.get('/api/folders')).some(x => x.name === 'Eleven'), 'the name of the folder crossed')
    must((await c.get(`/api/items/${tin.ref}`, { raw: true })).status === 404, 'a page outside the folder opens')
  })

  // the middle colour of a picture
  const colour = b => [...execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: b })]
  const red = p => p[0] > 180 && p[1] < 70 && p[2] < 70
  let last = ''
  const isRed = () => until('the red poster on ~pel', async () => { const p = await poster(); return p && red(p) }, 60000).catch(e => { throw new Error(`${e.message}: ${last}`) })
  const poster = async () => {
    const it = (await ours(c)).find(i => i.title === 'Spare Reel' || i.title === 'My Own Name'); if (!it?.art?.poster) { last = `no poster in ${JSON.stringify(it)}`; return null }
    const a = await c.get(`${it.art.poster}?w=300`, { raw: true })
    if (!a.ok) { last = `${a.status} ${await a.text()} for ${it.art.poster}`; return null }
    const p = colour(Buffer.from(await a.arrayBuffer())); last = `colour ${p}`; return p
  }
  await r.check("a poster of the owner's own is seen by the friend", async () => {
    const pic = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=600x900', '-frames:v', '1', '-f', 'mjpeg', '-'])
    const a = await fetch(`${fed.url}/api/admin/items/${reel.ref.slice(5)}/art/poster`, { method: 'PUT', headers: { 'X-Kinora': '1', Cookie: f.cookie, 'Content-Type': 'image/jpeg' }, body: pic })
    must(a.ok, `the upload: ${a.status} ${await a.clone().text()}`)
    await isRed()
  })

  await r.check('an edit, a tag and the poster stay when the file is renamed and scanned again', async () => {
    await f.put(`/api/admin/items/${reel.ref.slice(5)}`, { title: 'My Own Name', summary: 'Mine.' })
    await f.post('/api/admin/tags', { refs: [reel.ref], add: ['Keeper'] })
    await friend('the new name', t => t.length === 1 && t[0].title === 'My Own Name')
    renameSync(join(dir, 'Spare Reel (2021)'), join(dir, 'Another Reel (1984)'))
    renameSync(join(dir, 'Another Reel (1984)/Spare Reel (2021).mkv'), join(dir, 'Another Reel (1984)/Another Reel (1984).mkv'))
    await scan()
    const now = await until('the film by its own name', () => film('My Own Name'), 30000)
    must(!(await film('Another Reel')), 'the name of the file won')
    const d = await f.get(`/api/items/${now.ref}`), e = (await f.get(`/api/admin/items/${now.ref.slice(5)}`)).edit
    must(d.summary === 'Mine.', `the summary is ${d.summary}`)
    must(e.tags?.includes('Keeper'), `the tags are ${JSON.stringify(e.tags)}`)
    await friend('still in the folder', t => t.length === 1 && t[0].title === 'My Own Name')
    await isRed()
    return now.ref === reel.ref ? 'the same id' : 'a new id'
  })

  await r.check('a hidden episode stays hidden under a new number, until the owner lets go of the limit', async () => {
    const show = await until('the show', async () => (await ours(f, `&lib=${encodeURIComponent('~fed:' + lid)}`)).find(i => i.kind === 'show'))
    const eps = async i => i.kind === 'episode' ? [i] : (await Promise.all(((await f.get(`/api/items/${i.ref}`)).children ?? []).map(eps))).flat()
    const [ep] = await eps(show), at = i => `/api/admin/items/${i.ref.slice(5)}`
    await f.post(`/api/folders/${fid}/items`, { add: [show.ref], del: [] })
    await friend('the show', t => t.some(i => i.ref === show.ref))
    await f.put(at(ep), { labels: ['adult'] })
    await until('the episode is hidden', async () => (await c.get(`/api/items/${ep.ref}`, { raw: true })).status === 404)
    rmSync(join(dir, 'Lodgers (2008)'), { recursive: true })
    await scan()
    renameSync(join(dir, 'Lodgers (2008) - S01E01.mkv'), join(dir, 'Lodgers (2008) - S01E07.mkv'))
    await scan()
    const [now] = await eps((await ours(f, `&lib=${encodeURIComponent('~fed:' + lid)}`)).find(i => i.kind === 'show'))
    const page = async () => (await c.get(`/api/items/${now.ref}`, { raw: true })).status
    const gone = async () => (await f.get(at(now))).held.filter(h => h.gone)
    const hidden = async when => {
      must((await gone()).some(h => h.labels.includes('adult')), `${when}: no limit is held`)
      must(await page() === 404, `${when}: the friend can open it`)
    }
    must(now.ref !== ep.ref, 'the new number gave the same id, so this checks nothing')
    await hidden('under the new number')
    // without the owner's own label only the held limit is left, and a scan must not drop it
    await f.put(at(now), { labels: null }); await scan(); await hidden('without the edit')
    const w = await f.post('/api/admin/would', { release: { iid: now.ref.slice(5), labels: ['adult'] } })
    must(w.ships['~pel']?.gain?.count > 0, `the owner is not told that ~pel gains: ${JSON.stringify(w)}`)
    await f.post(at(now) + '/release', { labels: ['adult'] })
    await until('the friend can open it', async () => await page() === 200, 30000)
    await scan()
    must(!(await gone()).length && await page() === 200, 'the limit came back with a scan')
  })
} finally {
  const quiet = p => p?.catch(e => console.log(`clean up: ${e.message}`))
  if (f) {
    await quiet(f.del('/api/admin/shares/~pel', { raw: true }))
    if (undo) await quiet(undo())
    if (fid) await quiet(f.del(`/api/folders/${fid}`))
    if (lid) await quiet(f.del(`/api/admin/libraries/${lid}`))
  }
  await Promise.all([fed.stop(), pel.stop()]); rmSync(dir, { recursive: true, force: true })
}
await sleep(100)
process.exit(r.done())
