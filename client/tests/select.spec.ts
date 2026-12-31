import { Page } from '@playwright/test'
import { expect, musicTest, owner, test } from './fixture'

const LIB = '/#/lib/' + encodeURIComponent('~fed:movies')
const H = { 'X-Kinora': '1' }
const cards = (page: Page) => page.locator('.grid .card')
const picked = (page: Page) => page.locator('.grid .card[aria-checked="true"]')
const num = (page: Page) => page.locator('.selnum')
const btn = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const select = (page: Page) => page.locator('.selbtn').click()
const refs = (page: Page) => picked(page).evaluateAll(l => l.map(c => (c as HTMLElement).dataset.fk))

// A library of `n` films in pages, as the gateway gives them. `n` may change between two answers.
const big = (page: Page, n: (offset: number, limit: number) => number | null) => page.route(/\/api\/items\?/, async r => {
  const u = new URL(r.request().url()), q = u.searchParams, from = Number(q.get('offset')), lim = Number(q.get('limit')), total = n(from, lim)
  if (total === null) return r.fulfill({ status: 503, json: { error: 'ship-down', message: 'The ship is not running.' } })
  u.searchParams.set('offset', '0')
  const b = await (await r.fetch({ url: String(u) })).json()
  const at = (i: number) => q.get('dir') === 'desc' ? total - 1 - i : i
  const items = b.items.length ? Array.from({ length: Math.max(0, Math.min(lim, total - from)) }, (_, i) => ({ ...b.items[at(from + i) % b.items.length], ref: '~fed:many' + at(from + i), title: 'Film ' + at(from + i) })) : []
  await r.fulfill({ json: { ...b, items, total: b.items.length ? total : 0 } })
})

test('a tap opens a title until select mode is on, then it picks, and done opens again', async ({ page, csp }, info) => {
  await owner(page); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await expect(page.locator('.selbar, [role=checkbox]')).toHaveCount(0)
  await select(page)
  await expect(page.locator('.selbtn')).toHaveAttribute('aria-pressed', 'true')
  await expect(num(page)).toHaveText('0 selected')
  await expect(btn(page, 'Add to folder')).toHaveCount(0)
  if (info.project.name === 'phone') { // on the line of the title, and clear of the tools
    const s = (await page.locator('.selbtn').boundingBox())!
    expect(s.y + s.height).toBeLessThanOrEqual((await btn(page, /^Sort/).boundingBox())!.y)
  }
  const tap = (i: number) => info.project.name === 'phone' ? cards(page).nth(i).tap() : cards(page).nth(i).click()
  await tap(0); await tap(2)
  await expect(num(page)).toHaveText('2 selected')
  await expect(cards(page).nth(0)).toBeChecked()
  await expect(cards(page).nth(1)).not.toBeChecked()
  await tap(2)
  await expect(num(page)).toHaveText('1 selected')
  await page.waitForTimeout(450)
  await page.screenshot({ path: `shots/select-${info.project.name}.png` })
  await expect(page).toHaveURL(/#\/lib\//)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  for (const b of await page.locator('.selbar .btn').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  // nothing of the page hides behind the bar
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  expect((await cards(page).last().boundingBox())!.y + (await cards(page).last().boundingBox())!.height).toBeLessThanOrEqual((await page.locator('.selbar').boundingBox())!.y)
  await btn(page, 'Clear').click()
  await expect(num(page)).toHaveText('0 selected')
  await expect(picked(page)).toHaveCount(0)
  await btn(page, 'Done').click()
  await expect(page.locator('.selbar, [role=checkbox]')).toHaveCount(0)
  const title = await cards(page).first().locator('.cap b').textContent()
  await tap(0)
  await expect(page.locator('.info h1')).toHaveText(title!)
})

test('only an owner sees select mode', async ({ page }) => {
  for (const url of [LIB, '/#/all', '/#/search?q=e']) {
    await owner(page, 'guest'); await page.goto(url); await page.reload()
    await expect(cards(page).first()).toBeVisible()
    await expect(page.locator('.selbtn')).toHaveCount(0)
    await owner(page); await page.reload()
    await expect(page.locator('.selbtn')).toHaveCount(1)
  }
})

test('the bar and three rows at the sizes of a small laptop and a big screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop')
  await owner(page)
  for (const [width, height] of [[1366, 650], [1920, 1080]]) {
    await page.setViewportSize({ width, height }); await page.goto(LIB); await page.reload()
    await expect(cards(page).first()).toBeVisible()
    await select(page); await cards(page).nth(1).click()
    await page.waitForTimeout(450)
    await page.screenshot({ path: `shots/select-${width}.png` })
    const tools = (await page.locator('.selacts').boundingBox())!
    expect(tools.height).toBeLessThan(60) // one line
  }
})

