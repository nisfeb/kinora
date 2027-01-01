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

// The bar says how a filing ended, and keeps selected what is not in the folder. `real` is how many of the titles the gateway files before the answer.
for (const [what, code, message, real] of [
  ['a refusal', 'refused', 'The ship refused this change.', 0],
  ['an outcome that is not known', 'unknown', 'The ship may have applied this change. Look at the result before you try again.', 3],
  ['a filing in part', 'partial', 'Only part of this was done. 1 of 3 went in. Done: A. Not done: B, C. Send it again to finish, that is safe.', 1],
] as const)
  test(`the bar tells ${what} and keeps what is not done selected`, async ({ page, csp }, info) => {
    await owner(page)
    let broken = true
    await page.route('**/api/folders/*/items', async r => {
      if (!broken) return r.continue()
      const { add } = r.request().postDataJSON()
      if (real) expect((await page.request.post(r.request().url(), { headers: H, data: { add: add.slice(0, real) } })).ok()).toBe(true)
      await r.fulfill({ status: 409, json: { error: code, message } })
    })
    await page.goto(LIB)
    await expect(cards(page).first()).toBeVisible()
    await select(page)
    for (const i of [0, 1, 2]) await cards(page).nth(i).click()
    const all = await refs(page), bar = page.locator('.selbar'), dlg = page.getByRole('dialog')
    await btn(page, 'Add to folder').click()
    await dlg.getByRole('button', { name: 'Private' }).click()
    await expect(dlg.getByRole('alert')).toHaveText(message)
    await expect(dlg).toHaveAttribute('aria-label', 'Add 3 titles to a folder') // the dialog does not change under the owner
    await dlg.getByRole('button', { name: 'Done' }).click()
    await expect(bar).toContainText('Private: ' + message)
    if (real) await expect(bar).toContainText(real === 1 ? '1 of the 3 selected is in the folder and no longer selected.' : '3 of the 3 selected are in the folder and no longer selected.')
    await expect(page.locator('.selnum b')).toHaveText(`${3 - real} selected`)
    expect(await refs(page)).toEqual(all.slice(real))
    await page.waitForTimeout(300)
    await page.screenshot({ path: `shots/select-${info.project.name}-${code}.png` })
    if (real === 3) { // nothing is left to send
      await btn(page, 'Hide this').click()
      await expect(bar).not.toContainText(message)
      return
    }
    broken = false
    await btn(page, 'Add to folder').click()
    await dlg.getByRole('button', { name: 'Private' }).click()
    await expect(bar).not.toContainText(message)
    const got = (await (await page.request.get('/api/admin/access')).json()).folders.privatefold1.items
    expect(all.filter(r => !got.includes(r))).toEqual([])
  })

// Two titles that the gateway no longer has, between two that it has. The route is the real one.
const GONE = ['~fed:gonegone1', '~fed:gonegone2']
const ghosts = (page: Page) => page.route(/\/api\/items\?/, async r => {
  const a = await r.fetch(), b = await a.json(), [x, y, ...z] = b.items
  await r.fulfill({ response: a, json: { ...b, total: b.total + 2, items: [x, ...GONE.map((ref, i) => ({ ...x, ref, title: 'Ghost ' + (i + 1) })), y, ...z] } })
})
test('titles that have gone are named and left out, and the others are filed', async ({ page, csp }, info) => {
  await owner(page); await ghosts(page)
  const sent: string[][] = []
  await page.route('**/api/folders/*/items', r => { sent.push(r.request().postDataJSON().add); return r.continue() })
  await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  for (const i of [0, 1, 2, 3]) await cards(page).nth(i).click()
  const all = await refs(page), here = [all[0], all[3]], bar = page.locator('.selbar')
  await btn(page, 'Add to folder').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Private' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Added to Private. 2 titles are gone and left out.' }).first()).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0)
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await expect(bar).toContainText('Private: 2 titles are gone and no longer selected: Ghost 1, Ghost 2.')
  expect(sent).toEqual([all, here])
  expect(await refs(page)).toEqual(here)
  const got = (await (await page.request.get('/api/admin/access')).json()).folders.privatefold1.items
  expect(here.filter(r => !got.includes(r))).toEqual([])
  await page.waitForTimeout(3500) // the toast goes
  await page.screenshot({ path: `shots/select-${info.project.name}-gone.png` })
})

test('when all that is selected has gone, the bar says so and the focus stays in it', async ({ page }) => {
  await owner(page); await ghosts(page); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await cards(page).nth(1).click(); await cards(page).nth(2).click()
  await btn(page, 'Add to folder').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Private' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('A title is not here.')
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.selnum b')).toHaveText('0 selected')
  await expect(page.locator('.selnotes p')).toHaveText('Private: 2 titles are gone and no longer selected: Ghost 1, Ghost 2.')
  await expect(btn(page, /^Select all/)).toBeFocused()
})

