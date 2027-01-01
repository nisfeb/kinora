import { expect, owner, test, tool } from './fixture'

const H = { 'X-Kinora': '1' }
const enc = encodeURIComponent
const REF = '~fed:lantern'
const play = (ref: string) => '/#/play/' + enc(ref) + '?at=0'
const time = (page: any) => page.evaluate(() => (window as any).__player?.currentTime)
const on = async (page: any, extra: object = {}) => {
  await page.request.post('/mock/config', { data: { subsKey: true, ...extra } })
  await page.request.put('/api/admin/settings', { headers: H, data: { subs: true } })
}
// by touch on the phone project, by mouse on the desktop one
const press = (page: any, l: any) => (test.info().project.name === 'phone' ? l.tap() : l.click())
const panel = (page: any) => page.getByRole('dialog', { name: /^Subtitles for/ })
const open = async (page: any) => { await page.goto('/#/i/' + enc(REF)); await press(page, page.locator('.actions').getByRole('button', { name: 'Edit', exact: true })); await press(page, page.getByRole('menuitem', { name: 'Find subtitles online' })); await expect(panel(page)).toBeVisible() }

test.beforeEach(async ({ page }) => { await owner(page, 'owner') })

test('only the owner profile is let in, and the mock says nothing else', async ({ page }) => {
  await on(page)
  const get = (u: string) => page.request.get('/api/subs/' + u)
  expect((await get(enc(REF))).status()).toBe(200)
  expect((await get(enc('~fed:nosuchthing'))).status()).toBe(404)
  expect((await get(enc('~pel:lantern'))).status()).toBe(404)
  await page.request.post('/api/profile', { headers: H, data: { id: 'guest' } })
  const seen = [await get(enc(REF)), await get(enc('~fed:nosuchthing'))]
  for (const r of seen) { expect(r.status()).toBe(403); expect((await r.json()).error).toBe('forbidden') }
  expect((await page.request.post('/api/subs/' + enc(REF), { headers: H, data: { lang: 'en', file: 11 } })).status()).toBe(403)
  expect((await page.request.delete('/api/subs/' + enc(REF) + '?lang=en&file=11', { headers: H })).status()).toBe(403)
  await page.goto('/#/i/' + enc(REF))
  await expect(page.locator('.info h1')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
  await page.goto(play(REF))
  await expect.poll(() => time(page)).toBeGreaterThan(0.3)
  await page.mouse.move(50, 50)
  await page.getByRole('button', { name: /^Subtitles/ }).click()
  await expect(page.getByRole('menuitemradio', { name: /Find online/ })).toHaveCount(0)
})

test('the settings switch needs a key, and turns the search on', async ({ page }) => {
  await page.goto('/#/owner/settings')
  const sw = page.getByRole('switch', { name: 'Find subtitles online (OpenSubtitles)' })
  await expect(sw).toBeDisabled()
  await expect(page.getByText('Needs a key set in the config file').last()).toBeVisible()
  await page.request.post('/mock/config', { data: { subsKey: true } })
  await page.reload()
  await expect(sw).toBeEnabled()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await press(page, sw)
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await press(page, page.getByRole('button', { name: 'Save settings' }))
  await expect(page.getByRole('status').filter({ hasText: 'Settings saved' }).first()).toBeVisible()
  expect(await (await page.request.get('/api/admin/settings')).json()).toMatchObject({ subs: true, subsKey: true })
})

test('the title page: search, download, see it kept, remove it', async ({ page, csp }) => {
  await on(page)
  await open(page)
  const list = page.getByRole('list', { name: 'Subtitles found' })
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(page.getByText('Downloads left today: 20.')).toBeVisible()
  await expect(page.getByText(/for the hard of hearing · 420 downloads/)).toBeVisible()
  await page.screenshot({ path: `/tmp/subs-shots/item-${test.info().project.name}.png` })
  await press(page, list.getByRole('button', { name: /^Download Harbor.Lights.2001.1080p/ }))
  await expect(page.getByRole('status').filter({ hasText: 'Subtitle added' }).first()).toBeVisible()
  await expect(page.getByText('Downloads left today: 19.')).toBeVisible()
  await expect(list.getByRole('button', { name: /^Kept: Harbor.Lights.2001.1080p/ })).toBeDisabled()
  const kept = page.getByRole('list', { name: 'Subtitles kept' })
  await expect(kept.getByRole('listitem')).toHaveCount(1)
  // a second search for another language keeps the list of what is kept
  await page.getByLabel('Language').fill('fr')
  await press(page, page.getByRole('button', { name: 'Search' }))
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(kept.getByRole('listitem')).toHaveCount(1)
  await press(page, kept.getByRole('button', { name: /^Remove EN subtitle 11/ }))
  await expect(kept).toHaveCount(0)
  await page.getByLabel('Language').fill('not a code')
  await press(page, page.getByRole('button', { name: 'Search' }))
  await expect(page.getByRole('alert')).toContainText('A language is a code')
  await press(page, page.getByRole('button', { name: 'Close' }))
  await expect(panel(page)).toHaveCount(0)
})

test('no key: nothing can be asked, and the page says why', async ({ page }) => {
  await open(page)
  await expect(page.getByText(/No OpenSubtitles key is set in the config file/)).toBeVisible()
  await expect(page.getByLabel('Language')).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Subtitles found' })).toHaveCount(0)
  await page.screenshot({ path: `/tmp/subs-shots/nokey-${test.info().project.name}.png` })
})

test('a key with the switch off says to switch it on', async ({ page }) => {
  await page.request.post('/mock/config', { data: { subsKey: true } })
  await open(page)
  await expect(page.getByText(/switched off\. Switch them on/)).toBeVisible()
  await expect(page.getByLabel('Language')).toHaveCount(0)
})

test('nothing found says so and lets the owner try another language', async ({ page }) => {
  await on(page, { subsScenario: 'none' })
  await open(page)
  await expect(page.getByText('Nothing found for this language. Try another code.')).toBeVisible()
  await expect(page.getByLabel('Language')).toBeVisible()
  await page.screenshot({ path: `/tmp/subs-shots/none-${test.info().project.name}.png` })
})

test('the daily limit is said, and no download can be started', async ({ page }) => {
  await on(page, { subsScenario: 'daily' })
  await open(page)
  await expect(page.getByText(/The downloads of the day are used up\. They come back at/)).toBeVisible()
  await expect(page.getByRole('list', { name: 'Subtitles found' }).getByRole('button').first()).toBeDisabled()
  await page.screenshot({ path: `/tmp/subs-shots/daily-${test.info().project.name}.png` })
})

test('a download that fails says so, keeps the panel and can be tried again', async ({ page }) => {
  await on(page, { subsScenario: 'fail' })
  await open(page)
  const first = page.getByRole('list', { name: 'Subtitles found' }).getByRole('button').first()
  await press(page, first)
  await expect(page.getByRole('alert')).toContainText('OpenSubtitles did not answer')
  await expect(first).toBeEnabled()
  await expect(page.getByRole('list', { name: 'Subtitles kept' })).toHaveCount(0)
  await page.screenshot({ path: `/tmp/subs-shots/fail-${test.info().project.name}.png` })
  await page.request.post('/mock/config', { data: { subsScenario: 'ok' } })
  await press(page, first)
  await expect(page.getByRole('list', { name: 'Subtitles kept' }).getByRole('listitem')).toHaveCount(1)
})

test('the player: the menu finds subtitles, the stream starts again at its place with the new track last, and remove puts it right', async ({ page, csp }) => {
  await on(page)
  const bodies: any[] = []
  page.on('request', r => { if (r.url().endsWith('/api/play') && r.method() === 'POST') bodies.push(r.postDataJSON()) })
  await page.goto(play('~fed:vesper'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await page.mouse.move(50, 50)
  await press(page, page.getByRole('button', { name: /^Subtitles/ }))
  await press(page, page.getByRole('menuitemradio', { name: /Find online/ }))
  await expect(panel(page)).toBeVisible()
  // the keys of the player are dead while the panel is open: Space types nothing here and does not pause
  const t0 = await time(page)
  await page.getByLabel('Language').focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('k')
  expect(await page.evaluate(() => (window as any).__player.paused)).toBe(false)
  await page.getByLabel('Language').fill('en')
  await press(page, page.getByRole('button', { name: /^Download Harbor.Lights.2001.1080p/ }))
  await expect(page.getByRole('list', { name: 'Subtitles kept' }).getByRole('listitem')).toHaveCount(1)
  await expect.poll(() => bodies.length).toBe(2)
  expect(bodies[1].at).toBeGreaterThanOrEqual(Math.floor(t0 * 1000) - 500)
  await page.screenshot({ path: `/tmp/subs-shots/player-${test.info().project.name}.png` })
  // select the new track (the last), then remove it
  await press(page, page.getByRole('button', { name: 'Close' }))
  await expect(panel(page)).toHaveCount(0)
  await page.mouse.move(60, 60)
  await press(page, page.getByRole('button', { name: /^Subtitles/ }))
  await press(page, page.getByRole('menuitemradio', { name: /^EN · file / }))
  await expect.poll(() => page.evaluate(() => [...(window as any).__player.querySelectorAll('track')].filter((t: any) => t.track.mode === 'showing').length)).toBe(1)
  await page.mouse.move(70, 70)
  await press(page, page.getByRole('button', { name: /^Subtitles/ }))
  await press(page, page.getByRole('menuitemradio', { name: /Find online/ }))
  await press(page, page.getByRole('button', { name: /^Remove EN subtitle/ }))
  await expect(page.getByRole('list', { name: 'Subtitles kept' })).toHaveCount(0)
  await expect.poll(() => bodies.length).toBe(3)
  // Escape closes the panel and does not leave the player
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(page).toHaveURL(/#\/play\//)
  await expect.poll(() => page.evaluate(() => [...(window as any).__player.querySelectorAll('track')].filter((t: any) => t.track.mode === 'showing').length)).toBe(0)
  await expect.poll(() => time(page)).toBeGreaterThan(t0)
})

test('the player keeps the chosen track by its file when others come and go in another tab, and each track has its own name', async ({ page, csp }) => {
  await on(page)
  const ref = '~fed:vesper', H = { 'X-Kinora': '1' }
  const found = (await (await page.request.get('/api/subs/' + encodeURIComponent(ref) + '?lang=en')).json()).results.map((r: any) => r.file)
  const add = (file: number) => page.request.post('/api/subs/' + encodeURIComponent(ref), { headers: H, data: { lang: 'en', file } })
  await add(found[0]); await add(found[1])
  await page.goto(play(ref))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await page.mouse.move(50, 50)
  await press(page, page.getByRole('button', { name: /^Subtitles/ }))
  const names = await page.getByRole('menuitemradio').allTextContents()
  expect(names.filter(n => n.startsWith('EN · file ')).length).toBe(2)
  expect(new Set(names).size).toBe(names.length)
  await press(page, page.getByRole('menuitemradio', { name: 'EN · file ' + found[1] }))
  const shown = () => page.evaluate(() => [...(window as any).__player.querySelectorAll('track')].filter((t: any) => t.track.mode === 'showing').map((t: any) => t.label))
  await expect.poll(shown).toEqual(['EN · file ' + found[1]])
  // another tab adds a track and removes the first one
  await add(found[2])
  await page.request.delete('/api/subs/' + encodeURIComponent(ref) + '?lang=en&file=' + found[0], { headers: H })
  await page.mouse.move(60, 60)
  await press(page, page.getByRole('button', { name: /^Subtitles/ }))
  await press(page, page.getByRole('menuitemradio', { name: /Find online/ }))
  await expect(page.getByRole('list', { name: 'Subtitles kept' }).getByRole('listitem')).toHaveCount(2)
  await press(page, page.getByRole('button', { name: new RegExp('^Remove EN subtitle ' + found[2]) }))
  await expect(page.getByRole('list', { name: 'Subtitles kept' }).getByRole('listitem')).toHaveCount(1)
  await expect.poll(shown).toEqual(['EN · file ' + found[1]]) // still the one that was chosen
})

test('a search keeps the form on the page, and the keyboard stays in it', async ({ page }) => {
  await on(page)
  await page.goto('/#/i/' + enc(REF))
  await tool(page, 'Find subtitles online')
  const lang = page.getByLabel('Language')
  await expect(lang).toBeFocused()
  await lang.fill('fr')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('list', { name: 'Subtitles found' })).toBeVisible()
  await expect(lang).toBeFocused()
  await expect(lang).toHaveValue('fr')
})

// The other copy numbers its subtitles from 0, and has no track from the internet. `subs` is what its play lists.
async function otherCopy(page: any, subs: object[]) {
  let n = 0
  await page.route('**/api/play', async (r: any) => {
    if (r.request().method() !== 'POST') return r.continue()
    const res = await r.fetch(), b = await res.json()
    if (n++) b.play.subs = subs
    return r.fulfill({ response: res, json: b })
  })
  return () => n
}
const shownLangs = (page: any) => page.evaluate(() => [...(window as any).__player.querySelectorAll('track')].filter((t: any) => t.track.mode === 'showing').map((t: any) => t.srclang))
async function toOtherCopy(page: any) {
  await page.mouse.move(50, 50)
  await press(page, page.getByRole('button', { name: /^Version/ }))
  await press(page, page.getByRole('menuitemradio').nth(1))
}

test('another copy keeps the language of a track from the internet, and a first track numbered 0 is found', async ({ page, csp }) => {
  await on(page)
  const ref = '~fed:vesper'
  const found = (await (await page.request.get('/api/subs/' + encodeURIComponent(ref) + '?lang=en')).json()).results.map((r: any) => r.file)
  await page.request.post('/api/subs/' + encodeURIComponent(ref), { headers: { 'X-Kinora': '1' }, data: { lang: 'en', file: found[0] } })
  const opened = await otherCopy(page, [{ n: 0, lang: 'eng', title: 'English', forced: false, kind: 'text' }, { n: 1, lang: 'fra', title: 'Francais', forced: false, kind: 'text' }])
  await page.goto(play(ref))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  await press(page, page.getByRole('button', { name: /^Subtitles/ }))
  await press(page, page.getByRole('menuitemradio', { name: 'EN · file ' + found[0] }))
  await expect.poll(() => shownLangs(page)).toEqual(['en'])
  await toOtherCopy(page)
  await expect.poll(opened).toBe(2)
  await expect.poll(() => shownLangs(page)).toEqual(['eng']) // the first track of the other copy, number 0, with a longer code
})

test('another copy: a built-in track that is the first one, number 0, is still chosen', async ({ page, csp }) => {
  await on(page)
  const opened = await otherCopy(page, [{ n: 0, lang: 'eng', title: 'English', forced: false, kind: 'text' }])
  await page.goto(play('~fed:vesper'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(50, 50)
  await press(page, page.getByRole('button', { name: /^Subtitles/ }))
  await press(page, page.getByRole('menuitemradio', { name: /English/ }))
  await expect.poll(() => shownLangs(page)).toEqual(['eng'])
  await toOtherCopy(page)
  await expect.poll(opened).toBe(2)
  await expect.poll(() => shownLangs(page)).toEqual(['eng'])
})
