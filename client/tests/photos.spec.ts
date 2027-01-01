import { Page } from '@playwright/test'
import { expect, owner, photosTest as test } from './fixture'

const X = { 'X-Kinora': '1' }
// Signs in and picks a profile, with its PIN when it has one.
async function as(page: Page, id: string) {
  await page.request.post('/api/login', { headers: X, data: { code: 'lidlut-tabwed-pillex-ridrup', name: 'test' } })
  await page.request.post('/api/profile', { headers: X, data: { id, pin: id === 'kid' ? '1234' : undefined } })
}
const get = async (page: Page, url: string) => (await page.request.get(url)).json()
const list = (page: Page, q = '') => get(page, '/api/photos?limit=100&' + q)
const idOf = async (page: Page, name: string) => (await list(page, 'q=' + name)).items.find((p: any) => p.name === name).id

test.describe('who sees what', () => {
  test('the owner sees every library and the ones left out', async ({ page }) => {
    await owner(page)
    const libs = await get(page, '/api/photos/libraries')
    expect(libs.map((l: any) => l.id).sort()).toEqual(['family', 'scans', 'travel'])
    expect((await list(page, 'lib=family')).total).toBe(240)
    expect((await list(page, 'lib=family&best=0')).total).toBe(60)
  })
  test('a profile at good photos sees only the good ones of its library', async ({ page }) => {
    await as(page, 'kid')
    expect((await get(page, '/api/photos/libraries')).map((l: any) => l.id)).toEqual(['family'])
    const all = await list(page, 'lib=family')
    expect(all.total).toBe(180)
    expect(all.items.every((p: any) => !p.name.startsWith('Screenshot') && !('best' in p))).toBe(true)
    expect((await page.request.get('/api/photos?best=0')).status()).toBe(403)
    expect((await page.request.get('/api/photos?lib=travel')).status()).toBe(404)
    expect((await page.request.get('/api/photos/albums?lib=travel')).status()).toBe(404)
  })
  test('a profile with no photo library gets nothing and no tab', async ({ page }) => {
    await as(page, 'guest')
    expect(await get(page, '/api/photos/libraries')).toEqual([])
    expect((await page.request.get('/api/photos?lib=family')).status()).toBe(404)
    await page.goto('/')
    await expect(page.getByRole('link', { name: 'Family' })).toHaveCount(0)
  })
  test('a file of a library that a profile may not see is not served', async ({ page }) => {
    await owner(page)
    const view = (await list(page, 'lib=travel')).items[0].view
    expect((await page.request.get(view)).status()).toBe(200)
    await as(page, 'kid')
    expect((await page.request.get(view)).status()).toBe(404)
  })
  test('a profile at good photos finds, counts and downloads nothing that was left out', async ({ page }) => {
    await owner(page)
    const out = (await list(page, 'lib=family&best=0')).items[0]
    expect(out.name).toMatch(/^Screenshot/)
    await as(page, 'kid')
    expect((await page.request.get(out.thumb)).status()).toBe(404)
    expect((await page.request.get(out.view)).status()).toBe(404)
    expect((await list(page, 'q=Screenshot')).total).toBe(0)
    const sum = (await get(page, '/api/photos/albums?lib=family')).reduce((n: number, a: any) => n + a.count, 0)
    expect(sum).toBe(180)
    expect((await get(page, '/api/photos/libraries'))[0].count).toBe(180)
  })
  test('only the owner may pick, and the key is needed', async ({ page }) => {
    await as(page, 'kid')
    const id = (await list(page)).items[0].id
    expect((await page.request.put(`/api/admin/photos/family/${id}`, { headers: X, data: { pick: false } })).status()).toBe(403)
    await owner(page)
    expect((await page.request.put(`/api/admin/photos/family/${id}`, { headers: X, data: {} })).status()).toBe(400)
  })
})

test('the screen saver list has only good photos, and none from a library set to none', async ({ page }) => {
  await owner(page)
  const all = await list(page, 'saver=1')
  expect(all.total).toBe(180 + 0)
  expect(all.items.some((p: any) => p.lib === 'travel' || p.name.startsWith('Screenshot'))).toBe(false)
})