test('the bar of a phone has room for five buttons in one row, and a long failure leaves the titles in sight', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone')
  await owner(page)
  await big(page, () => 1234)
  await page.route('**/api/folders/*/items', r => r.fulfill({ status: 409, json: { error: 'refused', message: 'The ship refused this change. '.repeat(20) } }))
  await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await cards(page).nth(0).click()
  await btn(page, 'Add to folder').click()
  await page.getByRole('dialog').getByRole('textbox').fill('New'); await btn(page, 'Make it and add').click()
  await expect(page.locator('.selnotes p')).toHaveCount(1)
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    const b = await page.locator('.selacts .btn').evaluateAll(l => l.map(e => { const r = e.getBoundingClientRect(); return { y: r.y, h: r.height, w: r.width, fits: e.scrollWidth <= e.clientWidth && r.left >= 0 && r.right <= innerWidth } }))
    expect(b).toHaveLength(5)
    expect(new Set(b.map(x => Math.round(x.y))).size).toBe(1)
    for (const x of b) { expect(x.h).toBeGreaterThanOrEqual(44); expect(x.w).toBeGreaterThanOrEqual(44); expect(x.fits).toBe(true) }
    expect((await page.locator('.selbar').boundingBox())!.height).toBeLessThan(844 * .26)
    await page.locator('.selnotes').evaluate(e => e.scrollTo(0, e.scrollHeight / 2))
    await expect(btn(page, 'Hide this')).toBeInViewport({ ratio: 1 })
    await page.locator('.selnotes').evaluate(e => e.scrollTo(0, 0))
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(3500) // the toast goes
  await page.screenshot({ path: 'shots/select-phone-five.png' })
})

test('picking one title draws only that card again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop')
  await owner(page); await big(page, () => 400); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  for (const list of [false, true]) {
    if (list) { await btn(page, 'View').click(); await page.getByRole('menuitemradio', { name: 'List' }).click() }
    const all = page.locator('main [role=checkbox]')
    // Preact makes new handlers for a card that it draws again, which it keeps on the element
    const keep = () => all.evaluateAll(l => { const k = (e: any) => Object.values(e.l ?? {})[0]; const w = window as any, now = l.map(k); const n = w.was ? now.filter((f, i) => f !== w.was[i]).length : -1; w.was = now; return [n, now.filter(Boolean).length] })
    await page.evaluate(() => { delete (window as any).was })
    expect((await keep())[1]).toBeGreaterThan(50)
    await all.nth(3).click()
    await expect(all.nth(3)).toBeChecked({ checked: !list })
    expect((await keep())[0]).toBe(1)
  }
})

test('a late look into the folder does not touch what was picked after a clear', async ({ page }) => {
  await owner(page); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await cards(page).nth(0).click(); await cards(page).nth(1).click()
  await btn(page, 'Add to folder').click()
  let go = () => {}, cut = false
  const held = new Promise<void>(r => { go = r })
  await page.route('**/api/folders/*/items', async r => { await r.fetch(); cut = true; await r.fulfill({ status: 409, json: { error: 'unknown', message: 'Not known.' } }) })
  await page.route(/\/api\/admin\/access/, async r => { if (cut) await held; await r.continue() })
  await page.getByRole('dialog').getByRole('button', { name: 'Private' }).click()
  await expect(page.locator('.selbar')).toContainText('Private: Not known.')
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await btn(page, 'Clear').click()
  await cards(page).nth(0).click()
  const done = page.waitForResponse(/\/api\/admin\/access/)
  go(); await done
  await page.waitForTimeout(200)
  await expect(num(page)).toHaveText('1 selected')
  await expect(page.locator('.selbar')).not.toContainText('Not known.')
})

test('when nobody can say what is in the folder, all stay selected', async ({ page }) => {
  await owner(page); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await cards(page).nth(0).click(); await cards(page).nth(1).click()
  await btn(page, 'Add to folder').click()
  let cut = false
  await page.route('**/api/folders/*/items', r => { cut = true; return r.abort() })
  await page.route(/\/api\/admin\/access/, r => cut ? r.abort() : r.continue())
  await page.getByRole('dialog').getByRole('button', { name: 'Private' }).click()
  await expect(page.locator('.selbar')).toContainText('Private: Cannot reach the server. Check your connection. Could not look what is in the folder, so all of them are still selected.')
  await expect(page.locator('.selnum b')).toHaveText('2 selected')
})

test('from the bar too, the owner is asked again when more people would see the titles than was shown', async ({ page }) => {
  await owner(page)
  const give = (name: string) => page.request.post('/api/admin/profiles', { headers: H, data: { name, limits: { libs: [], folders: ['cozyfolder01'] } } })
  expect((await give('Nora')).ok()).toBe(true)
  let sent = 0
  await page.route('**/api/folders/*/items', r => { sent++; return r.continue() })
  await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  await select(page)
  await cards(page).nth(0).click(); await cards(page).nth(1).click()
  await btn(page, 'Add to folder').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cozy', exact: true }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Nora')
  expect((await give('Otto')).ok()).toBe(true)
  await btn(page, 'Add it anyway').click()
  await expect(ask).toContainText('Otto')
  expect(sent).toBe(0)
  await btn(page, 'Add it anyway').click()
  await expect(page.getByRole('status').filter({ hasText: 'Added to Cozy.' }).first()).toBeVisible()
  expect(sent).toBe(1)
})