test('shift picks a range by mouse and by keyboard, and lets it go again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop')
  await owner(page); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await cards(page).nth(4).click()
  await cards(page).nth(1).click({ modifiers: ['Shift'] })
  await expect(num(page)).toHaveText('4 selected')
  // a range does what was done to its first title
  await cards(page).nth(2).click()
  await expect(num(page)).toHaveText('3 selected')
  await cards(page).nth(3).click({ modifiers: ['Shift'] })
  await expect(num(page)).toHaveText('2 selected')
  await btn(page, 'Clear').click()
  await cards(page).nth(0).focus()
  await page.keyboard.press('Space')
  await expect(cards(page).nth(0)).toBeChecked()
  await page.keyboard.press('Enter')
  await expect(cards(page).nth(0)).not.toBeChecked()
  await page.keyboard.press('Space')
  await cards(page).nth(3).focus()
  await page.keyboard.press('Shift+Space')
  await expect(num(page)).toHaveText('4 selected')
  // Escape goes to the buttons, and from there out. Focus goes back to the last title.
  await page.keyboard.press('Escape')
  await expect(btn(page, /^Select all/)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.selbar')).toHaveCount(0)
  await expect(cards(page).nth(3)).toBeFocused()
})

test('the list view picks too, by the whole row', async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem('kinora.view', 'list'))
  await owner(page); await page.goto(LIB)
  const rows = page.locator('.list tbody tr')
  await expect(rows.first()).toBeVisible()
  await select(page)
  await rows.nth(0).locator('td.c-year').click()
  await rows.nth(2).locator('a').click(info.project.name === 'desktop' ? { modifiers: ['Shift'] } : {})
  await expect(num(page)).toHaveText(info.project.name === 'desktop' ? '3 selected' : '2 selected')
  await expect(rows.nth(0).getByRole('checkbox')).toBeChecked()
  await page.screenshot({ path: `shots/select-${info.project.name}-list.png` })
  await expect(page).toHaveURL(/#\/lib\//)
})

test('the selection stays through more pages and another order', async ({ page }) => {
  await big(page, () => 150)
  await owner(page); await page.goto(LIB)
  await expect(cards(page)).toHaveCount(60)
  await select(page)
  await cards(page).nth(0).click(); await cards(page).nth(1).click()
  while (await cards(page).count() < 150) { await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(50) }
  await cards(page).nth(149).click()
  await expect(num(page)).toHaveText('3 selected')
  expect(await refs(page)).toEqual(['~fed:many0', '~fed:many1', '~fed:many149'])
  await page.evaluate(() => scrollTo(0, 0))
  await btn(page, 'Ascending').click()
  // the first page holds one of them, and the bar says where the others are
  await expect(num(page)).toHaveText('3 selected 2 further down, not loaded yet.')
  expect(await refs(page)).toEqual(['~fed:many149'])
})

test('a filter keeps what was picked and says that it is not shown', async ({ page }, info) => {
  await owner(page); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  const all = (await (await page.request.get('/api/items?lib=~fed:movies&limit=200')).json()).items
  const genre = all[0].genres[0], other = all.findIndex((c: any) => !c.genres.includes(genre))
  await select(page)
  await cards(page).nth(0).click(); await cards(page).nth(other).click()
  await btn(page, 'Genre').click()
  await page.getByRole('menuitemradio', { name: genre, exact: true }).click()
  await expect(num(page)).toHaveText('2 selected 1 from an earlier filter, not shown here.')
  await page.screenshot({ path: `shots/select-${info.project.name}-filter.png` })
  await btn(page, /^Select all/).click()
  const match = all.filter((c: any) => c.genres.includes(genre)).length
  await expect(num(page)).toHaveText(`${match + 1} selected 1 from an earlier filter, not shown here.`)
  await btn(page, 'Clear filters').click()
  await expect(num(page)).toHaveText(`${match + 1} selected`)
})

