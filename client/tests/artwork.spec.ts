import { expect, owner, test, tvMode } from './fixture'

// a 4x6 PNG, and text that is no picture
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAIAAABrW6giAAAAEElEQVR4nGM4EcAARwyUcgATChpBPHqqaQAAAABJRU5ErkJggg==', 'base64')
const ref = '~fed:lantern'
const poster = (page: any) => page.locator('.hero img, .poster img, img[src*="/poster/"]').first()
const src = async (page: any) => (await poster(page).getAttribute('src'))!.split('?')[0]

test.beforeEach(async ({ page }) => { await owner(page); await page.goto('/#/i/' + encodeURIComponent(ref)); await expect(page.locator('.info h1')).toBeVisible() })

test('the owner uploads a poster, sees it first, and goes back to the found one', async ({ page, csp }) => {
  const found = await src(page)
  await page.getByRole('button', { name: 'Pictures' }).click()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByRole('button', { name: 'Use this picture' })).toBeDisabled()
  await dlg.locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: PNG })
  await expect(dlg.getByAltText('Preview of the new picture')).toBeVisible()
  expect(await src(page)).toBe(found) // not saved yet
  await dlg.getByRole('button', { name: 'Use this picture' }).click()
  await expect(dlg).toHaveCount(0)
  await expect.poll(() => src(page)).not.toBe(found)
  const now = await src(page)
  expect((await page.request.get(now)).headers()['content-type']).toBe('image/png')
  await page.getByRole('button', { name: 'Pictures' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Go back to the found picture' }).click()
  await expect.poll(() => src(page)).toBe(found)
})

