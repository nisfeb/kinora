import { request as pw } from '@playwright/test'
import { test, expect, owner, tool } from './fixture'

const H = { 'X-Kinora': '1' }
const enc = encodeURIComponent

test('anybody but the owner can only report a wrong match, and the title stays', async ({ page }) => {
  await owner(page, 'guest')
  const posts: string[] = []
  page.on('request', r => { if (r.url().endsWith('/api/report') || r.url().includes('/match')) posts.push(r.method() + ' ' + new URL(r.url()).pathname) })
  await page.goto('/#/i/' + enc('~fed:marigold'))
  const title = await page.locator('.info h1').textContent()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Wrong film?' }).click()
  await expect(page.getByText('Thanks. The owner will look at it.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reported' })).toBeVisible()
  expect(posts).toEqual(['POST /api/report']) // no match panel, and nothing was asked of TMDB
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.info h1')).toHaveText(title!)
})

test('a report is for a title this profile may see, once, and only so many', async ({ page }) => {
  await owner(page, 'guest')
  const post = (ref: unknown) => page.request.post('/api/report', { headers: H, data: { ref } })
  expect((await post('~fed:marigold')).status()).toBe(200)
  expect((await post('~fed:marigold')).status()).toBe(200) // the same report, not a second one
  const none = await post('~fed:nosuchfilm')
  expect([none.status(), (await none.json()).error]).toEqual([404, 'missing'])
  for (const bad of ['~fed:harbors1e1', 7]) expect((await post(bad)).status(), String(bad)).toBe(404) // an episode, and not a string
  // a film that the guest may not see is the same answer as one that is not there
  await page.request.post('/api/profile', { headers: H, data: { id: 'kid', pin: '1234' } }) // Juniper is 8, and Night Ferry is rated R
  const hidden = await post('~fed:ferry')
  expect([hidden.status(), await hidden.json()]).toEqual([none.status(), await none.json()])
  await owner(page, 'owner')
  expect(await (await page.request.get('/api/admin/reports')).json()).toEqual({ count: 1 })
  await page.request.post('/api/profile', { headers: H, data: { id: 'guest' } })
  expect((await page.request.get('/api/admin/reports')).status()).toBe(403)
  expect((await page.request.get('/api/admin/health')).status()).toBe(403)
})

test('reports of one device are limited to a few a minute', async ({ page }) => {
  await owner(page, 'guest')
  const codes: number[] = []
  for (let i = 0; i < 8; i++) codes.push((await page.request.post('/api/report', { headers: H, data: { ref: '~pel:nothing' } })).status())
  expect(codes).toEqual([404, 404, 404, 404, 404, 404, 429, 429])
})

test('refs that are not ours or not a title are the same 404', async ({ page }) => {
  await owner(page, 'guest')
  for (const ref of ['~pel:marigold', null, '../x', '~fed:', '~fed:harbor/x']) {
    const r = await page.request.post('/api/report', { headers: H, data: { ref } })
    expect([r.status(), (await r.json()).error], String(ref)).toEqual([404, 'missing'])
  }
})

