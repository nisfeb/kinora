import { expect, owner, test } from './fixture'

const H = { 'X-Kinora': '1' }
const unnamed = (page: any) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main button, main a, main input, [role=dialog] button, [role=dialog] input, [role=dialog] [role=switch], [role=alertdialog] button')].filter(e => {
  const l = (e as HTMLInputElement).labels?.[0]?.textContent
  return !(e.getAttribute('aria-label') || l || e.textContent?.trim() || e.getAttribute('placeholder'))
}).map(e => e.outerHTML.slice(0, 80)))
const folders = async (page: any) => (await page.request.get('/api/folders')).json()
const named = async (page: any, name: string) => (await folders(page)).find((f: any) => f.name === name)
const as = (page: any, id: string) => page.request.post('/api/profile', { headers: H, data: { id } })
const toast = (page: any, t: string | RegExp) => expect(page.getByRole('status').filter({ hasText: t }).first()).toBeVisible()

test.beforeEach(async ({ page }) => { await owner(page) })

// Nobody seeded lacks the Movies library, so the one who gains titles by a folder is made here. She has Cozy.
const nora = (page: any, folders = ['cozyfolder01']) => page.request.post('/api/admin/profiles', { headers: H, data: { name: 'Nora', limits: { libs: [], folders } } })

