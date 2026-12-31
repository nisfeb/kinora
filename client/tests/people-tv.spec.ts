import { expect, owner, test, tvMode } from './fixture'

const enc = encodeURIComponent
const visible = (page: any) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement
  const r = e?.getBoundingClientRect()
  return !!r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && e !== document.body
})
// what the focused element is called
const who = (page: any) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement
  return (e?.getAttribute('aria-label') || e?.textContent || '').trim()
})
// Press a direction until the focus lands on something with this name. Fails if it never does.
const reach = async (page: any, name: RegExp, keys = ['ArrowDown', 'ArrowRight']) => {
  for (let i = 0; i < 30; i++) {
    if (name.test(await who(page))) return
    await page.keyboard.press(keys[i % keys.length])
    await page.waitForTimeout(60)
    expect(await visible(page)).toBe(true)
  }
  throw new Error('never reached ' + name + ', stuck on ' + (await who(page)))
}
const lists = async (page: any) => (await page.request.get('/api/lists')).json()
const names = async (page: any, id: string) => (await lists(page)).playlists.find((p: any) => p.id === id)?.items.map((c: any) => c.ref)

test.beforeEach(async ({ page }) => { await tvMode(page); await owner(page) })

test('arrow keys alone: add to a new playlist, find it from the menu, reorder, rename, remove', async ({ page }) => {
  await page.goto('/#/i/' + enc('~fed:salt'))
  await expect(page.locator('.info h1')).toBeVisible()
  await expect.poll(() => visible(page)).toBe(true)
  await reach(page, /Add to playlist/, ['ArrowDown'])
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Add to playlist' })).toBeVisible()
  // the name starts empty
  await expect(page.getByRole('textbox', { name: 'New playlist' })).toBeFocused()
  await page.keyboard.type('Salt and Starlight')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await lists(page)).playlists.length).toBe(1)
  const id = (await lists(page)).playlists[0].id
  await expect(page.getByRole('dialog', { name: 'Add to playlist' })).toHaveCount(0)
  // a second title: the dialog lists the playlist and Escape leaves it alone
  await page.goto('/#/i/' + enc('~fed:lantern'))
  await expect(page.locator('a.btn.primary')).toBeFocused()
  await reach(page, /Add to playlist/, ['ArrowDown'])
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Add to playlist' })).toBeVisible()
  await expect(page.getByRole('dialog').locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Add to playlist' })).toHaveCount(0)
  await expect(page).toHaveURL(/#\/i\//)
  // focus goes back to the button that opened it
  await expect(page.getByRole('button', { name: 'Add to playlist' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Add to playlist' })).toBeVisible()
  await reach(page, /Salt and Starlight/, ['ArrowUp'])
  await page.keyboard.press('Enter')
  await expect.poll(() => names(page, id)).toEqual(['~fed:salt', '~fed:lantern'])

  // top bar, avatar menu, Playlists
  await page.goto('/#/')
  await expect(page.locator('.hero h1')).toBeVisible()
  await reach(page, /^Profile$/, ['ArrowUp', 'ArrowRight'])
  await page.keyboard.press('Enter')
  await reach(page, /^Playlists$/, ['ArrowDown'])
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Playlists' })).toBeVisible()
  await expect(page.locator('main a.card').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/playlist\//)
  await expect(page.locator('.pli')).toHaveCount(2)
  await reach(page, /^Play Salt/, ['ArrowDown'])
  await reach(page, /Move Salt and Starlight down/, ['ArrowRight'])
  await page.keyboard.press('Enter')
  await expect.poll(() => names(page, id)).toEqual(['~fed:lantern', '~fed:salt'])
  // it moved to the last row, and focus did not fall off the page
  await expect(page.getByRole('button', { name: 'Move Salt and Starlight up' })).toBeFocused()

  await reach(page, /Remove Salt and Starlight/, ['ArrowRight'])
  await page.keyboard.press('Enter')
  await expect.poll(() => names(page, id)).toEqual(['~fed:lantern'])
  await expect.poll(() => visible(page)).toBe(true)

  // back to the top row of the page, then along to Rename
  await expect(page.getByRole('button', { name: 'Remove The Lantern Keepers' })).toBeFocused()
  await reach(page, /^Play The Lantern/, ['ArrowLeft'])
  await reach(page, /^Rename/, ['ArrowUp'])
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Name' })).toBeFocused()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('Late show')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Late show' })).toBeVisible()
  expect((await lists(page)).playlists[0].name).toBe('Late show')
  await expect.poll(() => visible(page)).toBe(true)

  // Back leaves the page
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/#\/playlist\//)
})

test('arrow keys alone: the library year menu, and the watchlist and history pages', async ({ page }) => {
  await page.goto('/#/lib/' + enc('~fed:movies'))
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await expect.poll(() => visible(page)).toBe(true)
  await reach(page, /^Year/, ['ArrowRight'])
  await page.keyboard.press('Enter')
  await reach(page, /^2019$/, ['ArrowDown'])
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/year=2019/)
  await expect(page.locator('.grid .card b')).toHaveText(['The Lantern Keepers'])
  await expect.poll(() => visible(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/year=2019/)

  for (const [name, head] of [['Watchlist', 'Watchlist'], ['History', 'History']]) {
    await page.goto('/#/')
    await expect(page.locator('.hero h1')).toBeVisible()
    await reach(page, /^Profile$/, ['ArrowUp', 'ArrowRight'])
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menuitem', { name: 'Watchlist' })).toBeFocused()
    await reach(page, new RegExp('^' + name + '$'), ['ArrowDown'])
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: head })).toBeVisible()
    await expect.poll(() => visible(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/#\/$/)
  }
})

test('arrow keys alone: the player help overlay opens, and Back closes it without leaving', async ({ page }) => {
  await page.goto('/#/play/' + enc('~fed:vesper') + '?at=0')
  await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime ?? -1)).toBeGreaterThan(1)
  await page.keyboard.press('Shift+?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0)
  await expect(page).toHaveURL(/#\/play\//)
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => visible(page)).toBe(true)
  await reach(page, /^Speed/, ['ArrowRight'])
  await page.keyboard.press('Enter')
  await reach(page, /1\.5/, ['ArrowDown'])
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__player.playbackRate)).toBe(1.5)
})
