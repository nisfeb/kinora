import { Page } from '@playwright/test'
import { expect, owner, test } from './fixture'

const LIB = '/#/lib/' + encodeURIComponent('~fed:movies')

// A library of 200 films, whatever the mock holds.
const many = (page: Page) => page.route(/\/api\/items\?/, async r => {
  const a = await r.fetch(), b = await a.json(), from = Number(new URL(r.request().url()).searchParams.get('offset') ?? 0)
  const items = Array.from({ length: Math.min(60, 200 - from) }, (_, i) => ({ ...b.items[(from + i) % b.items.length], ref: '~fed:many' + (from + i) }))
  await r.fulfill({ response: a, json: { ...b, items, total: 200 } })
})

// Rows whose posters and captions are all inside the window, under the header.
export const fullRows = (page: Page) => page.evaluate(() => {
  const top = document.querySelector('.top')!.getBoundingClientRect().bottom, rows = new Map<number, boolean>()
  for (const c of document.querySelectorAll('.grid .card')) {
    const f = c.querySelector('.frame')!.getBoundingClientRect(), t = c.querySelector('.cap')!.getBoundingClientRect()
    const b = c.querySelector('.cap b')!.getBoundingClientRect(), y = Math.round(f.top)
    rows.set(y, (rows.get(y) ?? true) && f.top >= top && t.bottom <= innerHeight && b.height > 10 && b.bottom <= t.bottom + 1)
  }
  return [...rows.values()].filter(Boolean).length
})

for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]])
  test(`three rows of films are visible at ${width}x${height}`, async ({ page, csp }, info) => {
    test.skip(info.project.name !== 'desktop', 'sets its own size')
    await page.setViewportSize({ width, height })
    await many(page); await owner(page); await page.goto(LIB)
    await expect(page.locator('.grid .card').first()).toBeVisible()
    await page.waitForTimeout(450) // the page rises for .35 s
    await page.screenshot({ path: `shots/libview-${width}.png` })
    for (const c of ['.head h1', '.bar-tools .btn >> nth=0']) await expect(page.locator(c)).toBeInViewport({ ratio: 1 })
    expect(await fullRows(page)).toBeGreaterThanOrEqual(3)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  })

test('the size of the posters is chosen in a menu and kept', async ({ page }, info) => {
  await many(page); await owner(page); await page.goto(LIB)
  const card = page.locator('.grid .card').first(), width = async () => (await card.boundingBox())!.width
  await expect(card).toBeVisible()
  const sizes = [await width()]
  for (const name of ['Medium posters', 'Large posters']) {
    await page.getByRole('button', { name: 'View' }).click()
    await page.getByRole('menuitemradio', { name }).click()
    sizes.push(await width())
    await page.screenshot({ path: `shots/libview-${info.project.name}-${name.split(' ')[0].toLowerCase()}.png` })
  }
  expect(sizes[1]).toBeGreaterThan(sizes[0] * 1.15)
  expect(sizes[2]).toBeGreaterThan(sizes[1] * 1.15)
  await page.reload()
  await expect(card).toBeVisible()
  expect(await width()).toBeCloseTo(sizes[2], 0)
})

test('the list sorts from the heads of its columns, opens a film, and is kept', async ({ page, csp }, info) => {
  await owner(page); await page.goto(LIB)
  await page.getByRole('button', { name: 'View' }).click()
  await page.getByRole('menuitemradio', { name: 'List' }).click()
  const rows = page.locator('.list tbody tr'), head = (n: string) => page.getByRole('columnheader', { name: n })
  const years = async () => (await page.locator('.list td.c-year').allTextContents()).filter(Boolean).map(Number)
  await expect(rows.first()).toBeVisible()
  await expect(page.locator('.list td.c-added').first()).toHaveText(/20\d\d/)
  await page.screenshot({ path: `shots/libview-${info.project.name}-list.png` })
  await expect(head('Title')).toHaveAttribute('aria-sort', 'ascending')
  await head('Year').getByRole('button').click()
  await expect(head('Year')).toHaveAttribute('aria-sort', 'descending')
  await expect.poll(async () => { const y = await years(); return y.length > 2 && y.every((v, i) => !i || y[i - 1] >= v) }).toBe(true)
  await head('Year').getByRole('button').click()
  await expect(head('Year')).toHaveAttribute('aria-sort', 'ascending')
  await expect.poll(async () => { const y = await years(); return y.length > 2 && y.every((v, i) => !i || y[i - 1] <= v) }).toBe(true)
  for (const b of [rows.first(), head('Title').getByRole('button')]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await page.reload()
  const title = await rows.first().locator('b').textContent()
  await rows.first().locator('td.c-year').click() // the whole row opens it
  await expect(page.locator('.info h1')).toHaveText(title!)
  await page.goBack()
  await expect(rows.first().locator('b')).toHaveText(title!)
})

test('on a phone three posters stand side by side', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone')
  await many(page); await owner(page); await page.goto(LIB)
  const cards = page.locator('.grid .card')
  await expect(cards.first()).toBeVisible()
  await page.waitForTimeout(450)
  await page.screenshot({ path: 'shots/libview-phone.png' })
  const [a, , c, d] = await Promise.all([0, 1, 2, 3].map(async i => (await cards.nth(i).boundingBox())!))
  expect(c.y).toBeCloseTo(a.y, 0)
  expect(d.y).toBeGreaterThan(a.y)
  expect(a.width).toBeGreaterThan(90)
})
