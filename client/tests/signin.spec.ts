import { CODE, expect, test } from './fixture'

test('owner sign-in, profile PIN and sign out', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('tab', { name: 'I am the owner' }).click()
  await page.getByLabel('Access code').fill('wrong-code')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toContainText(/not right|wrong|PIN/i)
  await page.getByLabel('Access code').fill(CODE)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Who is watching?' })).toBeVisible()

  await page.getByRole('button', { name: /Juniper/ }).click()
  for (const d of '9999') await page.getByRole('button', { name: d, exact: true }).click()
  await page.getByRole('button', { name: 'Enter' }).click()
  await expect(page.getByRole('alert')).toContainText(/not right|wrong|PIN/i)
  await expect(page.locator('.hero')).toHaveCount(0)
  for (const d of '1234') await page.getByRole('button', { name: d, exact: true }).click()
  await page.getByRole('button', { name: 'Enter' }).click()
  await expect(page.locator('.hero h1')).toBeVisible()

  await page.reload()
  await expect(page.locator('.hero h1')).toBeVisible()
  await page.locator('.who .trigger').click()
  await page.getByRole('menuitemradio', { name: /Sign out/ }).or(page.getByRole('menuitem', { name: /Sign out/ })).click()
  await expect(page.getByRole('tab', { name: 'I am the owner' })).toBeVisible()
})

test('pairing a device', async ({ page, request, mock }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Get a pairing code' }).click()
  await expect(page.locator('.paircode')).toHaveText('K7Q2MX')
  await request.post(mock.url + '/mock/approve', { headers: { 'X-Kinora': '1' } })
  await expect(page.getByRole('heading', { name: 'Who is watching?' })).toBeVisible({ timeout: 10000 })
})
