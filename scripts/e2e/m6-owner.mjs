// M6 gate: every owner tool driven in the browser, with its effect checked on
// the other ship. ~fed has the films, ~pel is the friend. Needs what the M2
// gate needs. M6_SHOTS=<dir> keeps a picture after each step.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Gateway, MEDIA, addLibraries, browser, page, playing, report, shown, sleep, until } from './lib.mjs'

const r = report(), fed = new Gateway('fed'), pel = new Gateway('pel')
const must = (ok, what) => { if (!ok) throw new Error(what) }
const dir = mkdtempSync(join(tmpdir(), 'kinora-m6-')), SHOTS = process.env.M6_SHOTS
let b
try {
  // a library of its own, in a folder the picker can reach
  cpSync(join(MEDIA, 'Movies/Paper Moons (2019)/Paper Moons (2019).mkv'), join(dir, 'Extra/Spare Reel (2021)/Spare Reel (2021).mkv'), { recursive: true })
  await Promise.all([fed.start({ fresh: true }), pel.start({ fresh: true })])
  const f = await fed.owner(), c = await pel.owner()
  await addLibraries(f)
  await f.del('/api/admin/shares/~pel', { raw: true })
  for (const p of await f.get('/api/admin/profiles')) if (!p.owner) await f.del(`/api/admin/profiles/${p.id}`)
  for (const l of await f.get('/api/admin/libraries')) if (l.name === 'Spare') await f.del(`/api/admin/libraries/${l.lid}`)
  await until('no share', async () => !(await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'live'))

  b = await browser()
  const F = await page(b, fed, f), C = await page(b, pel, c)
  let n = 0
  const shot = async (p, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: join(SHOTS, `${String(++n).padStart(2, '0')}-${name}.png`) }) } }
  const go = (p, gw, at) => p.goto(`${gw.url}/#/${at}`)
  const btn = (p, name) => p.getByRole('button', { name, exact: true }).click()
  // Save waits for the answer to who sees more, because a save before it asks first. A change that lets someone see more asks once more.
  const saveEdit = async (page, d) => {
    await d.getByText(/No profile or friend sees more|will see \d+ more|will no longer see/).first().waitFor()
    await d.getByRole('button', { name: 'Save', exact: true }).click()
    const sure = page.getByRole('alertdialog', { name: 'This lets people see more' })
    await sure.waitFor({ timeout: 1500 }).then(() => sure.getByRole('button', { name: 'Save and let them see it' }).click(), () => {})
    await d.waitFor({ state: 'hidden' })
  }
  const sw = (d, name, on) => d.getByRole('switch', { name, exact: true }).setChecked(on)
  const sure = (p, name) => p.getByRole('alertdialog').getByRole('button', { name }).click()
  const titles = async d => (await d.get('/api/items?limit=200')).items.filter(i => i.ref.startsWith('~fed:')).map(i => i.title)
  const sees = (d, want, not, ms = 20000) => until(`${want} and not ${not}`, async () => { const t = await titles(d); return want.every(x => t.includes(x)) && not.every(x => !t.includes(x)) }, ms)
  const refOf = async t => (await f.get('/api/items?limit=200')).items.find(i => i.title === t).ref
  // opens: the change shows ~pel more, so the form asks first
  const share = async (edit, opens) => {
    await go(F, fed, 'owner/sharing'); await btn(F, 'Edit share with ~pel')
    const d = F.getByRole('dialog', { name: 'Edit share with ~pel' })
    await edit(d); await d.getByRole('button', { name: 'Save share' }).click()
    if (opens) { await F.getByRole('alertdialog').getByText(opens).first().waitFor(); await sure(F, /^Save/) }
    await d.waitFor({ state: 'hidden' })
  }

  await r.check('a library is added with the folder picker and scanned', async () => {
    await go(F, fed, 'owner/libraries'); await btn(F, 'Add a library')
    const d = F.getByRole('dialog', { name: 'Add a library' }), pick = F.getByRole('dialog', { name: 'Choose a folder' })
    await d.getByLabel('Name').fill('Spare'); await d.getByRole('button', { name: 'Add a folder' }).click()
    for (const x of join(dir, 'Extra').split('/').filter(Boolean)) await pick.getByRole('button', { name: x, exact: true }).click()
    await pick.getByRole('button', { name: 'Use this folder' }).click()
    await d.getByRole('button', { name: 'Add library' }).click(); await d.waitFor({ state: 'hidden' })
    if (await F.getByRole('button', { name: 'Scan Spare now' }).isEnabled()) await btn(F, 'Scan Spare now')
    await until('the film', async () => (await titles(f)).includes('Spare Reel'), 60000)
    await shot(F, 'libraries')
  })
  await r.check('an invitation is sent, answered and followed by the films', async () => {
    await go(F, fed, 'owner/sharing'); await btn(F, 'Share with a ship')
    const d = F.getByRole('dialog', { name: 'Share with a ship' })
    await d.getByLabel('Ship name').fill('~pel'); await sw(d, 'Every library', true)
    await shot(F, 'share-form')
    await d.getByRole('button', { name: 'Save share' }).click(); await d.waitFor({ state: 'hidden' })
    await until('the invitation', async () => (await c.get('/api/admin/friends')).some(x => x.ship === '~fed' && x.state === 'invited'))
    must((await titles(c)).length === 0, 'films are there before the answer')
    await go(C, pel, 'owner/sharing'); await shot(C, 'invitation'); await btn(C, 'Accept the share from ~fed')
    await sees(c, ['Paper Moons', 'Quiet Storm', 'Spare Reel', 'Tide Pool'], [])
    await go(C, pel, `i/${encodeURIComponent(await refOf('Spare Reel'))}`)
    await C.locator('.info h1', { hasText: 'Spare Reel' }).waitFor(); await shot(C, 'friend-film')
  })
  await r.check('an edited share hides films on the other ship, and the preview says the same', async () => {
    await share(async d => { await sw(d, 'Limit by age rating', true); await d.getByLabel('Highest age that may be shown').fill('10') })
    await sees(c, ['Paper Moons', 'Harbor Lights'], ['Quiet Storm', 'Iron Valley', 'Night Ferry', 'Spare Reel'])
    await btn(F, 'Preview what ~pel sees')
    const list = F.getByRole('dialog', { name: 'What ~pel sees' }).getByRole('list', { name: 'Titles' })
    await list.getByText('Paper Moons').waitFor(); await shot(F, 'preview')
    const said = (await list.locator('b').allTextContents()).sort(), real = (await titles(c)).sort()
    must(said.join() === real.join(), `the preview says ${said}, the friend has ${real}`)
    return said.join(', ')
  })
  await r.check("an edited film changes on the other ship", async () => {
    const ref = await refOf('Paper Moons')
    const edit = async (rating, title) => {
      await go(F, fed, `i/${encodeURIComponent(ref)}`); await btn(F, 'Edit details')
      const d = F.getByRole('dialog'); await d.getByLabel('Title', { exact: true }).fill(title); await d.getByLabel('Age rating', { exact: true }).fill(rating)
      await saveEdit(F, d)
    }
    await edit('R', 'Paper Moons'); await sees(c, ['Harbor Lights'], ['Paper Moons'])
    await edit('G', 'Paper Suns'); await sees(c, ['Paper Suns'], ['Paper Moons'])
    await f.put(`/api/admin/items/${ref.slice(5)}`, { title: null, rating: null })
    await sees(c, ['Paper Moons'], ['Paper Suns'])
  })
  await r.check('a stream is seen and stopped, and the friend stops playing', async () => {
    const ref = await refOf('Harbor Lights')
    await go(C, pel, `play/${encodeURIComponent(ref)}?at=0`); await playing(C)
    await go(F, fed, 'owner/streams')
    await F.locator('.oc', { hasText: 'Friend ~pel' }).filter({ hasText: 'Harbor Lights' }).waitFor({ timeout: 15000 }); await shot(F, 'streams')
    await btn(F, 'Stop the stream of ~pel'); await sure(F, 'Stop stream')
    const t = Date.now(); let last = -1, still = 0
    await until('the picture stands still', async () => { const s = await shown(C); still = !s || s.time === last ? still + 1 : 0; last = s?.time; return still >= 4 }, 120000, 500)
    await shot(C, 'stopped')
    must(!(await f.get('/api/admin/streams')).some(s => s.ship === '~pel'), 'the stream is open again')
    await go(C, pel, '')
    return `after ${Math.round((Date.now() - t) / 1000)} s`
  })
  await r.check('downloads: refused, then allowed, and the file is whole', async () => {
    const ref = await refOf('Harbor Lights'), film = `i/${encodeURIComponent(ref)}`, url = `/api/download/${encodeURIComponent(ref)}`
    const no = await c.get(url, { raw: true }); must(no.status === 403, `a download with none allowed: ${no.status}`)
    await go(C, pel, film); await C.locator('.info h1').waitFor()
    must(await C.getByRole('link', { name: /^Download/ }).count() === 0, 'a download is offered')
    await share(d => sw(d, 'Allow downloads', true))
    await until('allowed', async () => (await c.get('/api/admin/friends')).find(x => x.ship === '~fed')?.downloads)
    await C.reload(); const link = C.getByRole('link', { name: /^Download/ }); await link.waitFor(); await shot(C, 'download')
    const [d] = await Promise.all([C.waitForEvent('download'), link.click()])
    const to = join(dir, 'got.mp4'); await d.saveAs(to)
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_format', '-show_streams', to]))
    const want = (await f.get(`/api/items/${ref}`)).duration, got = probe.format.duration * 1000
    must(probe.streams.some(s => s.codec_type === 'video') && probe.streams.some(s => s.codec_type === 'audio'), 'a track is missing')
    must(Math.abs(got - want) < 1000, `it lasts ${got} ms and the film ${want}`)
    execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', to, '-f', 'null', '-'])
    await until('its slot is free', async () => !(await f.get('/api/admin/streams')).length)
    return `${d.suggestedFilename()}, ${(statSync(to).size / 1e6).toFixed(1)} MB`
  })
  const tab = fed.client()
  await r.check('a profile with limits is made, and a device is paired to it', async () => {
    await go(F, fed, 'owner/profiles'); await btn(F, 'Add a profile')
    const d = F.getByRole('dialog', { name: 'Add a profile' })
    await d.getByLabel('Name').fill('Junior'); await sw(d, 'Every library', true); await sw(d, 'Limit by age rating', true); await d.getByLabel('Highest age that may be shown').fill('7')
    await d.getByRole('button', { name: 'Save' }).click(); await d.waitFor({ state: 'hidden' }); await shot(F, 'profiles')
    const { code, poll } = await tab.post('/api/pair', { name: 'tablet' })
    await go(F, fed, 'owner/devices'); await btn(F, 'Pair a device')
    const p = F.getByRole('dialog', { name: 'Pair a device' })
    await p.getByLabel('Code on the device').fill(code); await p.getByLabel('Name for the device').fill('Kitchen tablet'); await sw(p, 'Junior', true)
    await p.getByRole('button', { name: 'Pair device' }).click(); await p.waitFor({ state: 'hidden' }); await shot(F, 'devices')
    must((await tab.get(`/api/pair/${poll}`)).state === 'ok', 'the device is not let in')
    const mine = (await tab.get('/api/me')).profiles; must(mine.length === 1 && mine[0].name === 'Junior', 'it has other profiles')
    await tab.post('/api/profile', { id: mine[0].id }); await sees(tab, ['Paper Moons', 'Tide Pool'], ['Harbor Lights', 'Quiet Storm'])
  })
  await r.check('a removed device is signed out', async () => {
    await btn(F, 'Remove Kitchen tablet'); await sure(F, 'Remove device')
    await until('signed out', async () => (await tab.get('/api/home', { raw: true })).status === 401, 5000)
  })
  await r.check('settings are kept and the status is good', async () => {
    const was = await f.get('/api/admin/settings')
    await go(F, fed, 'owner/settings'); await F.getByLabel('Cache size in GiB').fill('3'); await btn(F, 'Save settings')
    await until('saved', async () => (await f.get('/api/admin/settings')).cacheGiB === 3)
    await f.put('/api/admin/settings', { cacheGiB: was.cacheGiB })
    await go(F, fed, 'owner/status'); await F.locator('.st').first().waitFor(); await shot(F, 'status')
    must(await F.locator('.st .dot.bad').count() === 0, 'something is missing')
  })
  await r.check('a removed library goes from the other ship too', async () => {
    await share(d => sw(d, 'Limit by age rating', false), '~pel'); await sees(c, ['Spare Reel'], [])
    await go(F, fed, 'owner/libraries'); await btn(F, 'Remove Spare'); await sure(F, 'Remove library')
    await sees(c, ['Paper Moons'], ['Spare Reel'])
  })
  await r.check('a friend who leaves has nothing', async () => {
    await go(C, pel, 'owner/sharing'); await btn(C, 'Leave the share from ~fed'); await sure(C, 'Leave share')
    await until('nothing', async () => !(await titles(c)).length)
    await until('the owner sees it', async () => !(await f.get('/api/admin/shares')).some(s => s.ship === '~pel' && s.accepted))
  })
  await r.check('a revoked share takes everything back', async () => {
    await f.put('/api/admin/shares/~pel', { limits: { libs: null, items: [], age: null, unrated: true, allow: [], block: [], downloads: false, height: null, streams: null, until: null }, comet: false })
    await until('live', async () => {
      const s = (await c.get('/api/admin/friends')).find(x => x.ship === '~fed')?.state
      if (s === 'invited') await c.post('/api/admin/friends/~fed', { accept: true })
      return s === 'live' && (await titles(c)).length
    })
    await go(F, fed, 'owner/sharing'); await F.reload(); await btn(F, 'Revoke share with ~pel'); await sure(F, 'Revoke share')
    await until('nothing', async () => !(await titles(c)).length)
    must((await c.get(`/api/items/${await refOf('Paper Moons')}`, { raw: true })).status === 404, 'a page still opens')
  })
  await r.check('no page had an error', () => must(!F.errors.length && !C.errors.length, [...F.errors, ...C.errors].join('; ')))
} finally { await b?.close(); await Promise.all([fed.stop(), pel.stop()]); rmSync(dir, { recursive: true, force: true }) }
await sleep(100)
process.exit(r.done())
