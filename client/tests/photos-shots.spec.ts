import { mkdirSync } from 'node:fs'
import { owner, photosTest as test } from './fixture'

// A picture of every photo screen at the sizes that matter, for a person to look at.
const dir = 'shots'
mkdirSync(dir, { recursive: true })
const SIZES = [
  { name: 'phone', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, tv: false },
  { name: 'laptop', viewport: { width: 1366, height: 650 }, deviceScaleFactor: 2, tv: false },
  { name: 'tv', viewport: { width: 960, height: 540 }, deviceScaleFactor: 2, tv: true },
  { name: 'hd', viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, tv: true },
]

for (const s of SIZES) {
  test(`photo screens at ${s.name}`, async ({ browser, mock }, info) => {
    test.skip(info.project.name !== 'tv', 'one run is enough')
    test.setTimeout(120000)
    const { tv, name, ...ctx } = s
    const c = await browser.newContext({ ...ctx, baseURL: mock.url })
    if (tv) await c.addInitScript(() => localStorage.setItem('kinora.layout', 'tv'))
    const page = await c.newPage()
    await owner(page)
    let n = 0
    const shot = async (what: string) => { await page.waitForTimeout(500); await page.screenshot({ path: `${dir}/photos-${name}-${String(++n).padStart(2, '0')}-${what}.png` }) }
    await page.goto('/#/photos/family')
    await page.locator('a.pcell').first().waitFor()
    await shot('library')
    await page.getByRole('button', { name: 'Albums' }).click()
    await page.locator('.palbum').first().waitFor()
    await shot('albums')
    await page.goto('/#/photos/family')
    await page.locator('a.pcell').first().click()
    await page.locator('.pv-img').first().waitFor()
    await shot('viewer')
    await page.waitForTimeout(3300)
    await shot('viewer-quiet')
    await page.keyboard.press('Escape')
    await page.goto('/#/search?q=beach')
    await page.locator('.pstrip').waitFor()
    await shot('search')
    await page.goto('/#/owner/photos')
    await page.getByText('Family').first().waitFor()
    await shot('owner')
    await page.getByRole('button', { name: 'Edit Family' }).click()
    await shot('owner-edit')
    await page.goto('/#/saver')
    await page.locator('.saver-img.on').waitFor()
    await shot('saver')
    await c.close()
  })
}
