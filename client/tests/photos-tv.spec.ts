import { expect, owner, photosTest, bigTest, tvMode } from './fixture'

// Rows of thumbnails that lie wholly in the window under the header.
const rows = (page: any) => page.evaluate(() => {
  const top = document.querySelector('.top')!.getBoundingClientRect().bottom, ys = new Set<number>()
  for (const c of document.querySelectorAll('a.pcell')) { const r = c.getBoundingClientRect(); if (r.top >= top && r.bottom <= innerHeight) ys.add(Math.round(r.top)) }
  return ys.size
})

for (const [name, w, h] of [['tv', 960, 540], ['laptop', 1366, 650]] as const) {
  photosTest(`three rows of photos fit on the ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    if (name === 'tv') await tvMode(page)
    await owner(page)
    await page.goto('/#/photos/family')
    await page.locator('a.pcell').first().waitFor()
    await expect.poll(() => rows(page)).toBeGreaterThanOrEqual(3) // the page slides in first
  })
}

photosTest('on the TV the first photo has the focus and the remote does the rest', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 })
  await tvMode(page)
  await owner(page)
  await page.goto('/#/photos/family')
  await expect(page.locator('a.pcell').first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Photo viewer' })).toBeVisible()
  await page.keyboard.press('Escape') // Back
  await expect(page.getByRole('dialog', { name: 'Photo viewer' })).toHaveCount(0)
  await expect(page.locator('a.pcell:focus')).toHaveCount(1)
})

photosTest('the owner goes through the ones left out with the arrows and one key each', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 })
  await tvMode(page)
  await owner(page)
  await page.goto('/#/photos/family?best=0')
  await expect(page.locator('a.pcell').first()).toBeFocused()
  await page.keyboard.press('Enter')
  const cap = page.locator('.pv-cap b'), pick = page.locator('.pv-pick')
  await expect(cap).toBeVisible()
  const first = await cap.textContent()
  await expect(pick).toHaveText('Add to the good ones')
  await page.keyboard.press('Enter')
  await expect(pick).toHaveText('Leave out of the good ones')
  await expect(cap).toHaveText(first!)
  await page.keyboard.press('ArrowRight')
  await expect(cap).not.toHaveText(first!)
  await page.keyboard.press('Enter')
  await expect(pick).toHaveText('Leave out of the good ones')
  expect((await (await page.request.get('/api/photos?lib=family&best=0')).json()).total).toBe(58)
  // Down reaches the buttons, the arrows move between them, Up comes back to the photo
  await page.keyboard.press('ArrowDown')
  await expect(pick).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('button', { name: 'Previous photo' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('dialog', { name: 'Photo viewer' })).toBeFocused()
})

photosTest('the page does not scroll by itself', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 })
  await tvMode(page)
  await owner(page)
  await page.goto('/#/photos/family')
  await page.locator('a.pcell').first().waitFor()
  await page.waitForTimeout(4000)
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

bigTest('50,000 photos stay quick: few nodes, and a key answers fast', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 })
  await tvMode(page)
  await owner(page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.goto('/#/photos/archive')
  await expect(page.locator('a.pcell').first()).toBeFocused()
  expect(await page.locator('a.pcell').count()).toBeLessThan(400)
  const times: number[] = []
  for (let i = 0; i < 25; i++) {
    await page.evaluate(() => { (window as any).__t = performance.now(); (window as any).__from = document.activeElement })
    await page.keyboard.press('ArrowDown')
    times.push(await page.evaluate(() => new Promise<number>(done => {
      const tick = () => document.activeElement !== (window as any).__from ? done(performance.now() - (window as any).__t) : requestAnimationFrame(tick)
      tick()
    })))
  }
  console.log('key response ms (4x slower CPU): ' + times.map(t => Math.round(t)).join(' '))
  expect(Math.max(...times)).toBeLessThan(300)
  await page.keyboard.press('End')
  await expect(page.locator('a.pcell:focus')).toHaveCount(1)
  expect(await page.locator('a.pcell').count()).toBeLessThan(400)
})
