import { expect, owner, test } from './fixture'

const enc = encodeURIComponent
const api = async (page: any, u: string) => (await page.request.get(u)).json()
const panel = (page: any) => page.getByRole('dialog', { name: 'Surprise me' })
const surprise = (page: any) => page.getByRole('button', { name: 'Surprise me' }).first()
const shown = (page: any) => panel(page).locator('h3').textContent()

test.beforeEach(async ({ page }) => { await owner(page) })

test('a film comes with its facts and three ways on, and Play opens it', async ({ page }) => {
  await page.goto('/#/lib/' + enc('~fed:movies'))
  await surprise(page).click()
  const d = panel(page)
  await expect(d.locator('h3')).toBeVisible()
  await expect(d.locator('.sp-pick-art')).toBeVisible()
  await expect(d.locator('.meta').first()).toContainText(/\d+ min|\d h/)
  await expect(d.locator('.blurb')).not.toBeEmpty()
  await expect(d.getByRole('link', { name: 'More about it' })).toBeVisible()
  await expect(d.getByRole('button', { name: 'Another one' })).toBeVisible()
  await expect(d.getByRole('link', { name: /^(Play|Resume)$/ })).toBeFocused()
  await d.getByRole('link', { name: /^(Play|Resume)$/ }).click()
  await expect(page).toHaveURL(/#\/play\//)
})

test('another one does not repeat a title until all were shown', async ({ page }) => {
  const total = (await api(page, '/api/items?lib=' + enc('~fed:movies') + '&unwatched=1')).total
  await page.goto('/#/lib/' + enc('~fed:movies'))
  await surprise(page).click()
  const seen: string[] = [await shown(page) as string]
  for (let i = 1; i < total; i++) {
    const was = seen[seen.length - 1]
    await panel(page).getByRole('button', { name: 'Another one' }).click()
    await expect(panel(page).locator('h3')).not.toHaveText(was)
    seen.push(await shown(page) as string)
  }
  expect(new Set(seen).size).toBe(total)
})

test('the time and the genre narrow it, and it says when nothing fits', async ({ page }) => {
  const under = (await api(page, '/api/items?lib=' + enc('~fed:movies') + '&unwatched=1&maxDuration=90')).items
  expect(under.length).toBeGreaterThan(0)
  await page.goto('/#/lib/' + enc('~fed:movies'))
  await surprise(page).click()
  await panel(page).getByRole('button', { name: 'Running time' }).click()
  await page.getByRole('menuitemradio', { name: 'Under 90 minutes' }).click()
  for (let i = 0; i < 3; i++) {
    await expect(panel(page).locator('.sp-pick[aria-busy="false"]')).toBeVisible()
    expect(under.map((c: any) => c.title)).toContain(await shown(page))
    await panel(page).getByRole('button', { name: 'Another one' }).click()
  }
  // a genre that no short film has
  const lacking = (await api(page, '/api/items?lib=' + enc('~fed:movies'))).genres.find((g: string) => !under.some((c: any) => c.genres.includes(g)))
  await panel(page).getByRole('button', { name: 'Genre' }).click()
  await page.getByRole('menuitemradio', { name: lacking, exact: true }).click()
  await expect(panel(page).getByText('Nothing unwatched fits')).toBeVisible()
  await expect(panel(page).getByRole('link', { name: /Play/ })).toHaveCount(0)
  await panel(page).getByRole('button', { name: 'Running time' }).click()
  await page.getByRole('menuitemradio', { name: 'Any length' }).click()
  await expect(panel(page).locator('h3')).toBeVisible()
})

test('the filters of the library page count as well', async ({ page }) => {
  const g = (await api(page, '/api/items?lib=' + enc('~fed:movies'))).genres[0]
  const ok = (await api(page, '/api/items?lib=' + enc('~fed:movies') + '&unwatched=1&genre=' + enc(g))).items.map((c: any) => c.title)
  await page.goto('/#/lib/' + enc('~fed:movies') + '?genre=' + enc(g))
  await surprise(page).click()
  await expect(panel(page).getByRole('button', { name: 'Genre' })).toContainText(g)
  for (let i = 0; i < 3; i++) {
    await expect(panel(page).locator('.sp-pick[aria-busy="false"]')).toBeVisible()
    expect(ok).toContain(await shown(page))
    await panel(page).getByRole('button', { name: 'Another one' }).click()
  }
})

test('a show has no time filter and plays its next episode', async ({ page }) => {
  await page.goto('/#/lib/' + enc('~fed:shows'))
  await surprise(page).click()
  const d = panel(page)
  await expect(d.locator('h3')).toBeVisible()
  await expect(d.getByRole('button', { name: 'Running time' })).toHaveCount(0)
  await expect(d.getByText(/^Plays /)).toBeVisible()
  await d.getByRole('link', { name: /^(Play|Resume)$/ }).click()
  await expect(page).toHaveURL(/#\/play\/.*e\d/)
})

test('Home has the button too, and Escape closes the panel and gives back the focus', async ({ page }) => {
  await page.goto('/')
  await expect(surprise(page)).toBeVisible()
  await surprise(page).click()
  await expect(panel(page).locator('h3')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(surprise(page)).toBeFocused()
})

test('Escape closes an open menu first and the panel second', async ({ page }) => {
  await page.goto('/#/lib/' + enc('~fed:movies'))
  await surprise(page).click()
  await panel(page).getByRole('button', { name: 'Genre' }).click()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(panel(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
})
