import { expect, owner, test, tvMode } from './fixture'

// The Pictures panel with the arrow keys, Enter and Back alone, at television size.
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

// Along the buttons of the page to Pictures, however many there are and wherever the line breaks.
async function toPictures(page: any) {
  for (let i = 0; i < 12 && (await name(page)).id !== 'Pictures'; i++)
    await page.keyboard.press(await page.evaluate(() => {
      const a = document.activeElement!.getBoundingClientRect(), b = [...document.querySelectorAll('.actions .btn')].find(e => e.textContent === 'Pictures')!.getBoundingClientRect()
      return b.top >= a.bottom ? 'ArrowDown' : b.bottom <= a.top ? 'ArrowUp' : b.left > a.left ? 'ArrowRight' : 'ArrowLeft'
    }))
  expect((await name(page)).id).toBe('Pictures')
}

const ref = '~fed:lantern'
const poster = (page: any) => page.locator('img[src*="/poster/"]').first()
const src = async (page: any) => (await poster(page).getAttribute('src'))!.split('?')[0]

test.beforeEach(async ({ page }) => { await tvMode(page); await owner(page); await page.request.post('/mock/config', { data: { tmdbKey: true } }) })

test('the panel opens, a TMDB picture is chosen and Back closes it, with the arrows alone', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/#/i/' + encodeURIComponent(ref))
  await expect(page.locator('.info h1')).toBeVisible()
  const found = await src(page)
  await page.getByRole('button', { name: 'Add to playlist' }).focus()
  await toPictures(page)
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog')
  await expect(dlg).toBeVisible()
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'shots/artwork-tv-1920x1080.png' })
  // Back closes it and focus returns to the button that opened it
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  expect((await name(page)).id).toBe('Pictures')
  await page.keyboard.press('Enter')
  await expect(dlg).toBeVisible()
  await reach(page, /Use TMDB poster/)
  await page.keyboard.press('Enter')
  await expect(dlg).toHaveCount(0)
  await expect.poll(() => src(page)).not.toBe(found)
})

test('left and right on the kind tabs change the tab and never trap the focus', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/#/i/' + encodeURIComponent(ref))
  await expect(page.locator('.info h1')).toBeVisible()
  await page.getByRole('button', { name: 'Add to playlist' }).focus()
  await toPictures(page)
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog')
  await expect(dlg).toBeVisible()
  await page.waitForTimeout(400) // the panel is still loading its pictures
  const [poster, backdrop] = [dlg.getByRole('radio', { name: 'Poster' }), dlg.getByRole('radio', { name: 'Backdrop' })]
  await poster.focus()
  await page.keyboard.press('ArrowRight')
  await expect(backdrop).toBeFocused()
  await expect(backdrop).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowRight') // round to the first, not stuck at the end
  await expect(poster).toBeFocused()
  await page.keyboard.press('ArrowDown') // down leaves the tabs
  expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).not.toBe('radio')
  expect((await name(page)).seen).toBe(true)
  await page.keyboard.press('ArrowUp') // and up comes back to them
  expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('radio')
})
