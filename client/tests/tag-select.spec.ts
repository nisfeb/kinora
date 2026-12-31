import { expect, musicTest, owner, test } from './fixture'

const LIB = '/#/lib/' + encodeURIComponent('~fed:movies')
// The ids of most films of the mock are too short for the tag routes. The albums of the music library have long ones.
const albums = async (page: any) => {
  await owner(page); await page.goto('/')
  const lib = (await (await page.request.get('/api/libraries')).json()).find((l: any) => l.kind === 'music')
  await page.goto('/#/lib/' + encodeURIComponent(lib.ref))
  await page.getByRole('button', { name: 'Albums' }).click()
  await expect(cards(page).first()).toBeVisible()
}
const H = { 'X-Kinora': '1' }
const cards = (page: any) => page.locator('.grid .card')
// the tags that the owner added, as the agent keeps them
const labels = async (page: any, ref: string) => (await (await page.request.get('/api/admin/items/' + ref.slice(5))).json()).edit.tags as string[]

musicTest('the selected titles get a tag from the bar, by mouse and by touch', async ({ page }, info) => {
  await albums(page)
  const tag = 'Pick' + info.project.name
  const tap = (i: number) => info.project.name === 'phone' ? cards(page).nth(i).tap() : cards(page).nth(i).click()
  await page.locator('.selbtn').click()
  await expect(page.getByRole('button', { name: 'Tag', exact: true })).toHaveCount(0)
  await tap(0); await tap(2)
  const refs = await page.locator('.grid .card[aria-checked="true"]').evaluateAll((l: any[]) => l.map(c => c.dataset.fk))
  expect(refs.length).toBe(2)
  const bar = page.locator('.selbar')
  expect((await bar.getByRole('button', { name: 'Tag', exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const barBox = await bar.boundingBox()
  expect(barBox!.height).toBeLessThan(info.project.name === 'phone' ? 200 : 140)
  await bar.getByRole('button', { name: 'Tag', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'Tag titles' })
  await expect(dlg.getByRole('heading', { name: 'Tag 2 titles' })).toBeVisible()
  await dlg.getByLabel('Add tags').fill(tag)
  await expect(dlg.getByText(/No profile or friend sees more|will see \d+ more|will no longer see/).first()).toBeVisible()
  await dlg.getByRole('button', { name: 'Apply' }).click()
  await expect(dlg).toHaveCount(0)
  for (const r of refs) expect(await labels(page, r)).toContain(tag)
  // the titles stay picked, and the focus is back on the button that opened it
  await expect(page.locator('.selnum')).toHaveText('2 selected')
  await expect(bar.getByRole('button', { name: 'Tag', exact: true })).toBeFocused()
  // a title that is picked again later is not tagged twice
  expect(new Set(await labels(page, refs[0])).size).toBe((await labels(page, refs[0])).length)
})

musicTest('Cancel closes the tag dialog and tags nothing', async ({ page }, info) => {
  await albums(page)
  await page.locator('.selbtn').click()
  await cards(page).nth(1).click({ force: true })
  const ref = await cards(page).nth(1).getAttribute('data-fk')
  const before = await labels(page, ref!)
  await page.getByRole('button', { name: 'Tag', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'Tag titles' })
  await dlg.getByLabel('Add tags').fill('Never' + info.project.name)
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(dlg).toHaveCount(0)
  expect(await labels(page, ref!)).toEqual(before)
})

test('a card is drawn again when its title or its watched state changes', async ({ page }) => {
  await owner(page); await page.goto(LIB)
  await expect(cards(page).first()).toBeVisible()
  const first = page.locator('.grid .card[data-fk="~fed:marigold"]')
  await expect(first).toBeVisible()
  const ref = (await first.getAttribute('data-fk'))!
  const id = ref.split(':')[1]
  const name = 'Renamed ' + id
  await expect(first.locator('.done')).toHaveCount(0)
  await page.locator('.selbtn').click()
  await first.click({ force: true })
  await expect(first).toBeChecked()
  // something else changes the data of the card while it is picked
  expect((await page.request.put('/api/admin/items/' + id, { headers: H, data: { title: name } })).ok()).toBeTruthy()
  await expect(first.locator('.cap b')).toHaveText(name)
  expect((await page.request.post('/api/watched', { headers: H, data: { refs: [ref], done: true } })).ok()).toBeTruthy()
  await expect(first.locator('.done')).toHaveCount(1)
  await expect(first).toBeChecked()
  await page.request.post('/api/watched', { headers: H, data: { refs: [ref], done: false } })
  await expect(first.locator('.done')).toHaveCount(0)
  await page.request.put('/api/admin/items/' + id, { headers: H, data: { title: null } })
})

musicTest('Apply pressed before the answer keeps its question until it is answered', async ({ page }, info) => {
  await albums(page)
  let release!: () => void
  const held = new Promise<void>(r => { release = r })
  await page.route('**/api/admin/would', async r => { await held; await r.fulfill({ json: { covers: 'all', profiles: {}, ships: {} } }) })
  await page.locator('.selbtn').click()
  await cards(page).nth(0).click({ force: true })
  const ref = (await cards(page).nth(0).getAttribute('data-fk'))!
  await page.getByRole('button', { name: 'Tag', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'Tag titles' })
  const tag = 'Early' + info.project.name
  await dlg.getByLabel('Add tags').fill(tag)
  await dlg.getByRole('button', { name: 'Apply' }).click()
  const ask = page.getByRole('alertdialog', { name: 'Cannot tell who this changes' })
  await expect(ask).toBeVisible()
  release()
  await expect(dlg.getByText('No profile or friend sees more')).toBeVisible()
  await expect(ask).toBeVisible()
  expect(await labels(page, ref)).not.toContain(tag)
  await ask.getByRole('button', { name: 'Save anyway' }).click()
  await expect(dlg).toHaveCount(0)
  expect(await labels(page, ref)).toContain(tag)
})