test('a file that is no picture is refused and the poster stays', async ({ page, csp }) => {
  const found = await src(page)
  await page.getByRole('button', { name: 'Pictures' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') })
  await dlg.getByRole('button', { name: 'Use this picture' }).click()
  await expect(dlg.getByRole('alert').last()).toContainText('not a JPEG, PNG or WebP')
  expect(await src(page)).toBe(found)
})

test('only the owner may upload', async ({ page, request }) => {
  const r = await page.request.put('/api/admin/items/lantern/art/poster', { headers: { 'X-Kinora': '1' }, data: PNG })
  expect(r.status()).toBe(200)
  await page.request.post('/api/profile', { headers: { 'X-Kinora': '1' }, data: { id: 'kid', pin: '1234' } })
  expect((await page.request.put('/api/admin/items/lantern/art/poster', { headers: { 'X-Kinora': '1' }, data: PNG })).status()).toBe(403)
})

test('without a TMDB key only the upload is offered, and with one the choices show', async ({ page }) => {
  await page.getByRole('button', { name: 'Pictures' }).click()
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByText('Pictures from TMDB are offered when a TMDB key is set')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.request.post('/mock/config', { data: { tmdbKey: true } })
  const found = await src(page)
  await page.getByRole('button', { name: 'Pictures' }).click()
  const pick = page.getByRole('dialog').getByRole('button', { name: /Use TMDB poster/ }).first()
  await expect(pick).toBeVisible()
  await pick.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => src(page)).not.toBe(found)
})

test('the kind tabs are radios without aria-pressed, and a late answer for the other kind is not shown', async ({ page }) => {
  await page.request.post('/mock/config', { data: { tmdbKey: true } })
  const json = (choices: any[]) => ({ contentType: 'application/json', body: JSON.stringify({ on: true, choices }) })
  // the poster list is slow and has a picture of its own, the backdrop list is quick and empty
  await page.route('**/art/poster/choices', async r => { await new Promise(f => setTimeout(f, 1500)); await r.fulfill(json([{ path: '/stale.jpg', w: 1, h: 2, lang: null }])) })
  await page.route('**/art/backdrop/choices', r => r.fulfill(json([])))
  await page.getByRole('button', { name: 'Pictures' }).click()
  const dlg = page.getByRole('dialog')
  const tabs = dlg.getByRole('radio')
  await expect(tabs).toHaveCount(2)
  for (const t of await tabs.all()) { await expect(t).toHaveAttribute('aria-checked', /true|false/); await expect(t).not.toHaveAttribute('aria-pressed', /.*/) }
  await dlg.getByRole('radio', { name: 'Backdrop' }).click()
  await expect(dlg.getByText('TMDB has no other pictures for this title.')).toBeVisible()
  await page.waitForTimeout(2000) // the poster answer has come by now
  await expect(dlg.getByText('TMDB has no other pictures for this title.')).toBeVisible()
  await expect(dlg.getByRole('button', { name: /Use TMDB/ })).toHaveCount(0)
})

test('the kind tabs have one tab stop and move with the left and right arrows', async ({ page }) => {
  await page.getByRole('button', { name: 'Pictures' }).click()
  const dlg = page.getByRole('dialog')
  const [poster, backdrop] = [dlg.getByRole('radio', { name: 'Poster' }), dlg.getByRole('radio', { name: 'Backdrop' })]
  await expect(poster).toHaveAttribute('tabindex', '0')
  await expect(backdrop).toHaveAttribute('tabindex', '-1')
  await poster.focus()
  await page.keyboard.press('ArrowRight')
  await expect(backdrop).toHaveAttribute('aria-checked', 'true')
  await expect(backdrop).toBeFocused()
  await expect(backdrop).toHaveAttribute('tabindex', '0')
  await expect(poster).toHaveAttribute('tabindex', '-1')
  await page.keyboard.press('ArrowLeft')
  await expect(poster).toHaveAttribute('aria-checked', 'true')
  await expect(poster).toBeFocused()
})

for (const [w, h] of [[390, 844], [1366, 650], [1920, 1080]]) {
  test(`the panel at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    await page.request.post('/mock/config', { data: { tmdbKey: true } })
    await page.getByRole('button', { name: 'Pictures' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: PNG })
    await expect(dlg.getByAltText('Preview of the new picture')).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: `shots/artwork-${w}x${h}.png` })
    const box = await dlg.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(w + 1)
  })
}

test('an episode has one picture of its own, and the new one shows at once', async ({ page }) => {
  // the picture of an episode shows in the list of episodes of its show
  const thumb = async () => {
    await page.goto('/#/i/' + encodeURIComponent('~fed:harbors1'))
    const t = page.locator('img[src*="harbors1e1/thumb/"]').first()
    await expect(t).toBeVisible()
    return (await t.getAttribute('src'))!.split('?')[0]
  }
  const open = async () => {
    await page.goto('/#/i/' + encodeURIComponent('~fed:harbors1e1'))
    await expect(page.locator('.info h1')).toBeVisible()
    await page.getByRole('button', { name: 'Pictures' }).click()
    return page.getByRole('dialog')
  }
  const found = await thumb()
  const dlg = await open()
  // no poster or backdrop tabs, and no TMDB chooser
  await expect(dlg.getByRole('button', { name: 'Poster' })).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: 'Backdrop' })).toHaveCount(0)
  await expect(dlg.getByText('Or choose one from TMDB')).toHaveCount(0)
  await dlg.locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: PNG })
  await expect(dlg.getByAltText('Preview of the new picture')).toBeVisible()
  await dlg.getByRole('button', { name: 'Use this picture' }).click()
  await expect(dlg).toHaveCount(0)
  await expect.poll(thumb).not.toBe(found)
  const mine = await thumb()
  expect((await page.request.get(mine)).headers()['content-type']).toBe('image/png')
  await (await open()).getByRole('button', { name: 'Go back to the found picture' }).click()
  await expect.poll(thumb).toBe(found)
})

test('the Libraries page lists a picture that TMDB ended and one whose file is gone', async ({ page }) => {
  await page.request.post('/mock/config', { data: { artProblems: { ended: [{ iid: 'lantern', kind: 'poster', title: 'Lantern', at: 1 }], missing: [{ iid: 'harbor', kind: 'backdrop', tag: 'aaaaaaaaaaaa', title: 'Harbor Lights' }] } } })
  await page.goto('/#/owner/libraries')
  const box = page.getByRole('group', { name: 'Picture problems' })
  await expect(box).toContainText('Lantern (poster): the picture you chose from TMDB is gone')
  await expect(box).toContainText('Harbor Lights (backdrop): the file of the picture you uploaded is missing')
})
