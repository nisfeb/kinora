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

test('the owner area opens from the menu and its sections are reached by arrows', async ({ page, csp }) => {
  await page.goto('/')
  await expect(page.locator('.hero h1')).toBeVisible()
  // the header is above the page, and right and left in the page never go there
  await page.getByRole('link', { name: 'Play' }).first().focus()
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('header :focus')).toHaveCount(1)
  for (let i = 0; i < 9 && (await name(page)).id !== 'Profile'; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(60) }
  await expect.poll(async () => (await name(page)).id).toBe('Profile')
  await page.keyboard.press('Enter')
  await enter(page, /^Owner area$/)
  await expect(page.getByRole('heading', { name: 'Libraries' })).toBeVisible()
  // the section links sit above the page, so the way is: up onto the row of links, then left
  await expect.poll(async () => (await name(page)).id).toBe('Add a library') // the page takes the focus a moment after it opens
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await name(page)).id).toBe('Settings')
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await name(page)).id).toBe('Devices')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Devices' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Devices' })).toHaveAttribute('aria-current', 'page')
  await expect.poll(async () => (await name(page)).seen).toBe(true)
})

test('add a library with the folder picker, then remove it, with the keys only', async ({ page, csp }) => {
  await page.goto('/#/owner/libraries')
  await expect(page.getByRole('heading', { name: 'Movies', level: 3 })).toBeVisible()
  await enter(page, /^Add a library$/)
  const dlg = page.getByRole('dialog', { name: 'Add a library' })
  await expect(dlg).toBeVisible()
  await expect.poll(async () => (await name(page)).id).toBe('Name') // the name field has focus first
  await page.keyboard.type('Family')
  await enter(page, /^Add a folder$/)
  const pick = page.getByRole('dialog', { name: 'Choose a folder' })
  await expect(pick).toBeVisible()
  await enter(page, /^media$/)
  await enter(page, /^home-videos$/)
  await expect(pick.locator('.path')).toHaveText('/media/home-videos')
  await enter(page, /^Use this folder$/)
  await expect(dlg.getByText('/media/home-videos')).toBeVisible()
  await enter(page, /^Add library$/)
  const row = page.locator('.oc', { hasText: 'Family' })
  await expect(row).toContainText('/media/home-videos')

  // Back keys cancel a question, and focus comes back to the button that asked
  await enter(page, /^Remove Family$/)
  await expect(page.getByRole('alertdialog')).toBeFocused({ timeout: 100 }).catch(() => {})
  await expect.poll(async () => (await name(page)).id).toBe('Cancel')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect.poll(async () => (await name(page)).id).toBe('Remove Family')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await name(page)).id).toBe('Cancel')
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => (await name(page)).id).toBe('Remove library')
  await page.keyboard.press('Enter')
  await expect(row).toHaveCount(0)
})

test('a share form is filled with the keys and the menus close with Back', async ({ page, csp }) => {
  await page.goto('/#/owner/sharing')
  await enter(page, /^Share with a ship$/)
  await expect(page.getByRole('dialog', { name: 'Share with a ship' })).toBeVisible()
  await page.keyboard.type('~zod')
  await enter(page, /^They may be a comet$/)
  await expect(page.getByRole('switch', { name: 'They may be a comet' })).toHaveAttribute('aria-checked', 'true')
  await enter(page, /^Movies$/)
  await enter(page, /^Highest video quality$/)
  await expect(page.getByRole('menu')).toBeVisible()
  await expect.poll(async () => (await name(page)).id).toBe('Any') // the menu takes focus a moment after it opens
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Share with a ship' })).toBeVisible() // Back closed the menu only
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect.poll(async () => (await name(page)).id).toBe('Highest video quality')
  await enter(page, /^Save share$/)
  await expect(page.locator('.oc', { hasText: '~zod' })).toBeVisible()
})