test('all that match are picked, also those that are not loaded, and go into a folder', async ({ page, csp }, info) => {
  // the page gets four titles and no more, so the rest are not loaded
  await page.route(/\/api\/items\?.*limit=60/, async r => {
    const u = new URL(r.request().url())
    if (u.searchParams.get('offset') !== '0') return r.fulfill({ status: 503, json: { error: 'x', message: 'No.' } })
    u.searchParams.set('limit', '4'); await r.fulfill({ response: await r.fetch({ url: String(u) }) })
  })
  await owner(page); await page.goto(LIB)
  await expect(cards(page)).toHaveCount(4)
  const want = (await (await page.request.get('/api/items?lib=~fed:movies&limit=200')).json()).items.map((c: any) => c.ref)
  await select(page)
  await btn(page, `Select all ${want.length}`).click()
  await expect(num(page)).toHaveText(`${want.length} selected ${want.length - 4} further down, not loaded yet.`)
  await btn(page, 'Add to folder').click()
  const dlg = page.getByRole('dialog', { name: `Add ${want.length} titles to a folder` })
  await page.waitForTimeout(300)
  await page.screenshot({ path: `shots/select-${info.project.name}-folder.png` })
  await dlg.getByRole('button', { name: 'Private' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Added to Private.' }).first()).toBeVisible()
  const got = (await (await page.request.get('/api/admin/access')).json()).folders.privatefold1.items
  expect(want.filter((r: string) => !got.includes(r))).toEqual([])
  await dlg.getByRole('button', { name: 'Done' }).click()
  await expect(num(page)).toContainText(`${want.length} selected`) // for the next folder, or a tag
})

test('all that match is all or nothing', async ({ page }) => {
  let mode = 'fail', moved = 0
  await big(page, (from, lim) => lim < 200 ? 450 : mode === 'fail' ? (from >= 400 ? null : 450) : mode === 'moves' ? 450 + moved++ : mode === 'huge' ? 5001 : 450)
  await owner(page); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await cards(page).nth(0).click()
  const all = btn(page, /^Select all 450$/), says = (t: string) => expect(page.locator('.toast')).toContainText(t)
  await all.click()
  await says('The ship is not running. Nothing was added to the selection.')
  mode = 'moves'; await all.click()
  await says('The list changed while it was read. Nothing was added')
  mode = 'huge'; await all.click()
  await says('5,001 titles match, and at most 5,000 can be selected at once.')
  await expect(page.locator('.selnum b')).toHaveText('1 selected')
  mode = ''; await all.click()
  await expect(page.locator('.selnum b')).toHaveText('450 selected')
})

test('an answer for a filter that is gone picks nothing', async ({ page }) => {
  let go = () => {}
  const held = new Promise<void>(r => { go = r })
  await page.route(/\/api\/items\?.*limit=200/, async r => { await held; await r.continue() })
  await owner(page); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await btn(page, /^Select all/).click()
  await expect(btn(page, /^Select all/)).toHaveAttribute('aria-busy', 'true')
  await btn(page, 'Unwatched').click()
  await expect(btn(page, /^Select all/)).toHaveAttribute('aria-busy', 'false')
  const done = page.waitForResponse(/limit=200/)
  go(); await done
  await page.waitForTimeout(200)
  await expect(num(page)).toHaveText('0 selected')
})

test('a filing that fails half way is told in the dialog, also after the question, and can be sent again', async ({ page }) => {
  await page.request.post('/api/login', { headers: H, data: { code: 'lidlut-tabwed-pillex-ridrup', name: 'test' } }); await owner(page)
  await page.request.post('/api/admin/profiles', { headers: H, data: { name: 'Nora', limits: { libs: [], folders: ['cozyfolder01'] } } })
  const sent: any[] = []
  await page.route('**/api/folders/*/items', r => { sent.push(r.request().postDataJSON()); return sent.length > 1 ? r.continue() : r.fulfill({ status: 409, json: { error: 'partial', message: 'Only part of this was done. Done: A. Not done: B.' } }) })
  await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await cards(page).nth(0).click(); await cards(page).nth(1).click()
  await btn(page, 'Add to folder').click()
  const dlg = page.getByRole('dialog'), put = dlg.getByRole('button', { name: 'Cozy', exact: true })
  await put.click()
  await btn(page, 'Add it anyway').click()
  await expect(dlg.getByRole('alert')).toHaveText('Only part of this was done. Done: A. Not done: B.')
  await put.click()
  await btn(page, 'Add it anyway').click()
  await expect(page.getByRole('status').filter({ hasText: 'Added to Cozy.' }).first()).toBeVisible()
  await expect(dlg.getByRole('alert')).toHaveCount(0)
  expect(sent[1]).toEqual(sent[0])
  expect(sent[0].add).toHaveLength(2)
})

test('search picks too, across two searches, and leaves episodes out', async ({ page }, info) => {
  await owner(page); await page.goto('/#/search?q=harbor')
  await expect(cards(page).first()).toBeVisible()
  const items = (await (await page.request.get('/api/search?q=harbor')).json()).items
  const ok = items.filter((c: any) => c.kind !== 'episode' && c.kind !== 'track').length
  await select(page)
  await expect(cards(page)).toHaveCount(ok)
  if (ok < items.length) await expect(page.getByText('Episodes cannot be selected')).toBeVisible()
  await btn(page, `Select all ${ok}`).click()
  await expect(num(page)).toHaveText(`${ok} selected`)
  await page.getByRole('searchbox').fill('vesper')
  await expect(num(page)).toHaveText(`${ok} selected ${ok} from an earlier search, not shown here.`)
  await cards(page).first().click()
  await expect(num(page)).toHaveText(`${ok + 1} selected ${ok} from an earlier search, not shown here.`)
  await page.screenshot({ path: `shots/select-${info.project.name}-search.png` })
})

musicTest('artists and albums are picked, tracks are not', async ({ page }) => {
  await owner(page); await page.goto('/')
  const lib = (await (await page.request.get('/api/libraries')).json()).find((l: any) => l.kind === 'music')
  await page.goto('/#/lib/' + encodeURIComponent(lib.ref))
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await cards(page).first().click()
  await btn(page, 'Albums').click()
  await expect(num(page)).toHaveText('1 selected 1 from an earlier filter, not shown here.')
  await btn(page, 'Tracks').click()
  await expect(page.locator('.selbar, .selbtn, [role=checkbox]')).toHaveCount(0)
})
