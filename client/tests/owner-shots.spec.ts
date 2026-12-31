import { mkdirSync } from 'node:fs'
import { owner, test, tvMode } from './fixture'

// A picture of every owner screen and dialog, at three sizes, for a person to look at.
const dir = 'shots'
mkdirSync(dir, { recursive: true })
const H = { 'X-Kinora': '1' }

test('owner screens', async ({ page, csp }, info) => {
  test.setTimeout(120000)
  const size = info.project.name
  if (size === 'tv') await tvMode(page)
  await owner(page)
  let n = 0
  const shot = async (name: string) => { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/owner-${size}-${String(++n).padStart(2, '0')}-${name}.png` }) }
  const go = (s: string) => page.goto('/#/owner/' + s)
  const close = () => page.keyboard.press('Escape')

  await page.request.post('/mock/config', { data: { tmdbKey: false, ffmpeg: false } })
  await page.request.post('/api/play', { headers: H, data: { ref: '~fed:vesper', caps: {}, height: null, audio: null, sub: null, version: null, at: null } })

  await go('libraries')
  await page.getByRole('button', { name: 'Scan all now' }).click()
  await page.waitForTimeout(900)
  await shot('libraries-scanning')
  await page.locator('summary', { hasText: 'Details' }).click({ timeout: 10000 })
  await page.getByText('moov atom').waitFor({ timeout: 10000 })
  await shot('libraries-problems')
  await page.getByRole('button', { name: 'Add a library' }).click()
  await shot('library-add')
  await page.getByRole('button', { name: 'Add a folder' }).click()
  await page.getByRole('button', { name: 'media', exact: true }).click()
  await shot('library-folders')
  await close(); await close()
  await page.getByRole('button', { name: 'Remove Movies' }).click()
  await shot('library-remove')
  await close()

  await go('profiles')
  await page.getByRole('heading', { name: 'Profiles', level: 2 }).waitFor()
  await shot('profiles')
  await page.getByRole('button', { name: 'Edit Juniper' }).click()
  await shot('profile-edit')
  await page.getByRole('dialog').evaluate(d => d.scrollTo(0, 99999))
  await shot('profile-edit-limits')
  await close()
  await page.getByRole('button', { name: 'Delete Guest' }).click()
  await shot('profile-delete')
  await close()

  await go('sharing')
  await page.getByRole('heading', { name: 'Shares you give' }).waitFor()
  await shot('sharing')
  await page.getByRole('button', { name: 'Share with a ship' }).click()
  await shot('share-new')
  await page.getByRole('dialog').evaluate(d => d.scrollTo(0, 99999))
  await shot('share-new-limits')
  await close()
  await page.getByRole('button', { name: /^Preview what ~bus sees/ }).click()
  await shot('share-preview')
  await close()
  await page.getByRole('button', { name: 'Revoke share with ~bus' }).click()
  await shot('share-revoke')
  await close()

  await go('devices')
  await page.getByRole('heading', { name: 'Devices', level: 2 }).waitFor()
  await shot('devices')
  await page.getByRole('button', { name: 'Pair a device' }).click()
  await shot('device-pair')
  await close()

  await go('streams')
  await page.locator('.oc').first().waitFor()
  await shot('streams')

  await go('settings')
  await page.getByRole('heading', { name: 'Settings', level: 2 }).waitFor()
  await shot('settings')

  await go('status')
  await page.getByRole('heading', { name: 'Status', level: 2 }).waitFor()
  await shot('status-missing')
  await page.request.post('/mock/config', { data: { ffmpeg: true } })
  await page.reload()
  await page.getByRole('heading', { name: 'Status', level: 2 }).waitFor()
  await shot('status')

  await page.goto('/#/i/' + '~fed:marigold')
  await page.getByRole('button', { name: 'Edit details' }).click()
  await shot('item-edit')
})