test('search picks too, across two searches, and leaves episodes out', async ({ page }, info) => {
  await owner(page); await page.goto('/#/search?q=harbor')
  await expect(cards(page).first()).toBeVisible()
  const items = (await (await page.request.get('/api/search?q=harbor')).json()).items
  const ok = items.filter((c: any) => c.kind !== 'episode' && c.kind !== 'track').length
  await select(page)
  await expect(cards(page)).toHaveCount(ok)
  if (ok < items.length) await expect(page.getByText('Episodes and tracks cannot be selected')).toBeVisible()
  await btn(page, `Select all ${ok}`).click()
  await expect(num(page)).toHaveText(`${ok} selected`)
  await page.getByRole('searchbox').fill('vesper')
  await expect(num(page)).toHaveText(`${ok} selected ${ok} from an earlier search, not shown here.`)
  await cards(page).first().click()
  await expect(num(page)).toHaveText(`${ok + 1} selected ${ok} from an earlier search, not shown here.`)
  await page.screenshot({ path: `shots/select-${info.project.name}-search.png` })
})

test('in select mode a search has nothing that opens a page', async ({ page }) => {
  await owner(page)
  await page.route(/\/api\/search\?/, async r => {
    const a = await r.fetch(), b = await a.json(), f = b.items.find((c: any) => c.kind === 'movie' || c.kind === 'show')
    const other = { ...f, ref: '~fed:byperson', title: 'By a person' }
    await r.fulfill({ response: a, json: { items: [f, { ...f, ref: '~fed:atrack1', kind: 'track', title: 'A track' }], people: [{ name: 'Ann Actor', items: [f, other] }, { name: 'Only Episodes', items: [{ ...f, ref: '~fed:anepisode', kind: 'episode' }] }] } })
  })
  await page.goto('/#/search?q=harbor')
  await expect(page.getByRole('link', { name: 'Ann Actor' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Tracks' })).toBeVisible()
  await select(page)
  await expect(page.locator('main a:not([role=checkbox])')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Tracks' })).toHaveCount(0)
  await expect(page.getByText('Only Episodes')).toHaveCount(0)
  await page.locator('.strip .card').nth(1).click()
  await expect(num(page)).toHaveText('1 selected')
  await btn(page, 'Select all 2').click() // the title that is in both is one title
  await expect(num(page)).toHaveText('2 selected')
  await expect(page).toHaveURL(/#\/search/)
  await btn(page, 'Done').click()
  await expect(page.getByRole('link', { name: 'Ann Actor' })).toBeVisible()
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

test('a film with two copies: the page offers both, and a tag for the card goes to both', async ({ page }) => {
  const R = (id: string) => '~fed:' + id
  await owner(page)
  const two = [{ ref: R('vesper'), height: 2160, duration: 9_120_000, size: 5.6e9, edition: 'remastered' }, { ref: R('marigold'), height: 1080, duration: 7_200_000, size: 2e9, edition: '' }]
  await page.route(/\/api\/items\/[^/?]+$/, async r => { const a = await r.fetch(); await r.fulfill({ response: a, json: { ...(await a.json()), versions: two } }) })
  await page.goto('/#/i/' + encodeURIComponent(R('vesper')))
  const menu = page.getByRole('button', { name: /^Version/ })
  await expect(menu).toContainText('Remastered, 4K, 2 h 32 min, 5.6 GB')
  await menu.click()
  await page.getByText(/^1080p, 2 h.*2\.0 GB$/).click()
  await expect(page).toHaveURL(/marigold/)
  await expect(menu).toContainText('1080p')

  await page.route(/\/api\/items\?/, async r => { const a = await r.fetch(), b = await a.json(); await r.fulfill({ response: a, json: { ...b, items: b.items.map((i: any) => (i.id === 'vesper' ? { ...i, copies: [R('marigold')] } : i)).filter((i: any) => i.id !== 'marigold') } }) })
  let sent: any = null
  await page.route('**/api/admin/**', r => { const t = r.request().postData() ?? ''; if (/vesper/.test(t) && r.request().method() !== 'GET') sent ??= t; return r.continue() })
  await page.goto('/#/lib/' + encodeURIComponent('~fed:movies'))
  await page.locator('.selbtn').click()
  await page.locator(`.grid .card[data-fk="${R('vesper')}"]`).click()
  await page.locator('.selbar').getByRole('button', { name: 'Tag', exact: true }).click()
  await page.getByRole('dialog').getByRole('textbox').first().fill('Pairs')
  await page.keyboard.press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: /^(Add|Save|Tag)/ }).last().click()
  await expect.poll(() => sent).toContain('marigold')
})
