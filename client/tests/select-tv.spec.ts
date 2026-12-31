import { expect, owner, test, tvMode } from './fixture'

test('a remote picks titles, reaches the actions from the middle of a long library, and leaves', async ({ page, csp }) => {
  await tvMode(page); await owner(page)
  await page.route(/\/api\/items\?/, async r => {
    const u = new URL(r.request().url()), from = Number(u.searchParams.get('offset')), lim = Number(u.searchParams.get('limit'))
    u.searchParams.set('offset', '0')
    const b = await (await r.fetch({ url: String(u) })).json()
    await r.fulfill({ json: { ...b, total: 400, items: Array.from({ length: Math.min(lim, 400 - from) }, (_, i) => ({ ...b.items[(from + i) % b.items.length], ref: '~fed:many' + (from + i) })) } })
  })
  await page.goto('/#/lib/' + encodeURIComponent('~fed:movies'))
  const card = page.locator('.grid .card:focus'), press = async (...keys: string[]) => { for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(60) } }
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await page.getByRole('button', { name: 'Unwatched' }).focus()
  await press('ArrowRight')
  await expect(page.locator('.selbtn')).toBeFocused()
  await press('Enter')
  await expect(page.locator('.selbar')).toBeVisible()
  await press('ArrowDown')
  await expect(card).toHaveCount(1)
  await press('Enter', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter')
  await expect(page.locator('.selnum')).toHaveText('2 selected')
  const at = await card.getAttribute('data-fk')
  const [c, b] = [(await card.boundingBox())!, (await page.locator('.selbar').boundingBox())!]
  expect(c.y + c.height).toBeLessThanOrEqual(b.y) // the title in focus is never behind the bar
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'shots/select-tv.png' })
  await press('Backspace')
  await expect(page.getByRole('button', { name: /^Select all/ })).toBeFocused()
  await press('ArrowRight', 'ArrowRight')
  await expect(page.getByRole('button', { name: 'Add to folder' })).toBeFocused()
  await press('Enter')
  const dlg = page.getByRole('dialog')
  await expect(dlg).toBeVisible()
  await press('Escape') // only the dialog closes
  await expect(dlg).toHaveCount(0)
  await expect(page.locator('.selnum')).toHaveText('2 selected')
  await expect(page.getByRole('button', { name: 'Add to folder' })).toBeFocused()
  await press('ArrowUp')
  await expect(card).toHaveCount(1)
  await press('Backspace', 'Backspace')
  await expect(page.locator('.selbar')).toHaveCount(0)
  await expect(card).toHaveAttribute('data-fk', at!)
  await expect(page).toHaveURL(/#\/lib\//)
})

test('when the last title is filed the focus goes to the bar, and the remote goes on from there', async ({ page }) => {
  await tvMode(page); await owner(page)
  // the titles go in, and the answer is lost
  await page.route('**/api/folders/*/items', async r => { await r.fetch(); await r.fulfill({ status: 409, json: { error: 'unknown', message: 'The ship may have applied this change.' } }) })
  await page.goto('/#/lib/' + encodeURIComponent('~fed:movies'))
  const press = async (...keys: string[]) => { for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(60) } }
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await page.locator('.selbtn').focus()
  await press('Enter', 'ArrowDown', 'Enter', 'Backspace', 'ArrowRight', 'ArrowRight', 'Enter')
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('switch', { name: 'Private' }).focus() // one title has a switch for each folder
  await press('Enter')
  await expect(page.locator('.selnum b')).toHaveText('0 selected')
  await expect(dlg.getByRole('switch', { name: 'Private' })).toBeFocused() // it is off while it works
  await press('Backspace')
  await expect(dlg).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Select all/ })).toBeFocused()
  await page.waitForTimeout(300) // the dialog looks once more where to give the focus
  await expect(page.getByRole('button', { name: /^Select all/ })).toBeFocused()
  await press('ArrowRight')
  await expect(page.getByRole('button', { name: 'Clear' })).toBeFocused()
  await press('ArrowUp')
  await expect(page.locator('.grid .card:focus')).toHaveCount(1)
})
