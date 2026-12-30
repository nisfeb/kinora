import { mkdirSync } from 'node:fs'
import { expect, musicTest as test, owner, tvMode } from './fixture'

// Pictures of the music screens, at three sizes, for a person to look at.
const dir = 'shots'
mkdirSync(dir, { recursive: true })
const enc = encodeURIComponent

test('music screens', async ({ page, csp }, info) => {
  test.setTimeout(90000)
  const size = info.project.name
  if (size === 'tv') await tvMode(page)
  await owner(page)
  const shot = async (name: string) => { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/${size}-music-${name}.png` }) }
  await page.goto('/#/')
  await shot('01-home')
  await page.goto('/#/lib/' + enc('~fed:music'))
  await expect(page.locator('.card')).toHaveCount(3)
  await shot('02-artists')
  await page.goto('/#/i/' + enc('~fed:saltchoir'))
  await expect(page.locator('.info h1')).toBeVisible()
  await shot('03-artist')
  await page.goto('/#/i/' + enc('~fed:saltchoir_tides_2019'))
  await expect(page.locator('.trk')).toHaveCount(4)
  await shot('04-album')
  await page.getByRole('button', { name: 'Play Kelp Hymn' }).click()
  await expect(page.locator('.mbar .mt b')).toHaveText('Kelp Hymn')
  await shot('05-album-playing')
  await page.goto('/#/i/' + enc('~fed:various_mixtape_2020'))
  await page.getByRole('button', { name: 'Play next', exact: true }).click()
  await expect(page.getByRole('status').first()).toBeVisible()
  await shot('06-toast')
  await page.locator('.mbar').getByRole('button', { name: 'Queue', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Queue' })).toBeVisible()
  await shot('07-queue')
  await page.keyboard.press('Escape')
  await page.goto('/#/lib/' + enc('~fed:music'))
  await page.getByRole('button', { name: 'Tracks' }).click()
  await expect(page.locator('.trk')).toHaveCount(13)
  await shot('08-tracks')
  await page.goto('/#/search')
  await page.getByRole('searchbox', { name: 'Search' }).fill('lantern')
  await expect(page.locator('.trk').first()).toBeVisible()
  await shot('09-search')
})
