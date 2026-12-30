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
