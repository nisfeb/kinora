import { expect, owner, test, tvMode } from './fixture'

const visible = (page: any) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement
  const r = e?.getBoundingClientRect()
  return !!r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && e !== document.body
})

test('arrow keys alone: pick profile, open a film, play, pause, go back', async ({ page }) => {
  await tvMode(page)
  await owner(page, null)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Who is watching?' })).toBeVisible()
  await expect.poll(() => visible(page)).toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.locator('.hero h1')).toBeVisible()
  await expect.poll(() => visible(page)).toBe(true)

  for (let i = 0; i < 12 && !/#\/i\//.test(page.url()); i++) {
    await page.keyboard.press('ArrowDown'); await page.waitForTimeout(120)
    expect(await visible(page)).toBe(true)
    if (i === 1) await page.keyboard.press('Enter')
  }
  await expect(page).toHaveURL(/#\/i\//)
  await expect(page.locator('.info h1')).toBeVisible()
  await expect.poll(() => visible(page)).toBe(true)
  await expect(page.locator('a.btn.primary')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/play\//)
  await expect(page.getByRole('dialog', { name: 'Resume' }).or(page.locator('video'))).toBeVisible()
  if (await page.getByRole('dialog', { name: 'Resume' }).count()) await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime ?? -1)).toBeGreaterThan(0.5)
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => visible(page)).toBe(true)
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__player.paused)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/#\/play\//)
  await expect.poll(() => visible(page)).toBe(true)
})

test('on a TV the volume slider is gone and the seek bar needs Enter before the arrows change it', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/play/' + encodeURIComponent('~fed:vesper') + '?at=0')
  const time = () => page.evaluate(() => (window as any).__player?.currentTime ?? -1)
  await expect.poll(time).toBeGreaterThan(1)
  await expect(page.getByRole('slider', { name: 'Volume' })).toHaveCount(0)
  await page.keyboard.press('k')
  const seek = page.getByRole('slider', { name: 'Seek' })
  await seek.focus()
  const t0 = await time()
  await page.keyboard.press('ArrowRight')
  expect(Math.abs((await time()) - t0)).toBeLessThan(1)
  await seek.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowRight')
  await expect.poll(time).toBeGreaterThan(t0 + 8)
  await page.keyboard.press('Enter')
  const t1 = await time()
  await page.keyboard.press('ArrowRight')
  expect(Math.abs((await time()) - t1)).toBeLessThan(1)
  await expect(seek).not.toBeFocused()
})

test('on a TV Enter skips the intro when the controls are hidden, and takes nothing from them when they are not', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/play/' + encodeURIComponent('~fed:vesper') + '?at=0')
  const time = () => page.evaluate(() => (window as any).__player?.currentTime ?? -1)
  const btn = page.getByRole('button', { name: 'Skip intro' })
  await expect(page.locator('.playshell[data-hide]')).toHaveCount(1, { timeout: 9000 })
  await expect(btn).toBeFocused()
  // the arrows still seek, and Down still reaches the controls
  await page.keyboard.press('ArrowLeft')
  await expect.poll(time).toBeLessThan(5)
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.controls button:focus')).toHaveCount(1)
  await expect(page.locator('.playshell[data-hide]')).toHaveCount(1, { timeout: 9000 })
  await expect(btn).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(time).toBeGreaterThan(11.9)
  await expect(btn).toHaveCount(0)
})

test('details that arrive late do not take the focus from someone who has moved on', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/')
  const card = page.locator('main a.card[data-fk="~fed:vesper"]').first()
  await expect(card).toBeVisible()
  let go = () => {}
  const held = new Promise<void>(ok => { go = ok })
  await page.route('**/api/items/~fed*vesper', async r => { await held; await r.continue() })
  await card.focus(); await page.keyboard.press('Enter')
  const later = page.locator('.info').getByRole('button', { name: /watchlist/i })
  await expect(later).toBeVisible() // from the card, before the details
  await page.keyboard.press('ArrowDown') // nothing has the focus yet, so the first arrow gives it to Play
  await expect(page.locator('.info .actions a.primary')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.info').getByRole('button', { name: 'Watch together' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(later).toBeFocused()
  go()
  await expect(page.locator('.info').getByRole('button', { name: 'Add to playlist' })).toBeVisible()
  await expect(page.locator('.below').getByText('Cast')).toBeVisible()
  await page.waitForTimeout(200)
  await expect(later).toBeFocused()
})

test('on a TV Enter pauses while the controls are hidden, and Up from the buttons reaches the seek bar, which says what it does when armed', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/play/' + encodeURIComponent('~fed:orchard') + '?at=14000')
  const paused = () => page.evaluate(() => (window as any).__player.paused)
  await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime ?? -1)).toBeGreaterThan(0.5)
  await expect(page.locator('.playshell[data-hide]')).toHaveCount(1, { timeout: 9000 })
  await page.keyboard.press('Enter')
  await expect.poll(paused).toBe(true)
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('button', { name: 'Play' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  const seek = page.getByRole('slider', { name: 'Seek' })
  await expect(seek).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.tip')).toContainText('Left and Right')
})