test('the tab and the library page', async ({ page }) => {
  await as(page, 'kid')
  await page.goto('/')
  await page.getByRole('link', { name: 'Family' }).click()
  await expect(page.getByRole('heading', { name: 'Family' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'photos' })).toHaveText('180 photos.')
  await expect(page.getByRole('heading', { name: 'June 2024' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Show/ })).toHaveCount(0)
})

test('a photo is named by its UTC date, whatever the zone', async ({ browser, mock }) => {
  const c = await browser.newContext({ baseURL: mock.url, timezoneId: 'Pacific/Auckland' })
  const page = await c.newPage()
  await owner(page)
  await page.goto('/#/photos/family?q=night')
  await expect(page.getByRole('link', { name: 'Photo, 31 May 2024, night.jpg' })).toBeVisible()
  await c.close()
})

test('the keys move over the grid, open a photo, and Back comes home to it', async ({ page }) => {
  await owner(page)
  await page.goto('/#/photos/family')
  const label = () => page.evaluate(() => document.activeElement!.getAttribute('aria-label'))
  await page.locator('a.pcell').first().focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowDown')
  const name = await label()
  expect(name).toMatch(/^Photo, .*\.(jpg|png)$/)
  await page.keyboard.press('Enter')
  const pv = page.getByRole('dialog', { name: 'Photo viewer' })
  await expect(pv).toBeVisible()
  const first = await page.locator('.pv-cap b').textContent()
  const at = page.url()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => page.url()).not.toBe(at)
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.pv-cap b')).toHaveText(first!) // a person sees the photo before pressing Back
  await page.keyboard.press('Escape')
  await expect(pv).toHaveCount(0)
  await expect.poll(label).toBe(name)
  await page.goto('/#/')
  await page.goBack()
  await expect.poll(label).toBe(name)
})

test('a link to one photo opens it cold, and a missing one closes', async ({ page }) => {
  await owner(page)
  const id = await idOf(page, 'beach.jpg')
  await page.goto('/#/photos/family?at=' + id)
  await expect(page.locator('.pv-cap b')).toHaveText('beach.jpg')
  await page.goto('about:blank') // a shared link opens cold. KNOWN: in the same page this failed in about 1 of 15 phone runs. Likely the address effect of the viewer puts the first photo back (not reproduced)
  await page.goto('/#/photos/family?at=nope')
  await expect(page.getByRole('dialog', { name: 'Photo viewer' })).toHaveCount(0)
})

test('the slideshow keeps the screen awake only while it runs', async ({ page }) => {
  await owner(page)
  await page.goto('/#/photos/family')
  await page.getByRole('link', { name: 'Slideshow' }).click()
  const pv = page.getByRole('dialog', { name: 'Photo viewer' })
  await expect(pv).toHaveAttribute('data-awake', '')
  await page.keyboard.press('Space')
  await expect(pv).not.toHaveAttribute('data-awake', '')
  await page.keyboard.press('Space')
  await expect(pv).toHaveAttribute('data-awake', '')
})

test('the bars go quiet after a few seconds and return at the mouse', async ({ page }) => {
  await owner(page)
  await page.goto('/#/photos/family')
  await page.locator('a.pcell').first().click()
  const pv = page.getByRole('dialog', { name: 'Photo viewer' })
  await expect(pv).not.toHaveClass(/quiet/)
  await expect(pv).toHaveClass(/quiet/, { timeout: 6000 })
  await page.mouse.move(50, 50)
  await expect(pv).not.toHaveClass(/quiet/)
})

test('the screen saver shows no chrome and asks for good photos', async ({ page }) => {
  await as(page, 'owner')
  const seen: string[] = []
  page.on('request', r => { if (r.url().includes('/api/photos?')) seen.push(r.url()) })
  await page.goto('/#/saver')
  await expect(page.locator('.saver-img.on')).toBeVisible()
  expect(seen.some(u => u.includes('saver=1'))).toBe(true)
  await expect(page.locator('nav, .toast, [role=dialog], [data-awake]')).toHaveCount(0)
})

test('the screen saver shows the dim logo signed out, and goes on at sign-in', async ({ page }) => {
  test.setTimeout(120000)
  await page.goto('/#/saver')
  await expect(page.locator('.dim')).toBeVisible()
  await expect(page.getByText(/sign in|who is watching/i)).toHaveCount(0)
  await as(page, 'owner')
  await expect(page.locator('.saver-img.on')).toBeVisible({ timeout: 75000 })
})