test('the owner gets the match panel with posters, results first, and the page shows the new title', async ({ page, csp }) => {
  await owner(page, 'owner')
  await page.goto('/#/i/' + enc('~fed:marigold'))
  await expect(page.locator('.info h1')).toHaveText('Marigold Road')
  await page.getByRole('button', { name: 'Wrong film?' }).click()
  const dlg = page.getByRole('dialog')
  const first = dlg.getByRole('button', { name: /Harbor Lights \(2001\)/ })
  await expect(first).toBeFocused()
  const img = first.locator('img')
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true)
  expect(await img.getAttribute('src')).toMatch(/^\/api\/admin\/items\/marigold\/match\/poster\?path=/) // through the gateway, never TMDB
  // results come before the search field
  const order = await dlg.locator('.picks, input').evaluateAll(es => es.map(e => e.tagName))
  expect(order).toEqual(['UL', 'INPUT'])
  await first.click()
  await expect(page.locator('.info h1')).toHaveText('Harbor Lights', { timeout: 10000 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(csp).toEqual([])
})

test('a poster that the results did not give is refused', async ({ page }) => {
  await owner(page, 'owner')
  await page.request.get('/api/admin/items/marigold/match')
  const get = (p: string) => page.request.get('/api/admin/items/marigold/match/poster?path=' + enc(p))
  expect((await get('/ppppppppp7.jpg')).status()).toBe(200)
  expect((await get('/zzzzzzzzzz1.jpg')).status()).toBe(400)
  expect((await get('//evil.example/x.jpg')).status()).toBe(400)
})

test('the health page lists what needs a look, and a report closes by "It is right"', async ({ page }) => {
  await owner(page, 'guest')
  await page.request.post('/api/report', { headers: H, data: { ref: '~fed:marigold' } })
  await owner(page, 'owner')
  await page.goto('/#/owner/libraries')
  await expect(page.getByRole('link', { name: /Library health/ })).toContainText('1')
  await page.getByRole('link', { name: /Library health/ }).click()
  await expect(page.getByRole('heading', { name: 'Library health' })).toBeVisible()
  await expect(page.getByText('Kinora never deletes or renames a media file').first()).toBeVisible()
  const rep = page.getByRole('region', { name: /Reported as wrong/ })
  await expect(rep).toContainText('Marigold Road')
  await expect(page.getByRole('region', { name: /Several copies/ })).toContainText('/media/films/Salt and Starlight (2022).mkv')
  await expect(page.getByRole('region', { name: /Several copies/ })).toContainText('more than 3 minutes')
  await expect(page.getByRole('region', { name: /Missing episodes/ })).toContainText('Season 1: 5, 7 to 10')
  await expect(page.getByRole('region', { name: /Damaged/ })).toContainText('moov atom not found')
  await rep.getByRole('button', { name: /It is right/ }).click()
  await expect(rep).toContainText('Nothing here.')
  await expect(page.getByRole('link', { name: /Library health/ })).not.toContainText('1')
  // a report opens the match panel, and a new match closes the report
  await owner(page, 'guest')
  await page.request.post('/api/report', { headers: H, data: { ref: '~fed:marigold' } })
  await owner(page, 'owner')
  await page.goto('/#/owner/health')
  await page.reload()
  await page.getByRole('button', { name: /Wrong match\?/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Lantern Street/ }).click()
  await expect(page.getByRole('region', { name: /Reported as wrong/ })).toContainText('Nothing here.')
})

test('the owner area in the header menu shows the number of reports', async ({ page }) => {
  await owner(page, 'guest')
  await page.request.post('/api/report', { headers: H, data: { ref: '~fed:marigold' } })
  await owner(page, 'owner')
  await page.goto('/')
  await page.getByRole('button', { name: 'Profile' }).click()
  await expect(page.getByRole('menuitem', { name: 'Owner area (1)' })).toBeVisible()
})

test('edit menu still has the manual match tool', async ({ page }) => {
  await owner(page, 'owner')
  await page.goto('/#/i/' + enc('~fed:marigold'))
  await tool(page, 'Fix TMDB match')
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('a paired device that is managed can report, and reads nothing of the owner', async ({ page, mock }) => {
  await owner(page, 'owner')
  const tv = await pw.newContext({ baseURL: mock.url })
  const { poll } = await (await tv.post('/api/pair', { headers: H, data: { name: 'tv' } })).json()
  expect((await page.request.post('/api/admin/pair', { headers: H, data: { code: 'K7Q2MX', name: 'Hall TV', profiles: ['guest'] } })).ok()).toBe(true)
  expect((await (await tv.get('/api/pair/' + poll)).json()).state).toBe('ok')
  expect((await tv.post('/api/profile', { headers: H, data: { id: 'owner' } })).ok()).toBe(false) // never an owner profile
  expect((await tv.post('/api/profile', { headers: H, data: { id: 'guest' } })).ok()).toBe(true)
  expect((await tv.post('/api/report', { headers: H, data: { ref: '~fed:marigold' } })).status()).toBe(200)
  for (const u of ['/api/admin/reports', '/api/admin/health', '/api/admin/items/marigold/match']) expect((await tv.get(u)).status(), u).toBe(403)
  expect((await page.request.get('/api/admin/reports')).ok()).toBe(true)
  expect(await (await page.request.get('/api/admin/reports')).json()).toEqual({ count: 1 })
  await tv.dispose()
})
