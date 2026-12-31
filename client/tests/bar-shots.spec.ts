import { mkdirSync } from 'node:fs'
import { expect, musicTest as test, owner, tvMode } from './fixture'

// The select bar with both buttons, at the sizes a person uses, and where focus goes after each dialog.
mkdirSync('shots', { recursive: true })
const albums = async (page: any) => {
  await owner(page); await page.goto('/')
  const lib = (await (await page.request.get('/api/libraries')).json()).find((l: any) => l.kind === 'music')
  await page.goto('/#/lib/' + encodeURIComponent(lib.ref))
  await page.getByRole('button', { name: 'Albums' }).click()
  await page.locator('.grid .card').first().waitFor()
}
const sizes: [string, number, number][] = [['phone390', 390, 844], ['phone360', 360, 740], ['laptop1366', 1366, 650]]

for (const [name, w, h] of sizes) {
  test('select bar ' + name, async ({ page, csp }, info) => {
    test.skip(info.project.name === 'tv')
    await page.setViewportSize({ width: w, height: h })
    await albums(page)
    await page.locator('.selbtn').click()
    const cards = page.locator('.grid .card')
    await cards.nth(0).click(); await cards.nth(1).click()
    const bar = page.locator('.selbar')
    await expect(bar).toBeVisible()
    await page.waitForTimeout(450)
    await page.screenshot({ path: `shots/bar-${name}.png` })
    const boxes = await bar.locator('button, a, .selnum').evaluateAll(l => l.map(e => { const r = e.getBoundingClientRect(); return { t: (e.textContent || e.getAttribute('aria-label') || '').trim(), x: r.x, y: r.y, w: r.width, h: r.height } }).filter(b => b.w > 0))
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]]
      expect(a.x + a.w <= b.x + 1 || b.x + b.w <= a.x + 1 || a.y + a.h <= b.y + 1 || b.y + b.h <= a.y + 1, `${a.t} overlaps ${b.t}`).toBe(true)
    }
    for (const b of boxes) expect(b.x >= 0 && b.x + b.w <= w, b.t + ' is inside the width').toBe(true)
    for (const [btn, dlg] of [['Add to folder', 'dialog'], ['Tag', 'dialog']] as const) {
      const b = bar.getByRole('button', { name: btn, exact: true })
      await b.click()
      await page.getByRole(dlg).first().waitFor()
      await page.waitForTimeout(300)
      await page.screenshot({ path: `shots/bar-${name}-${btn.replace(/ /g, '')}.png` })
      await page.keyboard.press('Escape')
      await expect(b).toBeFocused()
    }
  })
}

test('select bar tv', async ({ page, csp }, info) => {
  test.skip(info.project.name !== 'tv')
  await tvMode(page); await albums(page)
  const press = async (...keys: string[]) => { for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(80) } }
  await page.locator('.selbtn').click()
  await page.locator('.grid .card').nth(0).click(); await page.locator('.grid .card').nth(1).click()
  const bar = page.locator('.selbar')
  await expect(bar).toBeVisible()
  await page.waitForTimeout(450)
  await page.screenshot({ path: 'shots/bar-tv.png' })
  for (const btn of ['Add to folder', 'Tag']) {
    const b = bar.getByRole('button', { name: btn, exact: true })
    await b.focus(); await press('Enter')
    await page.getByRole('dialog').first().waitFor()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `shots/bar-tv-${btn.replace(/ /g, '')}.png` })
    await press('Escape')
    await expect(b).toBeFocused()
  }
})