test('on a TV the Up next card goes away with Back and the player stays', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/play/' + encodeURIComponent('~fed:harbors1e2') + '?at=0')
  await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime ?? -1)).toBeGreaterThan(1)
  await page.evaluate(() => { (window as any).__player.currentTime = 39 })
  const card = page.getByRole('dialog', { name: 'Up next' })
  await expect(card).toBeVisible({ timeout: 10000 })
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  expect(page.url()).toContain('/play/')
})

test('on a TV the controls, the title and the cues stay inside the safe margin of 5%', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/play/' + encodeURIComponent('~fed:orchard') + '?at=0')
  await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime ?? -1)).toBeGreaterThan(0.5)
  const box = (sel: string) => page.locator(sel).first().evaluate(e => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })
  const w = 1920, h = 1080
  expect((await box('.topbar .ttl')).t).toBeGreaterThanOrEqual(h * 0.05)
  expect((await box('.topbar .btn')).l).toBeGreaterThanOrEqual(w * 0.05 - 1)
  expect((await box('.controls .buttons')).b).toBeLessThanOrEqual(h * 0.95)
  // the picture fills the screen, only the cues move in
  expect((await box('.playshell video')).b).toBe(h)
  await page.evaluate(() => (window as any).__player.pause())
  const low = () => page.screenshot({ clip: { x: 0, y: h * 0.95, width: w, height: h * 0.05 } })
  const above = () => page.screenshot({ clip: { x: 0, y: h * 0.8, width: w, height: h * 0.15 } })
  await page.waitForTimeout(500)
  const [low0, above0] = [await low(), await above()]
  await page.evaluate(() => {
    const t = (window as any).__player.addTextTrack('subtitles')
    t.mode = 'showing'
    t.addCue(new VTTCue(0, 3600, 'one line of text\nand one more'))
  })
  await expect.poll(async () => (await above()).equals(above0)).toBe(false)
  expect((await low()).equals(low0)).toBe(true)
})

const here = (page: any) => page.evaluate(() => { const e = document.activeElement as HTMLElement; return e === document.body ? 'BODY' : (e.getAttribute('aria-label') || e.textContent || '').trim() })

test('Down from Play on a show page reaches the seasons before the cast (U25)', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/i/' + encodeURIComponent('~fed:kestrel'))
  await expect(page.locator('.below .person').first()).toBeVisible()
  await page.locator('.info .actions a.primary').focus()
  const seen: string[] = []
  for (let i = 0; i < 4 && !(await page.evaluate(() => !!document.activeElement?.closest('.below'))); i++) {
    await page.keyboard.press('ArrowDown')
    seen.push(await page.evaluate(() => document.activeElement?.closest('.person') ? 'cast' : document.activeElement?.closest('.below') ? 'below' : 'info'))
  }
  expect(await page.evaluate(() => !!document.activeElement?.closest('.person'))).toBe(false)
  await expect(page.locator('.below a.card').first()).toBeFocused()
})

test('Up from Pause reaches the seek bar, not the Back button (U28)', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.goto('/#/play/' + encodeURIComponent('~fed:vesper') + '?at=0')
  await expect.poll(() => page.evaluate(() => (window as any).__player?.currentTime ?? -1)).toBeGreaterThan(0.5)
  await page.locator('.buttons .big').focus()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('slider', { name: 'Seek' })).toBeFocused()
})

test('an empty page still takes the arrows, and Playlists offers a way on (U26)', async ({ page }) => {
  await tvMode(page)
  await owner(page)
  await page.route('**/api/lists', r => r.fulfill({ json: { later: [], playlists: [] } }))
  await page.goto('/#/playlists')
  await expect(page.getByText('No playlists yet')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Browse films' })).toBeFocused()
})

test('the sign-in screen has the focus, also after the code (U23)', async ({ page }) => {
  await tvMode(page)
  await page.goto('/')
  await expect(page.getByRole('tab', { name: 'Pair this device' })).toBeFocused()
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.locator('.paircode')).toBeVisible()
  expect(await here(page)).not.toBe('BODY')
  await expect(page.getByText('Owner area')).toBeVisible()
})

test('a wrong PIN keeps the focus on the pad and Back still closes it (U24)', async ({ page }) => {
  await tvMode(page)
  await owner(page, null)
  await page.goto('/')
  await page.getByRole('button', { name: /Juniper/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeFocused()
  await page.keyboard.type('9999')
  await page.getByRole('button', { name: 'Enter', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: /not right/ })).toBeVisible()
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Juniper/ })).toBeFocused() // U51
})
