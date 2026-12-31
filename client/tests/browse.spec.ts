import { expect, owner, test } from './fixture'

const ref = (r: string) => '/#/i/' + encodeURIComponent(r)

test.beforeEach(async ({ page }) => { await owner(page) })

test('home, library, show to episode', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.hero h1')).toBeVisible()
  await expect(page.locator('.row h2', { hasText: 'Continue watching' })).toBeVisible()

  await page.goto('/#/lib/' + encodeURIComponent('~fed:movies'))
  const cards = page.locator('.grid .card')
  await expect(cards.first()).toBeVisible()
  const before = await cards.first().innerText()
  await page.getByRole('button', { name: /Descending|Ascending/ }).click()
  await expect.poll(async () => cards.first().innerText()).not.toBe(before)
  await expect(page.locator('.card .tc').first()).toBeVisible()

  await page.goto(ref('~fed:harbor'))
  await expect(page.locator('.info h1')).toHaveText('Harbor Lights')
  await page.locator('.row .card', { hasText: 'Season 1' }).click()
  await expect(page.locator('.ep').first()).toBeVisible()
  await page.locator('.ep', { hasText: 'Low Water' }).click()
  await expect(page.locator('.info h1')).toHaveText('Low Water')
})

test('search and optimistic watchlist', async ({ page }) => {
  await page.goto('/#/search?q=tide')
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await page.goto(ref('~fed:lantern'))
  const b = page.getByRole('button', { name: /watchlist/i })
  await expect(b).toBeVisible()
  const was = await b.getAttribute('aria-pressed')
  await b.click()
  await expect(b).not.toHaveAttribute('aria-pressed', was ?? 'false', { timeout: 400 })
})

test('search takes the focus on arrival, says what it found and recovers from an error (U12, U34, U62, F7)', async ({ page }) => {
  test.skip(test.info().project.name === 'phone', 'a phone keeps its keyboard down until a tap')
  await page.goto('/')
  await page.getByRole('link', { name: 'Search' }).click()
  await expect(page.getByRole('searchbox', { name: 'Search' })).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Search' })).toHaveCount(1)
  await page.keyboard.type('tide')
  await expect(page.getByRole('status').filter({ hasText: /results\.$/ })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search' }).fill('zzzzqq')
  await expect(page.getByRole('status').filter({ hasText: 'Nothing found' })).toBeVisible()
  // an error shows Try again, and is gone when the box is cleared
  let fail = true
  await page.route('**/api/search?*', r => (fail ? r.fulfill({ status: 500, json: { error: 'x', message: 'Boom.' } }) : r.continue()))
  await page.getByRole('searchbox', { name: 'Search' }).fill('tide')
  await expect(page.getByRole('alert')).toContainText('Boom.')
  fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  fail = true
  await page.getByRole('searchbox', { name: 'Search' }).fill('lantern')
  await expect(page.getByRole('alert')).toContainText('Boom.')
  await page.getByRole('searchbox', { name: 'Search' }).fill('')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('Watch together keeps the focus off Start while friends load, and says friends need the gateway (U60, G4)', async ({ page }) => {
  await page.goto('/#/i/' + encodeURIComponent('~fed:vesper'))
  let go = () => {}
  const held = new Promise<void>(ok => { go = ok })
  await page.route('**/api/admin/shares', async r => { await held; await r.fulfill({ json: [{ ship: '~zod', accepted: true }] }) })
  await page.route('**/api/admin/friends', r => r.fulfill({ json: [] }))
  await page.getByRole('button', { name: 'Watch together' }).click()
  await expect(page.getByRole('dialog', { name: 'Watch together' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start' })).not.toBeFocused()
  go()
  await expect(page.getByRole('button', { name: '~zod' })).toBeFocused()
  await expect(page.getByText(/friend needs the Kinora gateway/)).toBeVisible()
})
