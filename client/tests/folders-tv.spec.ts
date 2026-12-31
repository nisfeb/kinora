import { expect, owner, test, tvMode } from './fixture'

// Arrow keys, Enter and Back alone, at television size.
const name = (page: any) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement
  const r = e?.getBoundingClientRect()
  return { id: e?.getAttribute('aria-label') || (e as HTMLInputElement)?.labels?.[0]?.textContent?.trim() || e?.textContent?.trim() || '', seen: !!r && r.width > 0 && r.bottom > 0 && r.top < innerHeight && e !== document.body }
})
// Walks focus with the arrows until it lands on a control, and checks focus is visible at every step.
async function reach(page: any, want: RegExp) {
  const trail: string[] = []
  // press one arrow until focus stops moving, then turn to the next one
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) {
    let last = ''
    for (let i = 0; i < 40; i++) {
      let n = await name(page)
      for (let w = 0; w < 20 && !n.seen; w++) { await page.waitForTimeout(50); n = await name(page) } // a new dialog takes focus a moment after it opens
      expect(n.seen).toBe(true)
      if (want.test(n.id)) return
      if (n.id + '|' + i === last) break
      if (i && trail[trail.length - 1] === key.slice(5, 6) + n.id) break
      trail.push(key.slice(5, 6) + n.id); last = n.id + '|' + i
      await page.keyboard.press(key); await page.waitForTimeout(60)
    }
  }
  throw new Error('focus never reached ' + want + ', trail ' + trail.join(' > '))
}
const enter = (page: any, want: RegExp) => reach(page, want).then(() => page.keyboard.press('Enter'))

test.beforeEach(async ({ page }) => { await tvMode(page); await owner(page) })

test('folders are reached, made and moved with the keys only', async ({ page, csp }) => {
  await page.goto('/')
  await expect(page.locator('.hero h1')).toBeVisible()
  await enter(page, /^Folders$/)
  await expect(page.getByRole('heading', { name: 'Folders', level: 1 })).toBeVisible()
  await enter(page, /^New folder$/)
  const dlg = page.getByRole('dialog', { name: 'New folder' })
  await expect.poll(async () => (await name(page)).id).toBe('Name')
  await page.keyboard.type('Rainy day')
  await enter(page, /^Make folder$/)
  await expect(page.getByRole('heading', { name: 'Rainy day', level: 1 })).toBeVisible()
  await page.keyboard.press('ArrowDown') // a new page leaves focus on nothing, the first arrow finds it
  // Back closes a question and focus returns to the button that asked
  await enter(page, /^Delete$/)
  await expect(page.getByRole('alertdialog')).toContainText('Nobody gains access to anything.')
  await expect.poll(async () => (await name(page)).id).toBe('Cancel')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect.poll(async () => (await name(page)).id).toBe('Delete')
  await enter(page, /^Add titles$/)
  await expect.poll(async () => (await name(page)).id).toBe('Find titles to add')
  await page.keyboard.type('vesper')
  await page.waitForTimeout(600) // the search answers after a pause, and each letter asks again
  await expect(page.getByRole('button', { name: /^Vesper/ })).toBeVisible()
  await enter(page, /^Vesper/)
  await enter(page, /^Add 1 title$/)
  await expect(page.locator('.grid .card')).toHaveCount(1)
  await page.keyboard.press('ArrowDown') // the page was redrawn behind the dialog, the first arrow finds focus again
  await enter(page, /^Delete$/)
  await enter(page, /^Delete folder$/)
  await expect(page.getByRole('heading', { name: 'Folders', level: 1 })).toBeVisible()
  expect(await dlg.count()).toBe(0)
})

test('a warning before a grant can be answered with the keys', async ({ page, csp }) => {
  await page.request.post('/api/admin/profiles', { headers: { 'X-Kinora': '1' }, data: { name: 'Nora', limits: { libs: [], folders: [] } } })
  await page.goto('/#/owner/profiles')
  await expect(page.getByRole('heading', { name: 'Nora', level: 3 })).toBeVisible()
  await page.getByRole('button', { name: 'Edit Nora' }).focus() // the list is long, reaching it is covered by owner-tv
  await page.keyboard.press('Enter')
  await enter(page, /^Cozy$/)
  await enter(page, /^Save$/)
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Nora can see 2 more titles: Paper Moons, Salt and Starlight.')
  await expect.poll(async () => (await name(page)).id).toBe('Cancel')
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => (await name(page)).id).toBe('Save anyway')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: 'Profile saved' }).first()).toBeVisible()
})
