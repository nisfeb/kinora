import { expect, owner, test } from './fixture'

test('Home has what is going on, what was played and what is new, and the top is not what goes on', async ({ page }) => {
  await owner(page)
  const mark = (done: boolean) => page.request.post('/api/watched', { headers: { 'X-Kinora': '1' }, data: { refs: ['~fed:hollow'], done } })
  await mark(true)
  await page.goto('/#/')
  const heads = page.locator('.row > h2')
  await expect(heads.first()).toHaveText('Continue watching')
  for (const h of ['Recently added in Movies', 'Recently added in Shows']) await expect(heads.filter({ hasText: h })).toHaveCount(1)
  await expect(page.locator('.row', { has: page.getByRole('heading', { name: 'Recently played' }) }).getByText('Hollow Tide', { exact: true }).first()).toBeVisible()
  await mark(false)
  const going = await page.locator('.row').first().locator('.cap b').allTextContents()
  expect(going).not.toContain(await page.locator('.hero h1').textContent())
  // the header has the logo alone, with its name for a screen reader
  const brand = page.getByRole('link', { name: 'Kinora home' })
  await expect(brand.locator('svg.logo')).toBeVisible()
  await expect(brand).toHaveText('')
})

test('a video that waits shows the logo, and has a picture of its own so that Android draws none', async ({ page }) => {
  await owner(page)
  let go = () => {}
  const gate = new Promise<void>(r => { go = r })
  await page.route('**/api/play**', async r => { await gate; await r.continue() })
  await page.goto('/#/play/' + encodeURIComponent('~fed:lantern') + '?at=0')
  await expect(page.locator('.playshell .waiting svg.logo')).toBeVisible()
  await expect(page.locator('video')).toHaveAttribute('poster', /^data:image\/gif/)
  await expect(page.locator('.controls')).toBeHidden()
  go()
  await expect(page.locator('.waiting')).toHaveCount(0, { timeout: 15000 })
  await expect(page.locator('.controls')).toBeVisible()
  // and so does a seek that waits
  await page.locator('video').evaluate(v => v.dispatchEvent(new Event('waiting')))
  await expect(page.locator('.playshell .waiting svg.logo')).toBeVisible()
})
