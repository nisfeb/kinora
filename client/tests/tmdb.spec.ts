import { test, expect, owner } from './fixture'

const H = { 'X-Kinora': '1' }
const items = (r: any) => r.items.map((i: any) => i.id).sort()

test('the mock folder filter shows a profile only what it may see', async ({ page }) => {
  await owner(page, 'owner')
  const get = async (u: string) => page.request.get(u)
  expect(items(await (await get('/api/items?folder=privatefolder')).json())).toEqual(['lantern'])
  expect(items(await (await get('/api/items?folder=cozyfolder001&deep=1')).json())).toEqual(['moons', 'salt'])
  expect((await (await get('/api/items?label=staff-pick&label=nope')).json()).total).toBe(0)
  await page.request.post('/api/profile', { headers: H, data: { id: 'guest' } })
  const hidden = await get('/api/items?folder=privatefolder'), unknown = await get('/api/items?folder=nosuchfolder0')
  expect([hidden.status(), await hidden.json()]).toEqual([unknown.status(), await unknown.json()])
  expect(hidden.status()).toBe(404)
})

const enc = encodeURIComponent
const detail = async (page: any, ref: string) => (await page.request.get('/api/items/' + ref)).json()

test('a cast card shows a picture only where TMDB listed the person, and links to a page with a biography', async ({ page, csp }) => {
  await owner(page, 'owner')
  const d = await detail(page, '~fed:lantern')
  const name = Object.keys(d.faces)[0]
  await page.goto('/#/i/' + enc('~fed:lantern'))
  const card = page.locator('.person', { hasText: name })
  await expect(card.locator('img')).toHaveCount(1)
  await expect.poll(() => card.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true)
  await expect(page.getByText('This product uses the TMDB API but is not endorsed or certified by TMDB.')).toBeVisible()
  await card.click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  await expect(page.getByText('stands in for what TMDB says')).toBeVisible()
  await expect(page.locator('.pghead img')).toHaveCount(1)
  // a title with no TMDB data still has its cast, with letters, and no credit or empty box
  await page.goto('/#/i/' + enc('~fed:salt'))
  await expect(page.locator('.person').first()).toBeVisible()
  await expect(page.locator('.person img')).toHaveCount(0)
  await expect(page.locator('.tmdb-credit')).toHaveCount(0)
})

test('a photo is served for a listed person and refused for an unknown tag', async ({ page }) => {
  await owner(page, 'owner')
  const tag = (await detail(page, '~fed:lantern')).faces[Object.keys((await detail(page, '~fed:lantern')).faces)[0]].split('/').pop()
  expect((await page.request.get('/api/person/photo/' + tag)).status()).toBe(200)
  expect((await page.request.get('/api/person/photo/000000000000')).status()).toBe(404)
})

for (const [w, h] of [[390, 844], [1366, 650], [1920, 1080]]) {
  test(`shots ${w}x${h}`, async ({ page }) => {
    await owner(page, 'owner')
    await page.setViewportSize({ width: w, height: h })
    const name = Object.keys((await detail(page, '~fed:lantern')).faces)[0]
    await page.goto('/#/i/' + enc('~fed:lantern'))
    await page.locator('.person').first().scrollIntoViewIfNeeded()
    await page.screenshot({ path: `/tmp/tmdb-shots/item-${w}.png` })
    await page.goto('/#/p/' + enc(name))
    await expect(page.getByText('stands in for')).toBeVisible()
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(600)
    await page.screenshot({ path: `/tmp/tmdb-shots/person-${w}.png` })
    // no TMDB data: letters in place of pictures, no credit
    const plain = (await detail(page, '~fed:salt')).people.find((p: any) => p.job === 'actor').name
    await page.goto('/#/i/' + enc('~fed:salt'))
    await page.locator('.person').first().scrollIntoViewIfNeeded()
    await page.waitForTimeout(400)
    await page.screenshot({ path: `/tmp/tmdb-shots/item-plain-${w}.png` })
    await page.goto('/#/p/' + enc(plain))
    await page.waitForTimeout(600)
    await page.screenshot({ path: `/tmp/tmdb-shots/person-plain-${w}.png` })
    await page.goto('/#/i/' + enc('~fed:marigold'))
    await page.getByRole('button', { name: 'Fix TMDB match' }).click()
    await expect(page.getByRole('button', { name: /Harbor Lights \(2001\)/ })).toBeVisible()
    await page.screenshot({ path: `/tmp/tmdb-shots/match-${w}.png` })
  })
}
