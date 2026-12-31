import { mkdirSync } from 'node:fs'
import { expect, owner, test, tvMode } from './fixture'

// A picture of every folder and group screen, at 390x844, 1366x650 and 1920x1080, for a person to look at.
const dir = 'shots'
mkdirSync(dir, { recursive: true })
const H = { 'X-Kinora': '1' }

test('folder screens', async ({ page, csp }, info) => {
  test.setTimeout(120000)
  let size = info.project.name
  if (size === 'tv') await tvMode(page)
  if (size === 'desktop') { size = 'laptop'; await page.setViewportSize({ width: 1366, height: 650 }) }
  await owner(page)
  let n = 0
  const shot = async (name: string) => { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/folders-${size}-${String(++n).padStart(2, '0')}-${name}.png` }) }
  const close = () => page.keyboard.press('Escape')
  await page.request.post('/api/admin/profiles', { headers: H, data: { name: 'Nora', limits: { libs: [], folders: [] } } })

  await page.goto('/#/folders')
  await page.getByRole('link', { name: /^Cozy\b/ }).first().waitFor()
  await shot('list')
  await page.getByRole('button', { name: 'New folder' }).click()
  await shot('new')
  await close()
  await page.goto('/#/folders/cozyfolder01')
  await page.getByRole('heading', { name: 'Cozy', level: 1 }).waitFor()
  await shot('folder')
  await page.getByRole('button', { name: 'Take titles out' }).click()
  await shot('manage')
  await page.getByRole('button', { name: 'Take titles out' }).click()
  await page.getByRole('button', { name: 'Add titles' }).first().click()
  await page.getByRole('searchbox', { name: 'Find titles to add' }).fill('vesper')
  await page.getByRole('button', { name: /^Vesper/ }).click()
  await shot('add-titles')
  await close()
  await page.getByRole('button', { name: 'Rename or move' }).click()
  await page.getByRole('button', { name: 'Inside', exact: true }).click()
  await shot('move-menu')
  await close(); await close()
  await page.goto('/#/folders/cozysub00001')
  await page.getByRole('heading', { name: 'Cozy Sub', level: 1 }).waitFor()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await shot('delete')
  await close()
  await page.goto('/#/folders/cozyfolder01')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await shot('delete-with-subfolders')
  await close()

  await page.goto('/#/i/~fed:vesper')
  await page.getByRole('button', { name: 'Add to folder' }).click()
  await shot('add-to-folder')
  await close()

  await page.goto('/#/owner/profiles')
  await page.getByRole('button', { name: 'Edit Nora' }).click()
  await page.getByRole('dialog').getByRole('switch', { name: 'Private' }).click()
  await shot('profile-folders')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await shot('warning')
  await close(); await close()

  await page.goto('/#/owner/groups')
  await page.getByText('No groups.').waitFor()
  await shot('groups-empty')
  await page.getByRole('button', { name: 'Add a group' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Name').fill('Teens')
  await dlg.getByRole('switch', { name: 'Nora' }).click()
  await dlg.getByRole('switch', { name: 'Private' }).click()
  await shot('group-form')
  await dlg.getByRole('button', { name: 'Save group' }).click()
  await page.getByRole('alertdialog').waitFor()
  // The dimmed layer of the warning covers the whole screen, not only the scrolled form that it was opened from.
  await expect.poll(() => page.evaluate(() => { const r = [...document.querySelectorAll('.scrim')].pop()!.getBoundingClientRect(); return [r.left, r.top, r.width - innerWidth, r.height - innerHeight].map(Math.round) })).toEqual([0, 0, 0, 0])
  await shot('group-warning')
  await page.getByRole('alertdialog').getByRole('button').last().click()
  await page.getByRole('heading', { name: 'Teens' }).first().waitFor()
  await shot('groups')
  await page.getByRole('button', { name: /^Delete Teens/ }).click()
  await shot('group-delete')
  await close()

  await page.goto('/#/owner/sharing')
  await shot('sharing')
})