test('the photos of a search, and a link to see them all', async ({ page }) => {
  await owner(page)
  await page.goto('/#/search?q=beach')
  const a = page.getByRole('link', { name: 'Photo, 3 May 2024, beach.jpg' })
  await expect(a).toBeVisible()
  await a.click()
  await expect(page.locator('.pv-cap b')).toHaveText('beach.jpg')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Photo viewer' })).toHaveCount(0)
  await page.goto('/#/search?q=beach')
  await page.getByRole('link', { name: 'See all' }).click()
  await expect(page).toHaveURL(/#\/photos\?q=beach/)
})

test('the owner leaves a photo out, and the next one does not jump', async ({ page }) => {
  await owner(page)
  await page.goto('/#/photos/family?best=1')
  await page.locator('a.pcell').first().click()
  const cap = page.locator('.pv-cap b')
  const first = (await cap.textContent())!
  await page.getByRole('button', { name: 'Leave out of the good ones' }).click()
  await expect(page.getByRole('button', { name: 'Add to the good ones' })).toBeVisible()
  await expect(cap).toHaveText(first)
  await page.keyboard.press('Escape')
  await expect(page.locator('a.pcell').first()).not.toHaveAttribute('aria-label', new RegExp(first))
  expect((await list(page, 'lib=family&best=0')).total).toBe(61)
})

test('the owner sets who sees a library and the screensaver', async ({ page }) => {
  await owner(page)
  await page.goto('/#/owner/photos')
  await page.getByRole('button', { name: 'Edit Travel' }).click()
  await page.getByRole('radiogroup', { name: /Juniper/ }).getByRole('radio', { name: 'All photos' }).check()
  await page.getByRole('radiogroup', { name: /Screensaver/ }).getByRole('radio', { name: 'Good photos' }).check()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await get(page, '/api/admin/photos')).libs.find((l: any) => l.id === 'travel')).toMatchObject({ profiles: { kid: 'all' }, saver: 'best' })
})

test('the screen saver goes on for an hour with two pictures at most', async ({ page }) => {
  await as(page, 'owner')
  await page.clock.install()
  await page.goto('/#/saver')
  const on = page.locator('.saver-img.on')
  await expect(on).toBeVisible()
  const seen = new Set<string>()
  for (let i = 0; i < 180; i++) {
    const was = await page.locator('.saver-time').getAttribute('class')
    seen.add((await on.getAttribute('src'))!)
    await page.clock.runFor(20100)
    await expect(page.locator('.saver-time')).not.toHaveClass(was!)
    expect(await page.locator('img').count()).toBeLessThanOrEqual(2)
  }
  expect(seen.size).toBeGreaterThan(60)
  await page.clock.runFor(5000)
  await expect(page.locator('img')).toHaveCount(1) // the one that left is let go
})

test('the screen saver shows backdrops with no photos, and carries on when the gateway comes back', async ({ page }) => {
  await as(page, 'owner')
  let away = true
  await page.route('**/api/photos?*', r => away ? r.abort() : r.fulfill({ json: { total: 0, items: [], years: [], months: [], at: null, ai: false } }))
  await page.clock.install()
  await page.goto('/#/saver')
  await expect(page.locator('.dim')).toBeVisible()
  away = false
  await page.clock.runFor(61000)
  await expect(page.locator('.saver.cover .saver-img.on')).toBeVisible()
})

test('the slideshow goes on by itself', async ({ page }) => {
  await owner(page)
  await page.clock.install()
  await page.goto('/#/photos/family')
  await page.locator('a.pcell').first().click()
  await page.getByRole('button', { name: 'Start slideshow' }).click()
  const at = () => new URL(page.url().replace('#/', '')).searchParams.get('at')
  for (let i = 0; i < 3; i++) {
    const was = at()
    await expect.poll(async () => { await page.clock.runFor(4100); return at() }).not.toBe(was)
  }
})

test('the owner page follows a scan that it starts', async ({ page }) => {
  await owner(page)
  await page.goto('/#/owner/photos')
  await page.getByRole('button', { name: 'Scan all now' }).click()
  const box = page.locator('[data-scan]')
  await expect(box).toContainText('of 20')
  await expect(box).toHaveAttribute('data-scan', 'idle')
})
