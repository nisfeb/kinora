import { test, expect, owner } from './fixture'

const H = { 'X-Kinora': '1' }
const items = (r: any) => r.items.map((i: any) => i.id).sort()

test('the mock folder filter shows a profile only what it may see', async ({ page }) => {
  await owner(page, 'owner')
  const get = async (u: string) => page.request.get(u)
  expect(items(await (await get('/api/items?folder=privatefolder')).json())).toEqual(['lantern'])
  expect(items(await (await get('/api/items?folder=cozyfolder001&deep=1')).json())).toEqual(['moons', 'salt'])
  expect((await (await get('/api/items?label=staff-pick&label=nope')).json()).total).toBe(0)
  await page.request.post('/api/profile', { headers: H, data: { id: 'guest' } })
  const hidden = await get('/api/items?folder=privatefolder'), unknown = await get('/api/items?folder=nosuchfolder0')
  expect([hidden.status(), await hidden.json()]).toEqual([unknown.status(), await unknown.json()])
  expect(hidden.status()).toBe(404)
})
