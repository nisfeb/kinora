import { expect, owner, test, tvMode } from './fixture'

const enc = encodeURIComponent
const visible = (page: any) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement
  const r = e?.getBoundingClientRect()
  return !!r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && e !== document.body
})
const who = (page: any) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement
  return (e?.getAttribute('aria-label') || e?.textContent || '').trim()
})
const reach = async (page: any, name: RegExp, keys = ['ArrowDown', 'ArrowRight']) => {
  for (let i = 0; i < 30; i++) {
    if (name.test(await who(page))) return
    await page.keyboard.press(keys[i % keys.length])
    await page.waitForTimeout(60)
    expect(await visible(page)).toBe(true)
  }
  throw new Error('never reached ' + name + ', stuck on ' + (await who(page)))
}

test.beforeEach(async ({ page }) => { await tvMode(page); await owner(page, 'owner') })

test('arrow keys alone: from a cast card to the person page, to a title there, and back', async ({ page }) => {
  await page.goto('/#/i/' + enc('~fed:lantern'))
  await expect(page.locator('.info h1')).toBeVisible()
  const name = (await page.locator('.person b').first().textContent())!
  await expect.poll(() => visible(page)).toBe(true)
  for (let i = 0; i < 6 && !(await page.evaluate(() => document.activeElement?.getAttribute('data-fk')?.startsWith('c'))); i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80) }
  for (let i = 0; i < 12 && !new RegExp(name).test(await who(page)); i++) { await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(80) }
  expect(await who(page)).toMatch(new RegExp(name))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name })).toBeVisible()
  await expect.poll(() => visible(page)).toBe(true)
  // the focus goes through the page and reaches a title of the person, which opens
  await reach(page, /./, ['ArrowDown'])
  let n = 0
  while (!(await page.evaluate(() => (document.activeElement as HTMLElement)?.closest('.grid, .cards, .shelf-grid') != null || (document.activeElement as HTMLAnchorElement)?.href?.includes('/i/'))) && n++ < 12) {
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(60)
    expect(await visible(page)).toBe(true)
  }
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/i\//)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name })).toBeVisible()
})

test('arrow keys alone: fix the TMDB match of a title, and say none of these', async ({ page }) => {
  await page.goto('/#/i/' + enc('~fed:marigold'))
  await expect(page.locator('.info h1')).toBeVisible()
  await expect.poll(() => visible(page)).toBe(true)
  await reach(page, /Fix TMDB match/, ['ArrowDown', 'ArrowRight', 'ArrowRight'])
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog')
  await expect(dlg).toBeVisible()
  await expect(dlg.getByRole('button', { name: /Harbor Lights \(2001\)/ })).toBeVisible()
  await expect(dlg.locator(':focus')).toHaveCount(1)
  await reach(page, /Harbor Lights \(2001\)/, ['ArrowDown'])
  await page.keyboard.press('Enter')
  await expect(dlg).toHaveCount(0)
  expect((await (await page.request.get('/api/admin/items/marigold/match')).json()).current).toEqual({ id: 7, picked: true })
  await page.waitForTimeout(300)
  await reach(page, /Fix TMDB match/, ['ArrowUp', 'ArrowRight', 'ArrowRight'])
  await page.keyboard.press('Enter')
  await expect(dlg.getByRole('button', { name: 'None of these' })).toBeVisible()
  await reach(page, /Cancel/, ['ArrowDown'])
  await page.keyboard.press('ArrowRight')
  expect(await who(page)).toMatch(/None of these/)
  await page.keyboard.press('Enter')
  await expect(dlg).toHaveCount(0)
  expect((await (await page.request.get('/api/admin/items/marigold/match')).json()).current).toEqual({ id: null, picked: true })
})

test('arrow keys alone: every button of the match dialog can be reached', async ({ page }) => {
  await page.goto('/#/i/' + enc('~fed:marigold'))
  await expect(page.locator('.info h1')).toBeVisible()
  await expect.poll(() => visible(page)).toBe(true)
  await reach(page, /Fix TMDB match/, ['ArrowDown', 'ArrowRight', 'ArrowRight'])
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByRole('button', { name: 'None of these' })).toBeVisible()
  const want = await dlg.getByRole('button').evaluateAll(bs => bs.map(b => (b.getAttribute('aria-label') || b.textContent || '').trim()).filter(Boolean))
  const seen = new Set<string>()
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) {
    for (let i = 0; i < 12; i++) { seen.add(await who(page)); await page.keyboard.press(key); await page.waitForTimeout(40) }
  }
  for (const w of want) expect([...seen].some(x => x.includes(w)), 'not reached: ' + w).toBe(true)
  await expect(dlg.locator('ul.plain-list')).toHaveCSS('list-style-type', 'none')
})

test('the form refuses an entry that TMDB does not know', async ({ page }) => {
  const H = { 'X-Kinora': '1' }
  const r = await page.request.put('/api/admin/items/marigold/match', { headers: H, data: { id: 123456 } })
  expect([r.status(), (await r.json()).error]).toEqual([404, 'no-match'])
  expect((await page.request.put('/api/admin/items/marigold/match', { headers: H, data: { id: '7' } })).status()).toBe(400)
})
