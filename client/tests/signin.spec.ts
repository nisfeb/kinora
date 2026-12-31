import { CODE, expect, owner, test } from './fixture'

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
  await page.getByRole('menuitem', { name: /Sign out/ }).click()

  await page.getByRole('menuitemradio', { name: /Sign out/ }).or(page.getByRole('menuitem', { name: /Sign out/ })).click()
  await page.getByRole('dialog', { name: 'Sign out this device?' }).getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('tab', { name: 'I am the owner' })).toBeVisible()
})

test('pairing a device', async ({ page, request, mock }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Get a pairing code' }).click()
  await expect(page.locator('.paircode')).toHaveText('K7Q2MX')
  await request.post(mock.url + '/mock/approve', { headers: { 'X-Kinora': '1' } })
  await expect(page.getByRole('heading', { name: 'Who is watching?' })).toBeVisible({ timeout: 10000 })
})

test('sign out of the picker asks first (U37)', async ({ page }) => {
  await owner(page, null)
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('dialog', { name: 'Sign out this device?' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('tab', { name: 'I am the owner' })).toBeVisible()
})

test('the device name is a guess, the code field says where to find it, and a network loss is not the ship (U44, U41, U64)', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByLabel('Name this device')).not.toHaveValue('This device')
  await page.getByRole('tab', { name: 'I am the owner' }).click()
  await expect(page.getByText('+code')).toBeVisible()
  await expect(page.getByText(/Run \+code in its terminal/)).toBeVisible()
  await page.route('**/api/me', r => r.abort())
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Cannot reach Kinora' })).toBeVisible()
})

test('pairing that loses the network says so (U64)', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Get a pairing code' }).click()
  await expect(page.locator('.paircode')).toBeVisible()
  await page.route('**/api/pair/*', r => r.abort())
  await expect(page.getByRole('alert')).toContainText(/connection/i, { timeout: 12000 })
})

test('a picked profile shows it is busy and is not sent twice (U18)', async ({ page }) => {
  await owner(page, null)
  let n = 0
  await page.route('**/api/profile', async r => { n++; await new Promise(f => setTimeout(f, 1500)); await r.continue() })
  await page.goto('/')
  const p = page.getByRole('button', { name: /Guest/ })
  await p.click()
  await expect(p).toHaveAttribute('aria-busy', 'true')
  await p.click({ force: true })
  await expect(page.locator('.hero h1')).toBeVisible()
  expect(n).toBe(1)
})
