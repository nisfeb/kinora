import { mkdirSync } from 'node:fs'
import { owner, test } from './fixture'

// The edit form, tags, the who-sees-more panel and the bulk tags, at three sizes, for a person to look at.
const dir = 'shots'
mkdirSync(dir, { recursive: true })
const H = { 'X-Kinora': '1' }
const sizes = [[390, 844], [1366, 650], [1920, 1080]] as const

test('edit screens', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the sizes are set here, so once is enough')
  test.setTimeout(120000)
  await owner(page)
  const zed = await (await page.request.post('/api/admin/profiles', { headers: H, data: { name: 'Zed', limits: { libs: null, block: ['Heist'] } } })).json()
  await page.request.post('/api/admin/groups', { headers: H, data: { name: 'Family', pids: [zed.id], ships: [], libs: [], folders: [], age: null, unrated: false, block: [] } })
  await page.request.post('/api/admin/tags', { headers: H, data: { refs: ['~fed:marigold'], add: ['Heist'] } })
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h })
    const shot = async (name: string) => { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/edit-${w}x${h}-${name}.png` }) }
    await page.goto('/#/i/' + encodeURIComponent('~fed:marigold'))
    await page.getByRole('button', { name: 'Edit details' }).click()
    const dlg = page.getByRole('dialog', { name: /^Edit / })
    await dlg.getByLabel('Title', { exact: true }).fill('Marigold Lane')
    await shot('form')
    await dlg.getByRole('button', { name: 'Remove tag Heist' }).click()
    await dlg.getByLabel('Add a tag', { exact: true }).fill('Cozy, Slow')
    await dlg.getByRole('button', { name: 'Add tag' }).click()
    await dlg.getByText(/will see 1 more title/).waitFor()
    await dlg.getByRole('status').scrollIntoViewIfNeeded()
    await shot('tags-and-panel')
    await dlg.getByRole('group', { name: 'Person 1' }).scrollIntoViewIfNeeded()
    await shot('people')
    await dlg.getByRole('button', { name: 'Save' }).click()
    await page.getByRole('alertdialog').waitFor()
    await shot('confirm')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
    await dlg.getByRole('button', { name: 'Cancel' }).click()
    // the bulk tags are opened by whichever screen uses them. A build with a hook named __bulk shows them here.
    if (await page.evaluate(() => !!(window as any).__bulk)) {
      await page.evaluate(() => (window as any).__bulk([{ ref: '~fed:marigold', title: 'Marigold Lane' }, { ref: '~fed:harbors1e1', title: 'Harbor' }]))
      await page.getByRole('dialog', { name: 'Tag titles' }).getByLabel('Add tags').fill('Heist, Cozy')
      await shot('bulk-tags')
      await page.keyboard.press('Escape')
    }
  }
})
