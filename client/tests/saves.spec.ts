import { expect, owner, test } from './fixture'

const json = (r: any, body: unknown, status = 200) => r.fulfill({ status, json: body })
const LIB = (lid: string, name: string, kind = 'movie') => ({ lid, name, kind, paths: [] })

async function friend(page: any, libs: unknown[], save = true) {
  await owner(page)
  const ref = '~pel:reef'
  await page.route('**/api/admin/libraries', (r: any) => json(r, libs))
  await page.route('**/api/items/' + ref, async (r: any) => { const a = await r.fetch(); await json(r, { ...await a.json(), ...(save && { save }) }) })
  const sent: any[] = []
  await page.route('**/api/admin/saves', (r: any) => { sent.push(r.request().postDataJSON()); return json(r, { queued: 1, had: 0, library: 'Films' }) })
  await page.goto('/#/i/' + encodeURIComponent(ref))
  return { ref, sent }
}

test('the owner saves a friend\'s film, and chooses when there are more libraries', async ({ page, csp }) => {
  const one = await friend(page, [LIB('films', 'Films'), LIB('tv', 'Shows', 'show')])
  await page.getByRole('button', { name: 'Save to my library' }).click()
  await expect(page.getByText('Saving to Films.')).toBeVisible()
  expect(one.sent).toEqual([{ ref: one.ref }])
  await page.unrouteAll()
  const two = await friend(page, [LIB('films', 'Films'), LIB('kids', 'Kids films')])
  await page.reload()
  await page.getByRole('button', { name: 'Save to my library' }).click()
  await page.getByRole('menuitem', { name: 'Kids films' }).click()
  await expect.poll(() => two.sent).toEqual([{ ref: two.ref, lid: 'kids' }])
})

test('no button when the share does not allow it', async ({ page }) => {
  await friend(page, [LIB('films', 'Films')], false)
  await expect(page.getByRole('button', { name: /atchlist/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save to my library' })).toHaveCount(0)
})

test('Sharing shows how far each save is, and can stop it or try again', async ({ page, csp }) => {
  await owner(page)
  const row = (id: string, title: string, state: string, o = {}) => ({ id: id.repeat(16), ref: '~pel:aaaaaaaa', title, lid: 'films', state, part: 0, bytes: 0, ...o })
  let saves = [row('a', 'Harbor (2001)', 'active', { part: 0.42 }), row('b', 'Tide (1999)', 'waiting', { why: 'offline', part: 0.1 }), row('c', 'Reef (2010)', 'failed', { why: 'downloads' }), row('d', 'Dune Grass (2011)', 'done', { part: 1 })]
  const calls: string[] = []
  await page.route(/\/api\/admin\/saves/, (r: any) => {
    const m = r.request().method(), id = new URL(r.request().url()).pathname.split('/')[4]
    if (m !== 'GET') { calls.push(`${m} ${id?.[0]}`); if (m === 'DELETE') saves = id ? saves.filter(s => s.id !== id) : [] }
    return json(r, { folder: '/home/me/kinora/saved', saves })
  })
  await page.goto('/#/owner/sharing')
  const sec = page.getByRole('region', { name: 'Saved to your library' })
  await expect(sec.getByText(/Saving, 42%/)).toBeVisible()
  await expect(sec.getByText(/Paused at 10%. Their ship cannot be reached. It goes on by itself./)).toBeVisible()
  await expect(sec.getByText(/Not saved. The share no longer allows downloads./)).toBeVisible()
  if (process.env.SHOT) await page.screenshot({ path: `/tmp/kep/saves-${test.info().project.name}.png`, fullPage: true })
  saves = saves.map(s => (s.state === 'active' ? { ...s, part: 0.6 } : s))
  await expect(sec.getByText(/Saving, 60%/)).toBeVisible({ timeout: 8000 })
  await sec.getByRole('button', { name: 'Try again: Reef (2010)' }).click()
  await sec.getByRole('button', { name: 'Stop saving Harbor (2001)' }).click()
  await expect(sec.getByText('Harbor (2001)')).toHaveCount(0)
  await sec.getByRole('button', { name: 'Stop all' }).click()
  await expect(sec).toHaveCount(0)
  expect(calls).toEqual(['POST c', 'DELETE a', 'DELETE undefined'])
})
