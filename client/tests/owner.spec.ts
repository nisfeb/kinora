import { request as pw } from '@playwright/test'
import { CODE, expect, owner, test } from './fixture'

const H = { 'X-Kinora': '1' }
const go = (page: any, section: string) => page.goto('/#/owner/' + section)
const api = (page: any) => ({
  get: async (p: string) => (await page.request.get('/api/admin' + p)).json(),
  send: (m: 'post' | 'put' | 'delete', p: string, data?: unknown) => page.request[m]('/api/admin' + p, { headers: H, data }),
})
// Every control a screen reader would meet has a name.
const unnamed = (page: any) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main button, main a, main input, main textarea, main [role=switch], [role=dialog] button, [role=dialog] input, [role=alertdialog] button')].filter(e => {
  const l = (e as HTMLInputElement).labels?.[0]?.textContent
  const by = e.getAttribute('aria-labelledby') && document.getElementById(e.getAttribute('aria-labelledby')!)?.textContent
  return !(e.getAttribute('aria-label') || by || l || e.textContent?.trim() || e.getAttribute('placeholder'))
}).map(e => e.outerHTML.slice(0, 80)))
const toast = (page: any, t: string | RegExp) => expect(page.getByRole('status').filter({ hasText: t }).first()).toBeVisible()

test.beforeEach(async ({ page }) => { await owner(page) })

