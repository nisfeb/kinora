// M1 gate: watch at home. Needs: fleet up kinora-pair, scripts/deploy.sh fed,
// npm run build in client/. A ship as the argument runs it there, and `dur` has
// an ordinary Vere. Every fixture that a browser can take plays, the picture
// matches the clock, and a seek lands within a second and a half.
import { Gateway, addLibraries, browser, page, playing, seek, report, sleep, shown } from './lib.mjs'
const r = report(), gw = new Gateway(process.argv[2] || 'fed'), b = await browser()
try {
  await gw.start({ fresh: true })
  const c = await gw.owner()
  let items
  await r.check('scan', async () => { items = await addLibraries(c); return `${items.length} titles` })
  const by = t => { const i = items.find(x => x.title === t); if (!i) throw new Error(`no item ${t}`); return i }
  await r.check('titles', async () => items.map(i => i.title).sort().join(', '))
  await r.check('library page shows posters', async () => {
    const p = await page(b, gw, c); await p.getByText('Harbor Lights').first().waitFor({ timeout: 10000 })
    if (p.errors.length) throw new Error(p.errors[0]); await p.context().close()
  })
  const show = await c.get('/api/items/' + by('Tide Pool').ref)
  const season = await c.get('/api/items/' + show.children[0].ref)
  const films = [['Harbor Lights', 60], ['Night Ferry', 87], ['Glass Garden', 33], ['Quiet Storm', 41], ['Long Road', 1111], ['No Info Here', 20]]
    .map(([t, at]) => [t, by(t).ref, at]).concat([['Tide Pool S1E1', season.children[0].ref, 25]])
  for (const [title, ref, at] of films) await r.check(`plays: ${title}`, async () => {
    const p = await page(b, gw, c)
    try {
      await p.goto(`${gw.url}/#/play/${encodeURIComponent(ref)}?at=0`)
      await playing(p)
      const ms = [await seek(p, at), await seek(p, 5), await seek(p, at * 0.7)]
      await playing(p)
      if (p.errors.length) throw new Error(p.errors[0])
      return `seeks ${ms.join(', ')} ms`
    } finally { await p.context().close() }
  })
  await r.check('resumes where it stopped', async () => {
    const ref = by('Harbor Lights').ref
    const p = await page(b, gw, c); await p.goto(`${gw.url}/#/play/${encodeURIComponent(ref)}?at=0`); await playing(p)
    await seek(p, 40); await sleep(1500); await p.goto(gw.url + '/#/'); await sleep(1500); await p.context().close()
    const w = (await c.get('/api/items/' + ref)).watch
    if (!w || Math.abs(w.pos - 41500) > 3000) throw new Error(`position ${JSON.stringify(w)}`)
  })
  await r.check('no cookie, no media', async () => {
    const x = gw.client()
    for (const u of ['/api/home', '/api/items', '/api/items/' + by('Harbor Lights').ref, '/api/admin/libraries', '/api/events'])
      { const s = (await x.get(u, { raw: true })).status; if (s !== 401) throw new Error(`${u} gave ${s}`) }
  })
} finally { await b.close(); await gw.stop() }
process.exit(r.done())
