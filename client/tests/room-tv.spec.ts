import { expect, owner, test, tvMode } from './fixture'

const X = { 'X-Kinora': '1' }
const time = (page: any) => page.evaluate(() => (window as any).__player?.currentTime ?? -1)
const focused = (page: any) => page.evaluate(() => (document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || '').trim())
// Press the arrow until the focus is on the named button, as a remote would.
const reach = async (page: any, name: RegExp, key = 'ArrowRight') => {
  for (let i = 0; i < 14 && !name.test(await focused(page)); i++) { await page.keyboard.press(key); await page.waitForTimeout(100) }
  expect(await focused(page)).toMatch(name)
}

test('a remote starts a room, reaches Leave, and ends it', async ({ page, request }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/i/' + encodeURIComponent('~fed:salt'))
  await expect(page.locator('.info h1')).toBeVisible()
  await reach(page, /^Watch together/, 'ArrowRight')
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog', { name: 'Watch together' })
  await expect(dlg).toBeVisible()
  // the arrows and Enter pick a friend, then start
  await expect(dlg.getByRole('button', { name: '~pel' })).toBeVisible()
  await reach(page, /^~(pel|bus)/, "ArrowUp")
  await page.keyboard.press('Enter')
  await expect(dlg.locator('[aria-pressed=true]').first()).toHaveAttribute('aria-pressed', 'true')
  await reach(page, /^Start/, 'ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/room=/)
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  // the intro button sits between the seek bar and the top bar, so it goes first
  await page.keyboard.press('s')
  await expect(page.getByRole('button', { name: 'Skip intro' })).toHaveCount(0)
  await page.keyboard.press('ArrowUp')
  await reach(page, /^Leave/, 'ArrowUp')
  await reach(page, /^End for everybody/, 'ArrowRight')
  await page.keyboard.press('Enter')
  await expect(page).not.toHaveURL(/#\/play\//)
  await expect(page.getByRole('region', { name: 'Invitations to watch together' })).toHaveCount(0)
})

test('a remote joins an invitation from Home, and a member who may not steer is not stuck', async ({ page, request }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/')
  await expect(page.locator('.hero h1')).toBeVisible()
  const mock = new URL(page.url()).origin
  const id = (await (await page.request.post(mock + '/mock/room', { data: { host: '~pel', ref: '~fed:vesper', open: false } })).json()).id
  await page.request.post(mock + `/mock/room/${id}/as`, { data: { ship: '~pel', dev: 'starter', act: 'play' } })
  const join = page.getByRole('link', { name: 'Join The Vesper Line' }).or(page.getByRole('link', { name: /^Join / }))
  await expect(join.first()).toBeVisible()
  // the notice may be scrolled under the header, so the remote joins from the Home row
  await expect(page.getByRole('heading', { name: 'Watching together' })).toBeVisible()
  await reach(page, /Vesper/, 'ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/room=/)
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  // steering is off: the arrows reach Leave, and the disabled buttons are passed over
  await page.keyboard.press('ArrowUp')
  await reach(page, /^Leave/, 'ArrowUp')
  await page.keyboard.press('Enter')
  await expect(page).not.toHaveURL(/#\/play\//)
})

test('a remote joins from the notice on another screen, and hides one that is not shared', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/search')
  const mock = new URL(page.url()).origin
  const post = (p: string, data: object) => page.request.post(mock + p, { data })
  const id = (await (await post('/mock/room', { host: '~pel', ref: '~fed:vesper', open: true })).json()).id
  await post(`/mock/room/${id}/as`, { ship: '~pel', dev: 'starter', act: 'play' })
  await post('/mock/room', { host: '~bus', ref: '~fed:salt', unshared: true })
  const note = page.getByRole('region', { name: 'Invitations to watch together' })
  await expect(note).toContainText('~bus invites you to a film that is not shared')
  // from the search box, down to the notice that floats over the page
  const toNotice = async (to: RegExp) => {
    await page.getByRole('searchbox').focus()
    await reach(page, to, 'ArrowDown')

  // from the search box, up to the notice, and left to its Join
  const toNotice = async () => {
    await page.getByRole('searchbox').focus()
    await page.keyboard.press('ArrowUp')
    await reach(page, /^Join /, 'ArrowLeft')
  }
  await toNotice(/^Hide the invitation from ~bus/)
  await page.keyboard.press('Enter')
  await expect(note).not.toContainText('not shared')
  await toNotice(/^Hide the invitation from ~pel/)
  await reach(page, /^Join /, 'ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/room=/)
})