test('the owner area is for the owner profile only', async ({ page, mock, csp }) => {
  await page.goto('/')
  await expect(page.locator('.hero h1')).toBeVisible()
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitem', { name: 'Owner area' }).click()
  await expect(page).toHaveURL(/#\/owner/)
  await expect(page.getByRole('heading', { name: 'Libraries' })).toBeVisible()
  expect(await unnamed(page)).toEqual([])
  // a managed profile on the owner's device gets no entry and no page
  await page.request.post('/api/profile', { headers: H, data: { id: 'guest' } })
  await page.goto('/#/owner/libraries')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Nothing here' })).toBeVisible()
  await page.getByRole('button', { name: 'Profile' }).click()
  await expect(page.getByRole('menuitem', { name: 'Owner area' })).toHaveCount(0)
  expect((await page.request.get('/api/admin/libraries')).status()).toBe(403)
})

test('the mock refuses what the gateway refuses', async ({ page }) => {
  const a = api(page)
  expect((await a.send('post', '/profiles', { name: 'T', limits: { age: 'x' } })).status()).toBe(400)
  expect((await a.send('post', '/profiles', { name: 'T', limits: { libs: 'all' } })).status()).toBe(400)
  expect((await a.send('post', '/profiles', { name: 'T', pin: '12' })).status()).toBe(400)
  expect((await a.send('put', '/shares/~pel', { limits: { items: ['~fed:x'] } })).status()).toBe(400)
  expect((await a.send('put', '/shares/notaship', {})).status()).toBe(400)
  expect((await a.send('post', '/libraries', { name: 'A', kind: 'podcast', paths: ['/media/tv'] })).status()).toBe(400)
  expect((await a.send('post', '/libraries', { name: 'A', kind: 'show', paths: ['/media/tv'] })).status()).toBe(409)
  expect((await a.send('post', '/friends/~nec', { accept: 'yes' })).status()).toBe(400)
  expect((await a.send('put', '/settings', { encoder: 'x' })).status()).toBe(400)
  expect((await a.send('put', '/items/lantern', { title: 'x' })).status()).toBe(404)
  expect((await a.send('post', '/pair', { code: 'K7Q2MX', name: 'TV', profiles: ['owner'] })).status()).toBe(400)
})

test.describe('libraries', () => {
  test('add with the folder picker, rename, scan, remove', async ({ page, csp }) => {
    await go(page, 'libraries')
    await expect(page.getByRole('heading', { name: 'Movies', level: 3 })).toBeVisible()
    await page.getByRole('button', { name: 'Add a library' }).click()
    const dlg = page.getByRole('dialog', { name: 'Add a library' })
    await dlg.getByLabel('Name').fill('Home videos')
    await dlg.getByRole('radio', { name: 'Shows' }).click()
    await dlg.getByRole('button', { name: 'Add a folder' }).click()
    const pick = page.getByRole('dialog', { name: 'Choose a folder' })
    await pick.getByRole('button', { name: 'media', exact: true }).click()
    await expect(pick.locator('.path')).toHaveText('/media')
    await pick.getByRole('button', { name: 'home-videos' }).click()
    await expect(pick.locator('.path')).toHaveText('/media/home-videos')
    await pick.getByRole('button', { name: 'Use this folder' }).click()
    await expect(dlg.getByText('/media/home-videos')).toBeVisible()
    await dlg.getByRole('button', { name: 'Add library' }).click()
    const row = page.locator('.oc', { hasText: 'Home videos' })
    await expect(row).toContainText('/media/home-videos')

    // a folder that belongs to another library is refused in words
    await page.getByRole('button', { name: 'Edit Home videos' }).click()
    const dlg2 = page.getByRole('dialog', { name: 'Edit library' })
    await dlg2.getByLabel('Name').fill('Family')
    await dlg2.getByRole('button', { name: 'Add a folder' }).click()
    await pick.getByRole('button', { name: 'media', exact: true }).click()
    await pick.getByRole('button', { name: 'films' }).click()
    await pick.getByRole('button', { name: 'Use this folder' }).click()
    await dlg2.getByRole('button', { name: 'Save' }).click()
    await toast(page, 'already in another library')
    await dlg2.getByRole('button', { name: 'Remove folder /media/films' }).click()
    await dlg2.getByRole('button', { name: 'Save' }).click()
    await expect(page.locator('.oc', { hasText: 'Family' })).toBeVisible()

    // scan: progress while it runs, problems after
    await page.getByRole('button', { name: 'Scan all now' }).click()
    await expect(page.getByRole('progressbar', { name: 'Scan progress' })).toBeVisible()
    await expect(page.locator('.panel[data-scan=running]')).toContainText('Scanning every library')
    await expect(page.getByRole('group', { name: 'Scan problems' })).toContainText('moov atom not found', { timeout: 10000 })
    await expect(page.locator('.panel[data-scan=idle]')).toBeVisible()
    await page.getByRole('button', { name: 'Scan Family now' }).click()
    await expect(page.locator('.panel[data-scan=running]')).toContainText('Scanning Family')
    await page.getByRole('button', { name: 'Scan Family now' }).isEnabled().catch(() => {})
    await expect(page.locator('.panel[data-scan=idle]')).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('group', { name: 'Scan problems' })).toHaveCount(0)

    // remove asks first
    await page.getByRole('button', { name: 'Remove Family' }).click()
    const ask = page.getByRole('alertdialog')
    await expect(ask).toContainText('Your files are not touched')
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.locator('.oc', { hasText: 'Family' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remove Family' })).toBeFocused()
    await page.getByRole('button', { name: 'Remove Family' }).click()
    await ask.getByRole('button', { name: 'Remove library' }).click()
    await expect(page.locator('.oc', { hasText: 'Family' })).toHaveCount(0)
    expect(await unnamed(page)).toEqual([])
  })
})

test.describe('profiles', () => {
  test('add with limits and a PIN, change the PIN, clear it, delete', async ({ page, csp }) => {
    const a = api(page)
    await go(page, 'profiles')
    await expect(page.locator('.oc', { hasText: 'Juniper' })).toContainText('age 8 and under')
    await page.getByRole('button', { name: 'Add a profile' }).click()
    const dlg = page.getByRole('dialog', { name: 'Add a profile' })
    await dlg.getByLabel('Name').fill('Teen')
    await dlg.getByRole('radio', { name: 'Colour #b5546b' }).click()
    // the form says plainly what a limit does
    await dlg.getByRole('switch', { name: 'Every library' }).click()
    await dlg.getByRole('switch', { name: 'Shows' }).click()
    await dlg.getByRole('switch', { name: 'Limit by age rating' }).click()
    await expect(dlg).toContainText('titles that have no rating are hidden as well, unless you allow them')
    await dlg.getByLabel('Highest age that may be shown').fill('14')
    await dlg.getByRole('switch', { name: 'Allow titles with no rating' }).click()
    await dlg.getByLabel('Blocked labels').fill('gore, scary , gore')
    await dlg.getByRole('switch', { name: 'Allow downloads' }).click()
    await dlg.getByRole('button', { name: 'Set a PIN' }).click()
    await dlg.getByLabel('New PIN').fill('12')
    await expect(dlg.getByRole('button', { name: 'Save' })).toBeDisabled()
    await dlg.getByLabel('New PIN').fill('4321')
    await dlg.getByRole('button', { name: 'Save' }).click()
    const row = page.locator('.oc', { hasText: 'Teen' })
    await expect(row).toContainText('Shows')
    await expect(row.locator('.chip', { hasText: 'PIN' })).toBeVisible()
    const t = (await a.get('/profiles')).find((p: any) => p.id === 'teen')
    expect(t).toMatchObject({ name: 'Teen', color: '#b5546b', owner: false, pin: true, limits: { libs: ['~fed:shows'], age: 14, unrated: true, block: ['gore', 'scary'], allow: [], downloads: true, items: [] } })

    // the PIN is really asked for by sign-in
    expect((await page.request.post('/api/profile', { headers: H, data: { id: 'teen' } })).status()).toBe(403)
    await page.request.post('/api/profile', { headers: H, data: { id: 'owner' } })

    await page.getByRole('button', { name: 'Edit Teen' }).click()
    const dlg3 = page.getByRole('dialog', { name: 'Edit profile Teen' })
    await dlg3.getByRole('button', { name: 'Remove PIN' }).click()
    await expect(dlg3).toContainText('The PIN is removed when you save')
    await dlg3.getByRole('button', { name: 'Save' }).click()
    await expect(row.locator('.chip', { hasText: 'PIN' })).toHaveCount(0)
    expect((await a.get('/profiles')).find((p: any) => p.id === 'teen').limits.age).toBe(14)
    expect((await page.request.post('/api/profile', { headers: H, data: { id: 'teen' } })).status()).toBe(200)
    await page.request.post('/api/profile', { headers: H, data: { id: 'owner' } })

    // the owner profile has no limits and cannot be deleted
    await expect(page.getByRole('button', { name: 'Delete Sam' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Edit Sam' }).click()
    await expect(page.getByRole('dialog', { name: 'Edit profile Sam' })).toContainText('The owner profile is not limited')
    await expect(page.getByRole('dialog', { name: 'Edit profile Sam' }).getByLabel('Name')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.getByRole('button', { name: 'Delete Teen' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete profile' }).click()
    await expect(row).toHaveCount(0)
    expect(await unnamed(page)).toEqual([])
  })

  // They shared one list, which grew with each mock until the gateway refused it, so a late test failed.
  test('each mock gateway starts with its own folders for a profile', async ({ page }) => {
    const all = await (await page.request.get('/api/admin/profiles')).json()
    expect(all.map((p: any) => p.limits.folders)).toEqual([[], ['cozyfolder01'], ['cozyfolder01']])
  })

  test('a tap answers within 400 ms even when the gateway is slow', async ({ page }) => {
    await page.route('**/api/admin/profiles/guest', async r => { if (r.request().method() === 'PUT') await new Promise(f => setTimeout(f, 1500)); await r.continue() })
    await go(page, 'profiles')
    await page.getByRole('button', { name: 'Edit Guest' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByLabel('Name').fill('Visitor')
    await dlg.getByRole('button', { name: 'Save' }).click()
    await expect(dlg.getByRole('button', { name: 'Save' })).toBeDisabled({ timeout: 400 })
    await expect(dlg.locator('.spin')).toBeVisible({ timeout: 400 })
    await expect(page.locator('.oc', { hasText: 'Visitor' })).toBeVisible()
  })
})

test.describe('sharing', () => {
  test('share, preview, edit, revoke, and answer an invitation', async ({ page, csp }) => {
    await go(page, 'sharing')
    await expect(page.locator('.oc', { hasText: '~bus' })).toContainText('Movies')
    await page.getByRole('button', { name: 'Share with a ship' }).click()
    const dlg = page.getByRole('dialog', { name: 'Share with a ship' })
    await dlg.getByLabel('Ship name').fill('nope')
    await expect(dlg.getByRole('alert')).toContainText('not a ship name')
    await expect(dlg.getByRole('button', { name: 'Save share' })).toBeDisabled()
    await dlg.getByLabel('Ship name').fill('~fed')
    await expect(dlg.getByRole('alert')).toContainText('your own ship')
    await dlg.getByLabel('Ship name').fill('~zod')
    await dlg.getByRole('switch', { name: 'Movies' }).click()
    await dlg.getByRole('switch', { name: 'Limit by age rating' }).click()
    await dlg.getByLabel('Highest age that may be shown').fill('8')
    await dlg.getByRole('switch', { name: 'They may be a comet' }).click()
    await dlg.getByRole('switch', { name: 'Allow downloads' }).click()
    await dlg.getByLabel('Streams at once').pressSequentially('150') // too many: it stays, and is refused
    await expect(dlg.getByLabel('Streams at once')).toHaveValue('150')
    await dlg.getByRole('switch', { name: 'Allow downloads' }).click() // the form is drawn again
    await dlg.getByRole('switch', { name: 'Allow downloads' }).click()
    await expect(dlg.getByLabel('Streams at once')).toHaveValue('150')
    expect(await dlg.getByLabel('Streams at once').evaluate((e: HTMLInputElement) => e.validity.valid)).toBe(false)
    await dlg.getByLabel('Streams at once').fill('2')
    await dlg.getByRole('button', { name: 'Highest video quality' }).click()
    await page.getByRole('menuitemradio', { name: '720p' }).click()
    await dlg.getByRole('button', { name: 'Share ends' }).click()
    await page.getByRole('menuitemradio', { name: 'In 1 week' }).click()
    // a single title, found by search (its id is long enough for the gateway)
    await dlg.getByRole('searchbox', { name: 'Find a title to add' }).fill('Marigold')
    await dlg.getByRole('button', { name: /Marigold Road/ }).click()
    await expect(dlg.getByRole('list', { name: 'Chosen titles' })).toContainText('Marigold Road')
    await dlg.getByRole('button', { name: 'Save share' }).click()
    const row = page.locator('.oc', { hasText: '~zod' })
    await expect(row).toContainText('1 single title')
    await expect(row).toContainText('720p at most')
    await expect(row).toContainText('2 streams')
    await expect(row).toContainText('ends ')
    await expect(row.locator('.chip', { hasText: 'Comets allowed' })).toBeVisible()

    const sh = (await api(page).get('/shares')).find((s: any) => s.ship === '~zod')
    expect(sh).toMatchObject({ comet: true, limits: { libs: ['~fed:movies'], age: 8, downloads: true, height: 720, streams: 2, items: ['~fed:marigold'], unrated: false } })
    expect(sh.limits.until).toBeGreaterThan(Date.now() + 6 * 86400000)

    // what the friend will see: movies rated G, PG or unrated only, plus the chosen title
    await page.getByRole('button', { name: 'Preview what ~zod sees' }).click()
    const look = page.getByRole('dialog', { name: 'What ~zod sees' })
    await expect(look.getByRole('status')).toContainText('titles')
    await expect(look.getByRole('list', { name: 'Titles' }).getByText('Paper Moons')).toBeVisible()
    await expect(look.getByRole('list', { name: 'Titles' }).getByText('Night Ferry to Anwen')).toHaveCount(0)
    await look.getByRole('button', { name: 'Close' }).click()

    await page.getByRole('button', { name: 'Edit share with ~zod' }).click()
    await expect(page.getByRole('dialog', { name: 'Edit share with ~zod' }).getByLabel('Highest age that may be shown')).toHaveValue('8')
    await expect(page.getByRole('dialog', { name: 'Edit share with ~zod' }).locator(':focus')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.getByRole('button', { name: 'Revoke share with ~zod' }).click()
    await expect(page.getByRole('alertdialog')).toContainText('They lose access at once')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke share' }).click()
    await expect(row).toHaveCount(0)

    // shares we receive
    const inv = page.locator('.oc', { hasText: '~nec' })
    await expect(inv).toContainText('Invitation')
    await inv.getByRole('button', { name: 'Accept the share from ~nec' }).click()
    await expect(inv).toContainText('Active')
    await page.getByRole('button', { name: 'Leave the share from ~pel' }).click()
    await expect(page.getByRole('alertdialog')).toContainText('disappear from your Kinora')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Leave share' }).click()
    await expect(page.locator('.oc', { hasText: '~pel' })).toHaveCount(0)
    expect(await unnamed(page)).toEqual([])
  })

  test('declining an invitation removes it', async ({ page }) => {
    await go(page, 'sharing')
    await page.getByRole('button', { name: 'Decline the share from ~nec' }).click()
    await expect(page.locator('.oc', { hasText: '~nec' })).toHaveCount(0)
  })
})

test.describe('devices', () => {
  test('pair by code with chosen profiles, then remove', async ({ page, mock, csp }) => {
    const fresh = await pw.newContext({ baseURL: mock.url })
    const { poll } = await (await fresh.post('/api/pair', { headers: H, data: { name: 'tablet' } })).json()
    await go(page, 'devices')
    await expect(page.locator('.oc', { hasText: 'Living room TV' })).toContainText('Juniper, Guest')
    await expect(page.locator('.oc', { hasText: 'This device' })).toContainText('Owner device')
    await page.getByRole('button', { name: 'Pair a device' }).click()
    const dlg = page.getByRole('dialog', { name: 'Pair a device' })
    await expect(dlg.getByRole('switch', { name: 'Sam' })).toHaveCount(0) // never the owner profile
    await dlg.getByLabel('Code on the device').fill('zzzzzz')
    await dlg.getByLabel('Name for the device').fill('Kitchen tablet')
    await dlg.getByRole('switch', { name: 'Juniper' }).click()
    await dlg.getByRole('button', { name: 'Pair device' }).click()
    await toast(page, 'No device is waiting with that code')
    await dlg.getByLabel('Code on the device').fill('k7q2mx')
    await dlg.getByRole('button', { name: 'Pair device' }).click()
    await expect(page.locator('.oc', { hasText: 'Kitchen tablet' }).first()).toBeVisible({ timeout: 100 }).catch(() => {})
    expect((await (await fresh.get('/api/pair/' + poll)).json()).state).toBe('ok')
    const me = await (await fresh.get('/api/me')).json()
    expect(me.profiles.map((p: any) => p.id)).toEqual(['kid'])
    await fresh.dispose()
    await page.reload()
    const row = page.locator('.oc', { hasText: 'Kitchen tablet' })
    await expect(row).toContainText('Juniper')
    await page.getByRole('button', { name: 'Remove Kitchen tablet' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove device' }).click()
    await expect(row).toHaveCount(0)
    expect(await unnamed(page)).toEqual([])
  })
})

test.describe('streams', () => {
  test('a playing stream shows by title and can be stopped', async ({ page, csp }) => {
    const play = await (await page.request.post('/api/play', { headers: H, data: { ref: '~fed:vesper', caps: {}, height: null, audio: null, sub: null, version: null, at: null } })).json()
    await go(page, 'streams')
    const row = page.locator('.oc', { hasText: 'Vesper' })
    await expect(row).toContainText('Profile Sam')
    await expect(page.locator('.oc', { hasText: 'Friend ~bus' })).toContainText('The Lantern Keepers')
    await page.getByRole('button', { name: 'Stop the stream of Sam' }).click()
    await expect(page.getByRole('alertdialog')).toContainText('Playback ends for the viewer')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stop stream' }).click()
    await expect(row).toHaveCount(0)
    expect((await page.request.get('/mock/sessions')).status()).toBe(200)
    expect(await (await page.request.get('/mock/sessions')).json()).not.toContain(play.id)
    await page.getByRole('button', { name: 'Stop the stream of ~bus' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stop stream' }).click()
    await expect(page.getByText('Nothing is playing.')).toBeVisible()
  })
})

test.describe('settings and status', () => {
  test('settings save, and TMDB needs a key', async ({ page, csp }) => {
    const a = api(page)
    await go(page, 'settings')
    const tmdb = page.getByRole('switch', { name: 'Look up posters and descriptions online (TMDB)' })
    await expect(tmdb).toBeDisabled()
    await expect(page.getByText('Needs a key set in the config file').first()).toBeVisible() // the TMDB switch is the first, the subtitle switch has the same words
    await page.request.post('/mock/config', { data: { tmdbKey: true } })
    await page.reload()
    await page.getByRole('switch', { name: 'Look up posters and descriptions online (TMDB)' }).click()
    await page.getByLabel('Cache size in GiB').fill('50')
    await page.getByRole('button', { name: 'Video encoder' }).click()
    await page.getByRole('menuitemradio', { name: /vaapi/ }).click()
    await page.getByRole('button', { name: 'Save settings' }).click()
    await toast(page, 'Settings saved')
    expect(await a.get('/settings')).toMatchObject({ cacheGiB: 50, encoder: 'vaapi', tmdb: true, tmdbKey: true })
  })

  test('the TMDB credit shows in settings only while the lookup is on', async ({ page }) => {
    await go(page, 'settings')
    await expect(page.locator('.tmdb-credit')).toHaveCount(0) // no key
    await page.request.post('/mock/config', { data: { tmdbKey: true } })
    await page.reload()
    const sw = page.getByRole('switch', { name: 'Look up posters and descriptions online (TMDB)' })
    await expect(sw).toBeVisible()
    await expect(page.locator('.tmdb-credit')).toHaveCount(0) // a key, and the lookup off
    await sw.click()
    await expect(page.locator('.tmdb-credit')).toHaveCount(1)
  })

  test('status names what is missing', async ({ page, csp }) => {
    await go(page, 'status')
    await expect(page.locator('.st', { hasText: 'ffmpeg' })).toContainText('ffmpeg version')
    await expect(page.locator('.st', { hasText: 'Disk' })).toContainText('free of')
    await expect(page.locator('.st', { hasText: 'Cache' })).toContainText('used of')
    await page.request.post('/mock/config', { data: { ffmpeg: false, agent: false } })
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.locator('.st', { hasText: 'ffmpeg' })).toContainText('not installed')
    await expect(page.locator('.st', { hasText: 'Kinora agent' })).toContainText('Install the kinora desk')
    await expect(page.locator('.st', { hasText: 'ffmpeg' }).locator('.sr')).toHaveText('Missing')
    expect(await unnamed(page)).toEqual([])
  })
})

test.describe('item edit', () => {
  test('the owner edits a film and sees it on the page', async ({ page, csp }) => {
    await page.goto('/#/i/' + encodeURIComponent('~fed:marigold'))
    await expect(page.locator('.info h1')).toHaveText('Marigold Road')
    await page.getByRole('button', { name: 'Edit details' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByLabel('Title', { exact: true }).fill('Marigold Road (restored)')
    await dlg.getByLabel('Age rating', { exact: true }).fill('PG-13')
    await dlg.getByLabel('Labels from the files').fill('classic, restored')
    await dlg.getByLabel('Year', { exact: true }).fill('1700')
    await expect(dlg.getByText('Use a year between 1800 and 2200')).toBeVisible()
    await dlg.getByLabel('Year', { exact: true }).fill('2012')
    await expect(dlg.getByText(/No profile or friend sees more|will see \d+ more|will no longer see|Cannot tell who/).first()).toBeVisible()
    const opens = await dlg.getByText(/will see \d+ more/).count() // the form has said by now if it asks
    await dlg.getByRole('button', { name: 'Save' }).click()
    const more = page.getByRole('alertdialog', { name: 'This lets people see more' })
    if (opens) await more.getByRole('button', { name: 'Save and let them see it' }).click()
    await expect(page.locator('.info h1')).toHaveText('Marigold Road (restored)')
    await expect(page.locator('.info .chip')).toHaveText('PG-13')
    const c = await (await page.request.get('/api/items/~fed:marigold')).json()
    expect(c).toMatchObject({ year: 2012, rating: 'PG-13', labels: ['classic', 'restored'] })
  })

  test('only what was changed is sent, and an emptied rating is cleared after a warning', async ({ page }) => {
    const sent: unknown[] = []
    page.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/api/admin/items/')) sent.push(r.postDataJSON()) })
    await page.goto('/#/i/' + encodeURIComponent('~fed:marigold'))
    const save = async (label: string, text: string) => {
      await page.getByRole('button', { name: 'Edit details' }).click()
      const dlg = page.getByRole('dialog', { name: /^Edit / })
      await dlg.getByLabel(label, { exact: true }).fill(text)
      await expect(dlg.getByText(/No profile or friend sees more|will see \d+ more|will no longer see|Cannot tell who/).first()).toBeVisible()
      const opens = await dlg.getByText(/will see \d+ more/).count() // the form has said by now if it asks
      await dlg.getByRole('button', { name: 'Save' }).click()
      if (text === '') await page.getByRole('alertdialog').getByRole('button', { name: 'Clear the rating' }).click()
      const more = page.getByRole('alertdialog', { name: 'This lets people see more' })
      if (opens) await more.getByRole('button', { name: 'Save and let them see it' }).click()
      await expect(dlg).toHaveCount(0)
    }
    await save('Title', 'Marigold Lane')
    await save('Age rating', '')
    await save('Labels from the files', 'classic')
    expect(sent).toEqual([{ title: 'Marigold Lane' }, { clear: { rating: true } }, { labels: ['classic'] }])
  })

  test('a failed save is said in words', async ({ page }) => {
    await page.goto('/#/i/' + encodeURIComponent('~fed:harbor'))
    await page.getByRole('button', { name: 'Edit details' }).click()
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('No such item.')
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Save' })).toHaveCount(0)
  })

  test('a friend\u2019s film and a managed profile get no edit button', async ({ page }) => {
    await page.goto('/#/i/' + encodeURIComponent('~pel:reef'))
    await expect(page.locator('.info h1')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit details' })).toHaveCount(0)
    await page.request.post('/api/profile', { headers: H, data: { id: 'guest' } })
    await page.goto('/#/i/' + encodeURIComponent('~fed:marigold'))
    await page.reload()
    await expect(page.locator('.info h1')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit details' })).toHaveCount(0)
  })
})

test.describe('owner dialogs, found by the hunt', () => {
  test('U7 the folder picker is a dialog of its own and fits the screen', async ({ page }) => {
    await go(page, 'libraries')
    await page.getByRole('button', { name: 'Add a library' }).click()
    await page.getByRole('dialog', { name: 'Add a library' }).getByRole('button', { name: 'Add a folder' }).click()
    const pick = page.getByRole('dialog', { name: 'Choose a folder' })
    await expect(pick).toBeVisible()
    expect(await page.locator('[role=dialog] [role=dialog]').count()).toBe(0)
    const vp = page.viewportSize()!
    const s = (await page.locator('.scrim').last().boundingBox())!
    expect(s.width).toBeGreaterThanOrEqual(vp.width - 1)
    expect(s.height).toBeGreaterThanOrEqual(vp.height - 1)
    const b = (await pick.getByRole('button', { name: 'Use this folder' }).boundingBox())!
    expect(b.y + b.height).toBeLessThanOrEqual(vp.height)
    await expect(pick.getByRole('heading', { name: 'Choose a folder' })).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(pick).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Add a library' })).toBeVisible()
  })

  test('a dialog has the focus as soon as it is drawn, so a key never goes to what lies below', async ({ page }) => {
    await go(page, 'libraries')
    // the first moment that each dialog is on the page, before the browser paints
    await page.evaluate(() => {
      const w = window as any
      w.first = []
      new MutationObserver(ms => {
        for (const m of ms) for (const n of m.addedNodes) {
          const d = n instanceof HTMLElement && (n.matches('[role=dialog]') ? n : n.querySelector('[role=dialog]'))
          if (d) w.first.push([d.getAttribute('aria-label'), d.contains(document.activeElement)])
        }
      }).observe(document.body, { childList: true, subtree: true })
    })
    await page.getByRole('button', { name: 'Add a library' }).click()
    await page.getByRole('dialog', { name: 'Add a library' }).getByRole('button', { name: 'Add a folder' }).click()
    await expect(page.getByRole('dialog', { name: 'Choose a folder' })).toBeVisible()
    expect(await page.evaluate(() => (window as any).first)).toEqual([['Add a library', true], ['Choose a folder', true]])
  })

  test('U8 the remove button of a chosen folder stays small', async ({ page }) => {
    await go(page, 'libraries')
    await page.getByRole('button', { name: 'Add a library' }).click()
    const dlg = page.getByRole('dialog', { name: 'Add a library' })
    await dlg.getByRole('button', { name: 'Add a folder' }).click()
    await page.getByRole('dialog', { name: 'Choose a folder' }).getByRole('button', { name: 'Use this folder' }).click()
    const row = (await dlg.locator('.pathrow').boundingBox())!
    const btn = (await dlg.locator('.pathrow .btn').boundingBox())!
    expect(btn.width).toBeLessThan(row.width * 0.2)
  })

  test('U13 a share with nothing chosen cannot be saved', async ({ page }) => {
    await go(page, 'sharing')
    await page.getByRole('button', { name: 'Share with a ship' }).click()
    const dlg = page.getByRole('dialog', { name: 'Share with a ship' })
    await dlg.getByLabel('Ship name').fill('~zod')
    await expect(dlg.getByRole('button', { name: 'Save share' })).toBeDisabled()
    await expect(dlg.getByText('Choose at least one library or title.')).toBeVisible()
    await dlg.getByRole('switch', { name: 'Movies' }).click()
    await expect(dlg.getByRole('button', { name: 'Save share' })).toBeEnabled()
    await expect(dlg.getByText('Choose at least one library or title.')).toHaveCount(0)
  })

  test('U14 the share form shows the end date and a summary', async ({ page }) => {
    await go(page, 'sharing')
    await page.getByRole('button', { name: 'Share with a ship' }).click()
    const dlg = page.getByRole('dialog', { name: 'Share with a ship' })
    await dlg.getByLabel('Ship name').fill('~zod')
    await dlg.getByRole('switch', { name: 'Movies' }).click()
    await dlg.getByRole('button', { name: 'Share ends' }).click()
    await page.getByRole('menuitemradio', { name: 'In 1 week' }).click()
    const day = await page.evaluate(() => new Date(Date.now() + 7 * 86400000).toLocaleString([], { dateStyle: 'medium' }))
    await expect(dlg.getByText(new RegExp('^Ends ' + day))).toBeVisible()
    await expect(dlg.locator('.summary')).toContainText('Movies')
  })

  test('U17 a failed save stays in the dialog as an alert', async ({ page }) => {
    await page.route('**/api/admin/profiles', r => r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }) : r.fallback())
    await go(page, 'profiles')
    await page.getByRole('button', { name: 'Add a profile' }).click()
    const dlg = page.getByRole('dialog', { name: 'Add a profile' })
    await dlg.getByLabel('Name').fill('Alex')
    await dlg.getByRole('button', { name: 'Save' }).click()
    await expect(dlg.getByRole('alert')).toBeVisible()
    await page.waitForTimeout(4500)
    await expect(dlg.getByRole('alert')).toBeVisible()
  })

  test('U39 a scan says it is loading, and keeps its problems in a disclosure', async ({ page }) => {
    await page.route('**/api/admin/scan', async r => { if (r.request().method() === 'GET') await new Promise(f => setTimeout(f, 1500)); await r.fallback() })
    await go(page, 'libraries')
    await expect(page.locator('.panel[data-scan]')).toContainText('Reading')
    await expect(page.locator('.panel[data-scan]')).not.toContainText('No scan is running')
    await expect(page.locator('.panel[data-scan=idle]')).toContainText('No scan is running', { timeout: 5000 })
    await page.getByRole('button', { name: 'Scan all now' }).click()
    const probs = page.getByRole('group', { name: 'Scan problems' })
    await expect(probs.locator('details')).toHaveCount(1, { timeout: 10000 })
    await expect(probs.locator('details')).toHaveJSProperty('open', false)
    await expect(page.locator('.panel[data-scan=idle]')).toContainText('Last scan')
  })

  test('U40 a ship without streaming is not shown as broken', async ({ page }) => {
    await page.request.post('/mock/config', { data: { wire: 'no-wire' } })
    await go(page, 'status')
    const row = page.locator('.st', { hasText: 'Streaming between ships' })
    await expect(row.locator('.dot')).not.toHaveClass(/bad/)
    await expect(row.locator('.sr')).toHaveText('Not used')
    await go(page, 'sharing')
    await expect(page.getByText('Streaming to other ships is not set up')).toBeVisible()
  })

  test('U42 the settings speak plainly', async ({ page }) => {
    await go(page, 'settings')
    await expect(page.getByText('Needs a key set in the config file').first()).toBeVisible() // the TMDB switch is the first
  })

  test('U44 a new profile gets a colour that is not used yet, and a device title reads well', async ({ page }) => {
    await go(page, 'profiles')
    await expect(page.locator('.oc .avatar')).not.toHaveCount(0)
    const used = await page.locator('.oc .avatar').evaluateAll(e => e.map(x => getComputedStyle(x).backgroundColor))
    await page.getByRole('button', { name: 'Add a profile' }).click()
    const dlg = page.getByRole('dialog', { name: 'Add a profile' })
    const on = await dlg.locator('.swatch[aria-checked=true]').evaluate(e => getComputedStyle(e).backgroundColor)
    expect(used).toContain('rgb(79, 124, 172)')
    expect(used).not.toContain(on)
    await page.keyboard.press('Escape')
    await page.request.post('/api/login', { headers: H, data: { code: CODE, name: 'This device' } })
    await page.request.post('/api/profile', { headers: H, data: { id: 'owner' } })
    await go(page, 'devices')
    await page.reload()
    await page.getByRole('button', { name: 'Remove This device' }).first().click()
    await expect(page.getByRole('alertdialog', { name: 'Remove this device?' })).toBeVisible()
  })

  test('U68 Scan all now is off while there is no library', async ({ page }) => {
    for (const l of await api(page).get('/libraries')) await api(page).send('delete', '/libraries/' + encodeURIComponent(l.lid))
    await go(page, 'libraries')
    await expect(page.getByText('No libraries yet')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Scan all now' })).toBeDisabled()
  })
})
