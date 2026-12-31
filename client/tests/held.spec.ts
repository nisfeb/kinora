import { mkdirSync } from 'node:fs'
import { expect, owner, test } from './fixture'

const H = { 'X-Kinora': '1' }
const GONE = { from: null, twin: false, rating: null, labels: ['scary'] }
const LIVE = { from: 'lantern', twin: true, rating: null, labels: ['gore'] }
const hold = (page: any, entries: unknown[]) => page.request.post('/mock/hold', { data: { iid: 'marigold', entries } })
const open = async (page: any) => {
  await page.goto('/#/i/' + encodeURIComponent('~fed:marigold'))
  await page.getByRole('button', { name: 'Edit details' }).click()
  const dlg = page.getByRole('dialog', { name: /^Edit / })
  await expect(dlg.getByLabel('Title', { exact: true })).toBeVisible()
  return dlg
}
const sentOf = (page: any) => {
  const sent: string[] = []
  page.on('request', (r: any) => { if (r.method() === 'POST' && r.url().endsWith('/release')) sent.push(r.postData()) })
  return sent
}

test.beforeEach(async ({ page }) => { await owner(page) })

test.describe('limits held from other copies', () => {
  test('the owner sees each source, a live one points to its title, and a gone one is let go of after the confirm', async ({ page }) => {
    await hold(page, [GONE, LIVE])
    const sent = sentOf(page)
    const dlg = await open(page)
    const box = dlg.getByRole('group', { name: 'Limits from other copies and titles' })
    await expect(box.getByText('Also hidden by the labels of a copy that is gone (scary).')).toBeVisible()
    await expect(box.getByText(/Also hidden by the labels of another copy: .*\(gore\)\. To change it, edit that one\./)).toBeVisible()
    await expect(box.getByRole('link', { name: 'The Lantern Keepers' })).toHaveAttribute('href', /lantern/)
    await expect(box.getByRole('button')).toHaveCount(1) // a source that is there has none
    await box.getByRole('button', { name: /Let go of the limit from a copy that is gone/ }).click()
    const sure = page.getByRole('alertdialog', { name: 'This lets people see more' })
    await expect(sure).toContainText('Juniper will see 1 more title')
    await sure.getByRole('button', { name: 'Cancel' }).click()
    expect(sent).toEqual([])
    await expect(box.getByText(/a copy that is gone/)).toBeVisible()
    await box.getByRole('button', { name: /Let go of the limit/ }).click()
    await page.getByRole('alertdialog', { name: 'This lets people see more' }).getByRole('button', { name: 'Save and let them see it' }).click()
    await expect(box.getByText(/a copy that is gone/)).toHaveCount(0)
    await expect(box.getByText(/another copy/)).toBeVisible()
    expect(sent.map(s => JSON.parse(s))).toEqual([{ rating: null, labels: ['scary'] }])
    const now = await (await page.request.get('/api/admin/items/marigold')).json()
    expect(now.held.map((h: any) => [h.gone, h.labels])).toEqual([[false, ['gore']]])
    expect(now.scanned.labels).toContain('gore')
    expect(now.scanned.labels).not.toContain('scary')
  })

  test('a limit that nobody is held back by is let go of after a plain confirm, and a title without any shows no line', async ({ page }) => {
    await hold(page, [{ from: null, twin: false, rating: null, labels: ['from-file'] }])
    let dlg = await open(page)
    const box = dlg.getByRole('group', { name: 'Limits from other copies and titles' })
    await box.getByRole('button', { name: /Let go of the limit/ }).click()
    const sure = page.getByRole('alertdialog')
    await expect(sure).toContainText(/Let go of this limit|This lets people see more/)
    await sure.getByRole('button', { name: /Let go of it|Save and let them see it/ }).click()
    await expect(box).toHaveCount(0)
    await dlg.getByRole('button', { name: 'Cancel' }).click()
    dlg = await open(page)
    await expect(dlg.getByRole('group', { name: 'Limits from other copies and titles' })).toHaveCount(0)
  })

  test('the gateway refuses a limit that follows a title that is there, and nothing of it reaches another profile', async ({ page }) => {
    await hold(page, [GONE, LIVE])
    const rel = (data: unknown) => page.request.post('/api/admin/items/marigold/release', { headers: H, data })
    expect((await rel({ rating: null, labels: ['gore'] })).status()).toBe(409)
    expect((await rel({ rating: null, labels: ['nothing'] })).status()).toBe(404)
    const asked = await page.request.post('/api/admin/would', { headers: H, data: { release: { iid: 'marigold', rating: null, labels: ['gore'] } } })
    expect(asked.status()).toBe(409)
    await owner(page, 'kid')
    for (const u of ['/api/items/~fed:marigold', '/api/items']) expect(await (await page.request.get(u)).text()).not.toMatch(/scary|gore|held/)
    expect((await page.request.get('/api/admin/items/marigold')).status()).toBeGreaterThanOrEqual(400)
    expect((await rel({ rating: null, labels: ['scary'] })).status()).toBeGreaterThanOrEqual(400)
    await owner(page)
    expect((await (await page.request.get('/api/admin/items/marigold')).json()).held).toHaveLength(2)
  })
})

test('when the ship cannot say who a release changes, the button says so and does not confirm as if nobody gained', async ({ page }) => {
  await hold(page, [GONE])
  await page.route('**/api/admin/would', r => r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"cannot-tell","message":"x"}' }))
  const dlg = await open(page)
  await dlg.getByRole('button', { name: /Let go of the limit/ }).click()
  const sure = page.getByRole('alertdialog', { name: 'Cannot tell who this changes' })
  await expect(sure).toContainText('may let someone see a title')
  await expect(sure.getByRole('button', { name: 'Save anyway' })).toBeVisible()
  await expect(page.getByRole('alertdialog', { name: 'Let go of this limit?' })).toHaveCount(0)
})

// The line, at the sizes of a phone, a laptop and a TV, for a person to look at.
test('held limits at three sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the sizes are set here, so once is enough')
  mkdirSync('shots', { recursive: true })
  await hold(page, [GONE, LIVE])
  for (const [w, h] of [[390, 844], [1366, 650], [1920, 1080]] as const) {
    await page.setViewportSize({ width: w, height: h })
    const dlg = await open(page)
    const box = dlg.getByRole('group', { name: 'Limits from other copies and titles' })
    await box.scrollIntoViewIfNeeded()
    await page.waitForTimeout(450)
    await page.screenshot({ path: `shots/held-${w}x${h}-line.png` })
    await box.getByRole('button', { name: /Let go of the limit/ }).click()
    await expect(page.getByRole('alertdialog')).toContainText('Juniper will see 1 more title')
    await page.waitForTimeout(450)
    await page.screenshot({ path: `shots/held-${w}x${h}-confirm.png` })
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
    await dlg.getByRole('button', { name: 'Cancel' }).click()
  }
})
