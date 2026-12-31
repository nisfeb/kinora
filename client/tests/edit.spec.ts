import { expect, owner, test } from './fixture'

const H = { 'X-Kinora': '1' }
const open = async (page: any, id = 'marigold') => {
  await page.goto('/#/i/' + encodeURIComponent('~fed:' + id))
  await page.getByRole('button', { name: 'Edit details' }).click()
  const dlg = page.getByRole('dialog', { name: /^Edit / })
  await expect(dlg.getByLabel('Title', { exact: true })).toBeVisible()
  return dlg
}
const spy = (page: any) => {
  const sent: any[] = []
  page.on('request', (r: any) => { if (r.method() !== 'GET' && r.url().includes('/api/admin/')) sent.push([r.method(), new URL(r.url()).pathname.replace('/api/admin', ''), r.postDataJSON()]) })
  return sent
}

test.beforeEach(async ({ page }) => { await owner(page) })

test.describe('editing that sticks', () => {
  test('a field is marked yours or found, and one field goes back to the found value', async ({ page }) => {
    const sent = spy(page)
    let dlg = await open(page)
    const found = await dlg.getByLabel('Title', { exact: true }).inputValue()
    await expect(dlg.getByRole('button', { name: /Use the found/ })).toHaveCount(0)
    await dlg.getByLabel('Title', { exact: true }).fill('Marigold Lane')
    await dlg.getByLabel('Studio', { exact: true }).fill('My Studio')
    await dlg.getByRole('button', { name: 'Save' }).click()
    await expect(dlg).toHaveCount(0)
    dlg = await open(page)
    await expect(dlg.getByLabel('Title', { exact: true })).toHaveValue('Marigold Lane')
    await expect(dlg.getByRole('button', { name: /Use the found/ })).toHaveCount(2)
    await dlg.getByRole('button', { name: 'Use the found title' }).click()
    await expect(dlg.getByLabel('Title', { exact: true })).toHaveValue(found)
    await dlg.getByRole('button', { name: 'Save' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent.map(x => x[2])).toEqual([{ title: 'Marigold Lane', studio: 'My Studio' }, { title: null }])
    dlg = await open(page)
    await expect(dlg.getByLabel('Title', { exact: true })).toHaveValue(found)
    await expect(dlg.getByLabel('Studio', { exact: true })).toHaveValue('My Studio')
  })

  test('a rating is cleared only after a warning, and cancelling sends nothing', async ({ page }) => {
    const sent = spy(page)
    const dlg = await open(page)
    await dlg.getByLabel('Age rating', { exact: true }).fill('')
    await expect(dlg.getByText('A profile that allows unrated titles may then see this title')).toBeVisible()
    await dlg.getByRole('button', { name: 'Save' }).click()
    const ask = page.getByRole('alertdialog')
    await expect(ask).toContainText('may become visible to a profile that allows unrated titles')
    await ask.getByRole('button', { name: 'Cancel' }).click()
    expect(sent).toEqual([])
    await dlg.getByRole('button', { name: 'Save' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Clear the rating' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent).toEqual([['PUT', expect.stringContaining('/items/'), { clear: ['rating'] }]])
    // going back to the found rating is not a clearing
    const d2 = await open(page)
    await expect(d2.getByLabel('Age rating', { exact: true })).toHaveValue('')
    await d2.getByRole('button', { name: 'Use the found age rating' }).click()
    await expect(d2.getByLabel('Age rating', { exact: true })).not.toHaveValue('')
    await d2.getByRole('button', { name: 'Save' }).click()
    await expect(d2).toHaveCount(0)
    expect(sent.at(-1)![2]).toEqual({ rating: null, clear: [] })
  })

  test('tags are added and removed apart from the other fields, and the form says who stops seeing the title', async ({ page }) => {
    const r = await page.request.post('/api/admin/profiles', { headers: H, data: { name: 'Zed', limits: { block: ['Heist'] } } })
    expect(r.ok()).toBeTruthy()
    const sent = spy(page)
    let dlg = await open(page)
    await dlg.getByLabel('Add a tag', { exact: true }).fill('Heist, Cozy')
    await dlg.getByRole('button', { name: 'Add tag' }).click()
    await expect(dlg.getByText('hides the title from Zed')).toBeVisible()
    await dlg.getByRole('button', { name: 'Save' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent).toEqual([['POST', '/tags', { refs: ['~fed:marigold'], add: ['Heist', 'Cozy'], del: [] }]])
    dlg = await open(page)
    await expect(dlg.getByRole('list', { name: 'Tags of this title' })).toContainText('Heist')
    await expect(dlg.getByText('hides the title from Zed')).toHaveCount(0)
    await dlg.getByRole('button', { name: 'Remove tag Heist' }).click()
    await expect(dlg.getByText('lets Zed see the title')).toBeVisible()
    await dlg.getByRole('button', { name: 'Save' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent.at(-1)).toEqual(['POST', '/tags', { refs: ['~fed:marigold'], add: [], del: ['Heist'] }])
    // the labels of the title are its tags and the labels of its files together
    const c = await (await page.request.get('/api/items/~fed:marigold')).json()
    expect(c.labels).toContain('Cozy')
    expect(c.labels).not.toContain('Heist')
  })

  test('tags of many titles are added to what they have, and a failure says what was not changed', async ({ page }) => {
    const post = (data: unknown) => page.request.post('/api/admin/tags', { headers: H, data })
    const refs = ['~fed:lantern', '~fed:harbor']
    expect((await (await post({ refs, add: ['Heist'] })).json()).changed).toEqual(refs)
    expect((await (await page.request.get('/api/items/~fed:lantern')).json()).labels).toEqual(expect.arrayContaining(['staff-pick', 'Heist']))
    const bad = await post({ refs: [...refs, '~pel:reef'], add: ['x'] })
    expect(bad.status()).toBe(404)
    const jam = await (await post({ refs, add: ['Jammed'] })).json()
    expect(jam).toMatchObject({ changed: [], unchanged: refs, error: expect.stringContaining('did not accept') })
  })
})