test('the owner makes, fills, renames, moves and deletes a folder', async ({ page, csp }) => {
  await page.goto('/#/folders')
  await expect(page.getByRole('heading', { name: 'Folders', level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Cozy\b/ }).first()).toBeVisible()
  await page.getByRole('button', { name: 'New folder' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Name').fill('Weekend')
  await dlg.getByRole('button', { name: 'Make folder' }).click()
  await expect(page.getByRole('heading', { name: 'Weekend', level: 1 })).toBeVisible()
  await expect(page.getByText('This folder is empty.')).toBeVisible()
  // two titles at once, by search
  await page.getByRole('button', { name: 'Add titles' }).first().click()
  await page.getByRole('searchbox', { name: 'Find titles to add' }).fill('vesper')
  await page.getByRole('button', { name: /^Vesper/ }).click()
  await page.getByRole('searchbox', { name: 'Find titles to add' }).fill('copper')
  await page.getByRole('button', { name: /^Copper Sky/ }).click()
  await page.getByRole('button', { name: 'Add 2 titles' }).click()
  await toast(page, 'Added 2 titles to Weekend.')
  await expect(page.locator('.grid .card')).toHaveCount(2)
  expect((await named(page, 'Weekend')).count).toBe(2)
  // one title out
  await page.getByRole('button', { name: 'Take titles out' }).click()
  await page.getByRole('button', { name: 'Take Vesper out of Weekend' }).click()
  await expect(page.getByRole('button', { name: 'Take Vesper out of Weekend' })).toHaveCount(0)
  expect((await named(page, 'Weekend')).count).toBe(1)
  await page.getByRole('button', { name: 'Take titles out' }).click()
  // rename and move inside another folder
  await page.getByRole('button', { name: 'Rename or move' }).click()
  await dlg.getByLabel('Name').fill('Saturday')
  await page.getByRole('button', { name: 'Inside', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Private' }).click()
  await dlg.getByRole('button', { name: 'Save' }).click()
  await toast(page, 'Folder saved')
  const f = await named(page, 'Saturday')
  expect(f.parent).toBe('privatefold1')
  await expect(page.locator('.crumbs')).toContainText('Private')
  expect(await unnamed(page)).toEqual([])
  // delete says what stays, what moves and who loses what
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('The 1 title in it stay in their libraries')
  await expect(ask).toContainText('It has no folders inside.')
  await expect(ask).toContainText('Nobody gains access to anything.')
  await ask.getByRole('button', { name: 'Delete folder' }).click()
  await expect(page).toHaveURL(/#\/folders\/privatefold1$/)
  expect(await named(page, 'Saturday')).toBeUndefined()
})

test('a folder with folders inside says that they move up', async ({ page }) => {
  await page.goto('/#/folders/cozyfolder01')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Its 1 folder moves up to the top level.')
  await expect(ask).toContainText('Juniper and Guest are given this folder and lose that grant.')
  await ask.getByRole('button', { name: 'Delete folder' }).click()
  await expect(page).toHaveURL(/#\/folders$/)
  expect((await named(page, 'Cozy'))).toBeUndefined()
  expect((await named(page, 'Cozy Sub')).parent).toBeNull()
})

test('a profile sees only the folders it is given, and nothing of the others', async ({ page }) => {
  await as(page, 'guest')
  const list = await folders(page)
  expect(list.map((f: any) => f.name)).toEqual(['Cozy', 'Cozy Sub'])
  expect(JSON.stringify(list)).not.toMatch(/Private|lantern|privatefold1/i)
  await page.goto('/#/folders')
  await expect(page.getByRole('link', { name: /^Cozy\b/ })).toBeVisible()
  await expect(page.getByText('Private')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'New folder' })).toHaveCount(0)
  // a direct link to a folder it may not see is the same as one that is not there
  await page.goto('/#/folders/privatefold1')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Not available' })).toBeVisible()
  await page.goto('/#/folders/nosuchfolder0')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Not available' })).toBeVisible()
  const a = await page.request.get('/api/items?folder=privatefold1'), b = await page.request.get('/api/items?folder=nosuchfolder0')
  expect([a.status(), await a.json()]).toEqual([b.status(), await b.json()])
  // it may not change anything
  for (const [m, u, d] of [['post', '/api/folders', { name: 'x' }], ['put', '/api/folders/cozyfolder01', { name: 'x' }], ['delete', '/api/folders/cozyfolder01'], ['post', '/api/folders/cozyfolder01/items', { add: ['~fed:lantern'] }], ['get', '/api/admin/groups'], ['post', '/api/admin/would', { actions: [{ unshare: { ship: '~pel' } }] }]] as const) {
    const r = await (page.request as any)[m](u, { headers: H, data: d })
    expect(r.status(), m + ' ' + u).toBe(403)
  }
  expect((await folders(page)).length).toBe(2)
})

test('the mock refuses what the gateway refuses', async ({ page }) => {
  const send = async (m: 'post' | 'put' | 'delete', u: string, data?: unknown) => { const r = await (page.request as any)[m](u, { headers: H, data }); return r.status() }
  expect(await send('post', '/api/folders', { name: '' })).toBe(400)
  expect(await send('post', '/api/folders', { name: 'x', parent: 'nosuchfolder0' })).toBe(400)
  expect(await send('put', '/api/folders/cozyfolder01', { parent: 'cozysub00001' })).toBe(400) // inside itself
  expect(await send('put', '/api/folders/nosuchfolder0', { name: 'x' })).toBe(404)
  expect(await send('post', '/api/folders/cozyfolder01/items', { add: ['~fed:nothing00'] })).toBe(404)
  expect(await send('post', '/api/folders/cozyfolder01/items', { add: ['nonsense'] })).toBe(400)
  expect(await send('post', '/api/admin/groups', { name: 'g', pids: ['owner'] })).toBe(400) // an owner is in no group
  expect(await send('post', '/api/admin/groups', { name: 'g', pids: ['nobody'] })).toBe(400)
  expect(await send('post', '/api/admin/groups', { name: 'g', ships: ['~nec'] })).toBe(400) // no share
  expect(await send('post', '/api/admin/groups', { name: 'g', folders: ['nosuchfolder0'] })).toBe(400)
})

test('a move that opens a folder says to whom and what, and nothing moves until the owner agrees', async ({ page }) => {
  await nora(page)
  await page.goto('/#/folders/privatefold1')
  await page.getByRole('button', { name: 'Rename or move' }).click()
  const dlg = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Inside', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Cozy', exact: true }).click()
  await dlg.getByRole('button', { name: 'Save' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Nora will see 1 more title: The Lantern Keepers.')
  await expect(ask).not.toContainText('Guest') // Guest has the library already
  expect((await named(page, 'Private')).parent).toBeNull()
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect((await named(page, 'Private')).parent).toBeNull()
  await dlg.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Move it anyway' }).click()
  await toast(page, 'Folder saved')
  expect((await named(page, 'Private')).parent).toBe('cozyfolder01')
  await as(page, 'nora')
  expect((await folders(page)).map((f: any) => f.name).sort()).toEqual(['Cozy', 'Cozy Sub', 'Private'])
})

test('a move that opens nothing asks nothing', async ({ page }) => {
  await nora(page)
  await page.goto('/#/folders/cozysub00001')
  await page.getByRole('button', { name: 'Rename or move' }).click()
  await page.getByRole('button', { name: 'Inside', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Top level' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await toast(page, 'Folder saved')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})

test('a title goes into a folder from its own page, and a warning names who sees it', async ({ page, csp }) => {
  await nora(page)
  await page.goto('/#/i/~fed:vesper')
  await page.getByRole('button', { name: 'Add to folder' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('switch', { name: 'Private' }).click() // granted to nobody, so nothing to say
  await toast(page, 'Added to Private.')
  await expect(dlg.getByRole('switch', { name: 'Private' })).toHaveAttribute('aria-checked', 'true')
  await dlg.getByRole('switch', { name: /^Cozy$/ }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Nora will see 1 more title: Vesper.')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(dlg.getByRole('switch', { name: /^Cozy$/ })).toHaveAttribute('aria-checked', 'false')
  expect(await unnamed(page)).toEqual([])
  // and out again
  await dlg.getByRole('switch', { name: 'Private' }).click()
  await toast(page, 'Taken out of Private.')
  const vis = (await (await page.request.get('/api/folders?ref=~fed:vesper')).json()).filter((f: any) => f.has)
  expect(vis).toEqual([])
})

test('when the ship cannot say who a grant reaches, the owner is told so and nothing is saved until they confirm', async ({ page }) => {
  await nora(page)
  for (const how of ['abort', 'refused'] as const) {
    await page.route('**/api/admin/would', r => (how === 'abort' ? r.abort() : r.fulfill({ status: 409, json: { error: 'refused', message: 'The ship would not accept that change.' } })))
    await page.goto('/#/owner/profiles')
    await page.getByRole('button', { name: 'Edit Nora' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('switch', { name: 'Private' }).click()
    await dlg.getByRole('button', { name: 'Save' }).click()
    const ask = page.getByRole('alertdialog', { name: 'Cannot tell who this changes' })
    await expect(ask).toBeVisible()
    await expect(ask).not.toContainText('nothing changes')
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await dlg.getByRole('button', { name: 'Cancel' }).click()
    const grants = async () => (await (await page.request.get('/api/admin/profiles')).json()).find((p: any) => p.id === 'nora').limits.folders
    expect(await grants()).not.toContain('privatefold1')
    await page.unroute('**/api/admin/would')
  }
  await page.goto('/#/owner/profiles')
  await page.getByRole('button', { name: 'Edit Nora' }).click()
  await page.route('**/api/admin/would', r => r.abort())
  await page.getByRole('dialog').getByRole('switch', { name: 'Private' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await page.getByRole('alertdialog', { name: 'Cannot tell who this changes' }).getByRole('button', { name: 'Save anyway' }).click()
  await toast(page, 'Profile saved')
})

test('a title that nobody gains is not warned about', async ({ page }) => {
  await nora(page)
  await page.goto('/#/i/~fed:salt') // Nora has Cozy, which holds Cozy Sub
  await page.getByRole('button', { name: 'Add to folder' }).click()
  await page.getByRole('dialog').getByRole('switch', { name: /^Cozy Sub$/ }).click()
  await toast(page, 'Added to Cozy Sub.')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})

test('a grant on a profile warns, and a refusal keeps the old grant', async ({ page }) => {
  await nora(page)
  await page.goto('/#/owner/profiles')
  await page.getByRole('button', { name: 'Edit Nora' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('switch', { name: 'Private' }).click()
  await dlg.getByRole('button', { name: 'Save' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Nora will see 1 more title: The Lantern Keepers.')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  const guest = async () => (await (await page.request.get('/api/admin/profiles')).json()).find((p: any) => p.id === 'nora').limits.folders
  expect(await guest()).not.toContain('privatefold1')
  await dlg.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Save anyway' }).click()
  await toast(page, 'Profile saved')
  expect(await guest()).toContain('privatefold1')
  await as(page, 'nora')
  expect((await folders(page)).map((f: any) => f.name)).toContain('Private')
})

test('a group opens folders and limits for its members, and leaving it takes them away', async ({ page, csp }) => {
  await nora(page, [])
  await page.goto('/#/owner/groups')
  await expect(page.getByText('No groups.')).toBeVisible()
  await page.getByRole('button', { name: 'Add a group' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Name').fill('Teens')
  await dlg.getByRole('switch', { name: 'Nora' }).click()
  await dlg.getByRole('switch', { name: 'Private' }).click()
  await dlg.getByRole('switch', { name: 'Limit by age rating' }).click()
  await dlg.getByLabel('Highest age that may be shown').fill('13') // The Lantern Keepers is PG-13
  await dlg.getByRole('button', { name: 'Save group' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Nora will see 1 more title: The Lantern Keepers.')
  expect(await (await page.request.get('/api/admin/groups')).json()).toEqual([])
  await ask.getByRole('button', { name: 'Save the group' }).click()
  await toast(page, 'Group saved')
  const g = (await (await page.request.get('/api/admin/groups')).json())[0]
  expect(g).toMatchObject({ name: 'Teens', pids: ['nora'], folders: ['privatefold1'], age: 13 })
  await expect(page.getByText('1 person · folders Private · age 13 and under')).toBeVisible()
  // the profile list says which group a person is in
  await page.goto('/#/owner/profiles')
  await expect(page.getByText('In the group Teens. Teens sets the age limit 13.')).toBeVisible()
  await as(page, 'nora')
  expect((await folders(page)).map((f: any) => f.name)).toContain('Private')
  await owner(page)
  // taking the folder from the group takes it from the member
  await page.goto('/#/owner/groups')
  await page.getByRole('button', { name: 'Delete Teens' }).click()
  const del = page.getByRole('alertdialog')
  await expect(del).toContainText('Its 1 member stays, with their own limits.')
  await expect(del).toContainText('What the group opened closes for them')
  await expect(del).toContainText('Its age limit and blocked labels end for them as well')
  await del.getByRole('button', { name: 'Delete group' }).click()
  await toast(page, 'Group deleted')
  await as(page, 'nora')
  expect((await folders(page)).map((f: any) => f.name)).not.toContain('Private')
  expect(await unnamed(page)).toEqual([])
})

test('a share is warned about the same way, and a ship in a group needs its share', async ({ page }) => {
  await page.request.put('/api/admin/shares/~dun', { headers: H, data: { limits: { libs: [], items: [], folders: ['cozyfolder01'] }, comet: false } })
  await page.goto('/#/owner/sharing')
  await page.getByRole('button', { name: 'Edit share with ~dun' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('switch', { name: 'Private' }).click()
  await dlg.getByRole('button', { name: 'Save share' }).click()
  await expect(page.getByRole('alertdialog')).toContainText('The friend ~dun will see 1 more title: The Lantern Keepers.')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Save anyway' }).click()
  await toast(page, 'Share saved')
  const share = (await (await page.request.get('/api/admin/shares')).json()).find((s: any) => s.ship === '~dun')
  expect(share.limits.folders.sort()).toEqual(['cozyfolder01', 'privatefold1'])
})

// Pip sees every film, so only a limit of a group stands between Pip and The Lantern Keepers (PG-13).
const pip = (page: any, limits: any = {}) => page.request.post('/api/admin/profiles', { headers: H, data: { name: 'Pip', limits: { libs: ['~fed:movies'], folders: [], ...limits } } })
const group = async (page: any, body: any) => (await (await page.request.post('/api/admin/groups', { headers: H, data: { name: 'Little', pids: [], ships: [], libs: [], folders: [], age: null, unrated: false, block: [], ...body } })).json())
const groups = async (page: any) => (await page.request.get('/api/admin/groups')).json()

test('adding a member to a group that opens a folder warns, and a refusal changes nothing', async ({ page }) => {
  await nora(page, [])
  await group(page, { folders: ['privatefold1'] })
  await page.goto('/#/owner/groups')
  await page.getByRole('button', { name: 'Edit Little' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('switch', { name: 'Nora' }).click()
  await dlg.getByRole('button', { name: 'Save group' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Nora will see 1 more title: The Lantern Keepers.')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect((await groups(page))[0].pids).toEqual([])
  await dlg.getByRole('button', { name: 'Save group' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Save the group' }).click()
  await toast(page, 'Group saved')
  expect((await groups(page))[0].pids).toEqual(['nora'])
})

test('taking a member out of a group ends its limits, and the warning says so', async ({ page }) => {
  await pip(page)
  await group(page, { pids: ['pip'], age: 8, block: ['scary'] })
  await as(page, 'pip')
  expect((await page.request.get('/api/items/~fed:lantern')).status()).toBe(404) // the group hides it
  await owner(page)
  await page.goto('/#/owner/groups')
  await page.getByRole('button', { name: 'Edit Little' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('switch', { name: 'Pip' }).click()
  await dlg.getByRole('button', { name: 'Save group' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Pip no longer has an age limit of 8 or the blocked label scary, so titles it hid can show.')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect((await groups(page))[0].pids).toEqual(['pip'])
  await dlg.getByRole('button', { name: 'Save group' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Save the group' }).click()
  await toast(page, 'Group saved')
  expect((await groups(page))[0].pids).toEqual([])
  // the agent takes the limits of a group only from the groups a person is in now, so Pip sees the film
  await as(page, 'pip')
  const r = await page.request.get('/api/items/~fed:lantern')
  expect(r.status()).toBe(200)
})

test('loosening the limits of a group warns, and tightening them does not', async ({ page }) => {
  await pip(page)
  await group(page, { pids: ['pip'], age: 8 })
  await page.goto('/#/owner/groups')
  await page.getByRole('button', { name: 'Edit Little' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Highest age that may be shown').fill('13')
  await dlg.getByRole('button', { name: 'Save group' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Pip no longer has an age limit of 8 (it is 13 now), so titles it hid can show.')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect((await groups(page))[0].age).toBe(8)
  await dlg.getByLabel('Highest age that may be shown').fill('6')
  await dlg.getByRole('button', { name: 'Save group' }).click()
  await toast(page, 'Group saved')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  expect((await groups(page))[0].age).toBe(6)
})

test('a group that blocks unrated titles is left, and the warning says that too', async ({ page }) => {
  await pip(page, { age: 13, unrated: true })
  await group(page, { pids: ['pip'], age: 13, unrated: false })
  await page.goto('/#/owner/groups')
  await page.getByRole('button', { name: 'Delete Little' }).click()
  await expect(page.getByRole('alertdialog')).toContainText('Pip no longer has the block on titles with no rating, so titles it hid can show.')
})

test('an artist in a folder is counted and not left out without a word', async ({ page }) => {
  // the items route lists films and shows only, so a folder with an artist counts one more than it lists. The mock has no music here.
  await page.route('**/api/folders', async r => { try { const l = await (await r.fetch()).json(); await r.fulfill({ json: l.map((f: any) => f.fid === 'cozyfolder01' ? { ...f, count: f.count + 1 } : f) }) } catch {} }) // a page that moved on drops the call
  await page.goto('/#/folders/cozyfolder01')
  await expect(page.getByRole('link', { name: /Paper Moons/ })).toBeVisible()
  await expect(page.getByRole('note')).toHaveText('1 title in this folder is an artist or album and cannot be listed here yet.')
  await page.goto('/#/folders')
  await expect(page.getByRole('link', { name: /^Cozy\b/ }).first()).toBeVisible()
  await expect(page.locator('.crumbs')).toHaveCount(0) // the title says where this is
})

test('a failed filing says which titles went in, and a retry does not make the folder twice', async ({ page }) => {
  await page.route('**/api/folders/*/items', r => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'partial', message: 'Only part of this was done. Done: Vesper. Not done: Copper Sky. Send it again to finish, that is safe.' }) }))
  await page.goto('/#/i/~fed:vesper')
  await page.getByRole('button', { name: 'Add to folder' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Or make a new folder').fill('Fresh')
  await dlg.getByRole('button', { name: 'Make it and add' }).click()
  await expect(dlg.getByRole('alert')).toContainText('Done: Vesper. Not done: Copper Sky.')
  await dlg.getByRole('button', { name: 'Make it and add' }).click()
  await expect(dlg.getByRole('alert')).toContainText('Not done: Copper Sky.')
  expect((await folders(page)).filter((f: any) => f.name === 'Fresh')).toHaveLength(1)
})

test('deleting a group when the ship cannot say does not say that nobody gains, and asks for a clear yes', async ({ page }) => {
  await pip(page)
  await group(page, { pids: ['pip'], age: 8 })
  await page.route('**/api/admin/would', r => r.abort())
  await page.goto('/#/owner/groups')
  await page.getByRole('button', { name: 'Delete Little' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Cannot tell who this changes')
  await expect(ask).not.toContainText('Nobody sees more.')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect(await groups(page)).toHaveLength(1)
})

test('a refusal after the owner agreed to a move is told, not lost', async ({ page }) => {
  await nora(page)
  await page.goto('/#/folders/privatefold1')
  await page.getByRole('button', { name: 'Rename or move' }).click()
  await page.getByRole('button', { name: 'Inside', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Cozy', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await page.route('**/api/folders/privatefold1', r => r.request().method() === 'PUT' ? r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'refused', message: 'The ship did not accept that change.' }) }) : r.fallback())
  await page.getByRole('alertdialog').getByRole('button', { name: 'Move it anyway' }).click()
  await toast(page, 'The ship did not accept that change.')
  expect((await named(page, 'Private')).parent).toBeNull()
})

test('a stale group form sends only what it changed', async ({ page }) => {
  await pip(page)
  await group(page, { pids: [], age: 8 })
  await page.goto('/#/owner/groups')
  await page.getByRole('button', { name: 'Edit Little' }).click()
  // somebody else puts Pip in the group while this form is open
  const g = (await groups(page))[0]
  await page.request.put('/api/admin/groups/' + g.gid, { headers: H, data: { pids: ['pip'] } })
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Name').fill('Little ones')
  await dlg.getByRole('button', { name: 'Save group' }).click()
  await toast(page, 'Group saved')
  const after = (await groups(page))[0]
  expect(after.name).toBe('Little ones')
  expect(after.pids).toEqual(['pip']) // not undone by the stale form
})

// The list is fetched again after a save. A form opened before that answer must not start from the old row,
// because the profile and the share send all their limits and the group all its members, so it would undo the first save.
const slow = async (page: any, url: RegExp) => {
  let held = false
  await page.route(url, async (r: any) => {
    const m = r.request().method()
    if (m !== 'GET') held = true // the save was sent, so the next fetch of the list is the reload that follows it
    else if (held) { held = false; await new Promise(res => setTimeout(res, 1500)) }
    await r.continue()
  })
}

test('a profile opened again before the list is fetched anew keeps the first save', async ({ page }) => {
  await nora(page, [])
  await slow(page, /\/api\/admin\/profiles(\/|$)/)
  await page.goto('/#/owner/profiles')
  await page.getByRole('button', { name: 'Edit Nora' }).click()
  await page.getByRole('dialog').getByRole('switch', { name: 'Limit by age rating' }).click()
  await page.getByRole('dialog').getByLabel('Highest age that may be shown').fill('13')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit Nora' }).click()
  await expect(page.getByRole('dialog').getByLabel('Highest age that may be shown')).toHaveValue('13')
  await page.getByRole('dialog').getByLabel('Name').fill('Nora B')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const now = (await (await page.request.get('/api/admin/profiles')).json()).find((p: any) => p.name === 'Nora B')
  expect(now.limits.age).toBe(13)
})

test('a share opened again before the list is fetched anew keeps the first save', async ({ page }) => {
  await page.request.put('/api/admin/shares/~dun', { headers: H, data: { limits: { libs: [], items: [], folders: ['cozyfolder01'] }, comet: false } })
  await slow(page, /\/api\/admin\/shares(\/|$)/)
  await page.goto('/#/owner/sharing')
  await page.getByRole('button', { name: 'Edit share with ~dun' }).click()
  await page.getByRole('dialog').getByRole('switch', { name: 'Limit by age rating' }).click()
  await page.getByRole('dialog').getByLabel('Highest age that may be shown').fill('13')
  await page.getByRole('dialog').getByRole('button', { name: 'Save share' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit share with ~dun' }).click()
  await expect(page.getByRole('dialog').getByLabel('Highest age that may be shown')).toHaveValue('13')
})

test('a group opened again before the list is fetched anew keeps the first save', async ({ page }) => {
  await nora(page, [])
  await group(page, {})
  await slow(page, /\/api\/admin\/groups(\/|$)/)
  await page.goto('/#/owner/groups')
  await page.getByRole('button', { name: 'Edit Little' }).click()
  await page.getByRole('dialog').getByRole('switch', { name: 'Nora' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Save group' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit Little' }).click()
  await expect(page.getByRole('dialog').getByRole('switch', { name: 'Nora' })).toHaveAttribute('aria-checked', 'true')
})

test('a title of a friend filed into a folder of a profile is named with the friend', async ({ page }) => {
  await nora(page)
  const r = await page.request.post('/api/admin/would', { headers: H, data: { actions: [{ 'folder-items': { fid: 'cozyfolder01', add: ['~pel:reef'] } }] } })
  expect(r.status()).toBe(200)
  const body = await r.json()
  expect(JSON.stringify(body.profiles)).toContain('Reef Notes (from ~pel)')
})

test('a confirm that is pressed twice while the ship is asked again saves once', async ({ page }) => {
  await nora(page, [])
  await group(page, { folders: ['privatefold1'] })
  await page.goto('/#/owner/groups')
  await page.getByRole('button', { name: 'Edit Little' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('switch', { name: 'Nora' }).click()
  let asked = 0, saves = 0
  await page.route('**/api/admin/would', async r => { if (++asked > 1) await new Promise(f => setTimeout(f, 1000)); await r.fallback() })
  await page.route('**/api/admin/groups/**', r => { if (r.request().method() !== 'GET') saves++; return r.fallback() })
  await dlg.getByRole('button', { name: 'Save group' }).click()
  const yes = page.getByRole('alertdialog').getByRole('button', { name: 'Save the group' })
  await expect(yes).toBeVisible()
  await yes.dblclick()
  await toast(page, 'Group saved')
  await page.waitForTimeout(500)
  expect(saves).toBe(1)
  expect((await groups(page))[0].pids).toEqual(['nora'])
})

test('a new share for a ship that was shared with meanwhile is refused and the existing one is offered', async ({ page }) => {
  let stale = true // the page never hears of the new share, until the owner takes the way out
  await page.route('**/api/admin/shares', r => stale && r.request().method() === 'GET' ? r.fulfill({ json: [] }) : r.fallback())
  await page.goto('/#/owner/sharing')
  await page.getByRole('button', { name: 'Share with a ship' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Ship name').fill('~dun')
  await dlg.getByRole('switch', { name: 'Private' }).click()
  // the share is made elsewhere, after the page read its list
  const lim = { libs: ['~fed:movies'], items: [], folders: [], age: 10 }
  await page.request.put('/api/admin/shares/~dun', { headers: H, data: { limits: lim, comet: false } })
  await dlg.getByRole('button', { name: 'Save share' }).click()
  await expect(dlg.getByRole('alert').first()).toContainText('You already share with this ship')
  const kept = async () => (await (await page.request.get('/api/admin/shares')).json()).find((s: any) => s.ship === '~dun').limits
  expect((await kept()).age).toBe(10)
  expect((await kept()).folders).toEqual([])
  stale = false
  await dlg.getByRole('button', { name: 'Edit that share' }).click()
  await expect(page.getByRole('dialog', { name: 'Edit share with ~dun' })).toBeVisible()
})
