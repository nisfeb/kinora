import { readFileSync } from 'node:fs'
import { expect, owner, test } from './fixture'

const play = (r: string, at = '') => '/#/play/' + encodeURIComponent(r) + at
const time = (page: any) => page.evaluate(() => (window as any).__player?.currentTime ?? -1)
const live = async (page: any, mock: any) => (await (await page.request.get(mock.url + '/mock/sessions')).json()) as string[]
const json = (route: any, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

test('an address that changes just after the first paint is not lost', async ({ page }) => {
  await owner(page)
  await page.addInitScript(() => {
    // go to Search in the same moment that the first page is drawn
    new MutationObserver((_, o) => { if (document.querySelector('#main')) { o.disconnect(); location.hash = '#/search' } }).observe(document, { childList: true, subtree: true })
  })
  await page.goto('/#/later')
  await expect(page.locator('input[type=search]')).toBeVisible()
})

test('an episode outside the wide rows shows its still', async ({ page }) => {
  await owner(page)
  const { items } = await (await page.request.get('/api/home')).json().then((h: any) => h.rows.find((r: any) => r.kind === 'next'))
  const ep = items[0]
  expect(ep.art.poster).toBeUndefined() // the gateway sends no poster for an episode
  await page.route('**/api/search?*', r => json(r, { items: [ep], people: [] }))
  await page.goto('/#/search?q=xy')
  await expect(page.locator(`.grid .card img[src*="${ep.ref.split(':')[1]}"]`).first()).toBeVisible()
})

test.describe('player', () => {
  test.beforeEach(async ({ page }) => { await owner(page) })

  test('leaving while the play request is in flight leaves no session behind', async ({ page, mock }) => {
    await page.route('**/api/play', async r => { await new Promise(ok => setTimeout(ok, 1200)); await r.continue() })
    await page.goto(play('~fed:vesper', '?at=0'))
    await page.waitForTimeout(200)
    await page.evaluate(() => { location.hash = '#/' })
    await expect(page.locator('.hero h1')).toBeVisible()
    await expect.poll(() => live(page, mock), { timeout: 5000 }).toEqual([])
  })

  test('an error from the stream is shown at once, not after the long retries', async ({ page }) => {
    await page.route('**/*.m4s', r => r.fulfill({ status: 403, body: 'no' }))
    await page.goto(play('~fed:vesper', '?at=0'))
    await expect(page.getByRole('alertdialog', { name: 'Playback problem' })).toBeVisible({ timeout: 5000 })
  })

  test('a failed hls chunk shows an error with Try again', async ({ page }) => {
    await page.route('**/assets/hls*', r => r.abort())
    await page.goto(play('~fed:vesper', '?at=0'))
    await expect(page.getByRole('alertdialog', { name: 'Playback problem' })).toBeVisible()
    await page.unroute('**/assets/hls*')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => time(page)).toBeGreaterThan(1)
  })

  test('a failed player chunk shows a notice with Try again', async ({ page }) => {
    await page.route('**/assets/player*', r => r.abort())
    await page.goto('/#/')
    await page.evaluate(() => { location.hash = '#/play/' + encodeURIComponent('~fed:vesper') + '?at=0' })
    await expect(page.getByRole('heading', { name: 'The player did not load' })).toBeVisible()
    await page.unroute('**/assets/player*')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => time(page)).toBeGreaterThan(1)
  })

  test('the up next countdown stops when the viewer seeks back', async ({ page }) => {
    await page.goto(play('~fed:harbors1e2', '?at=0'))
    await expect.poll(() => time(page)).toBeGreaterThan(1)
    await page.evaluate(() => { (window as any).__player.currentTime = 39 })
    await expect(page.getByRole('dialog', { name: 'Up next' })).toBeVisible({ timeout: 10000 })
    await page.evaluate(() => { (window as any).__player.currentTime = 5 })
    await expect(page.getByRole('dialog', { name: 'Up next' })).toHaveCount(0)
    await page.waitForTimeout(500)
    await expect(page).toHaveURL(/harbors1e2/)
  })

  test('Tab stays in the list of shortcuts while the up next card is there', async ({ page, isMobile }) => {
    test.skip(!!isMobile, 'phones have no button for the shortcuts')
    await page.goto(play('~fed:harbors1e2', '?at=0'))
    await expect.poll(() => time(page)).toBeGreaterThan(1)
    await page.evaluate(() => { (window as any).__player.currentTime = 39 })
    await expect(page.getByRole('dialog', { name: 'Up next' })).toBeVisible({ timeout: 10000 })
    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
    const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(help.getByRole('button', { name: 'Close' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(help.getByRole('button', { name: 'Close' })).toBeFocused()
  })

  test('a film that is no longer shared leaves the screen on the next look', async ({ page }) => {
    await page.goto('/#/i/' + encodeURIComponent('~fed:vesper'))
    await expect(page.locator('.item h1')).toBeVisible()
    await page.route(/\/api\/items\/[^/]*vesper$/, r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"missing","message":"That item is not here."}' }))
    await page.evaluate(() => { location.hash = '#/' })
    await expect(page.locator('.item')).toHaveCount(0)
    await page.evaluate(() => { location.hash = '#/i/' + encodeURIComponent('~fed:vesper') })
    await expect(page.getByRole('heading', { name: 'Not available' })).toBeVisible()
  })

  test('a page that opened while the ship was starting comes back by itself', async ({ page }) => {
    await page.route('**/api/me', r => json(r, { ship: '~fed', state: 'ship-down' }), { times: 1 })
    await page.goto('/#/')
    await expect(page.getByRole('heading', { name: 'The ship is not answering' })).toBeVisible()
    await expect(page.locator('.top nav')).toBeVisible()
  })

  test('the volume slider is there on a desktop', async ({ page, isMobile }) => {
    test.skip(!!isMobile, 'phones have their own volume keys but still show it')
    await page.goto(play('~fed:vesper', '?at=0'))
    await expect(page.getByRole('slider', { name: 'Volume' })).toBeAttached()
  })
})

// On a phone the first page is longer than the screen, so scroll to its end.
const toEnd = async (page: any) => { await expect(page.locator('.grid .card').first()).toBeVisible(); await page.evaluate(() => scrollTo(0, document.body.scrollHeight)) }

test.describe('library', () => {
  test.beforeEach(async ({ page }) => { await owner(page) })
  const lib = '/#/lib/' + encodeURIComponent('~fed:movies')
  // Pretend the library is long, so the page asks for more.
  const long = async (page: any, more: (route: any, url: URL) => Promise<void>, hits: string[]) => {
    await page.route(/\/api\/items\?/, async (route: any) => {
      const u = new URL(route.request().url())
      if (u.searchParams.get('offset') === '0') {
        const body = await (await route.fetch()).json()
        return json(route, { ...body, total: 200 })
      }
      hits.push(u.search)
      await more(route, u)
    })
  }

  test('a failed page stops the paging and offers Try again', async ({ page }) => {
    const hits: string[] = []
    await long(page, r => json(r, { error: 'x', message: 'Boom.' }, 500), hits)
    await page.goto(lib)
    await toEnd(page)
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await page.waitForTimeout(1000)
    expect(hits.length).toBe(1)
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => hits.length).toBe(2)
  })

  test('a late page of an older query is not added to the new list', async ({ page }) => {
    const hits: string[] = []
    await long(page, async (r, u) => {
      if (u.searchParams.get('dir') === 'asc') {
        await new Promise(ok => setTimeout(ok, 1200))
        const card = (await (await page.request.get('/api/items?lib=~fed:movies&limit=1')).json()).items[0]
        return json(r, { items: [{ ...card, ref: '~fed:stale', title: 'STALE ONE' }], total: 200, genres: [] })
      }
      await json(r, { error: 'x', message: 'Boom.' }, 500)
    }, hits)
    await page.goto(lib)
    await toEnd(page)
    await expect.poll(() => hits.length).toBe(1)
    await page.getByRole('button', { name: 'Ascending' }).click()
    await page.waitForTimeout(2000)
    await expect(page.locator('.card', { hasText: 'STALE ONE' })).toHaveCount(0)
  })

  test('focus returns to the card after going back', async ({ page }) => {
    await page.goto(lib)
    const card = page.locator('.grid .card').nth(1)
    await card.focus()
    const fk = await card.getAttribute('data-fk')
    await page.keyboard.press('Enter')
    await expect(page.locator('.info h1')).toBeVisible()
    await page.goBack()
    await expect(page.locator('.grid .card').first()).toBeVisible()
    await expect(page.locator(`.card[data-fk="${fk}"]`)).toBeFocused()
  })
})

test('the PIN pad can be finished from the keyboard', async ({ page }) => {
  await owner(page, null)
  await page.goto('/')
  await page.getByRole('button', { name: /Juniper/ }).click()
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeFocused()
  await page.keyboard.type('1234')
  await page.keyboard.press('Enter')
  await expect(page.locator('.hero h1')).toBeVisible()
})

test('one open profile that cannot be chosen falls back to the picker', async ({ page }) => {
  await owner(page, null)
  await page.route('**/api/me', r => r.fetch().then(async f => {
    const b = await f.json()
    return json(r, { ...b, profiles: b.profiles.filter((p: any) => p.id === 'guest') })
  }))
  await page.route('**/api/profile', r => json(r, { error: 'x', message: 'Boom.' }, 500))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Who is watching?' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Guest/ })).toBeVisible()
})

test('a picker with no profiles still offers Sign out', async ({ page }) => {
  await owner(page, null)
  await page.route('**/api/me', r => r.fetch().then(async f => json(r, { ...(await f.json()), profiles: [] })), { times: 1 })
  await page.goto('/')
  await expect(page.getByText('No profiles are available')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('tab', { name: 'I am the owner' })).toBeVisible()
})

test('an answer that stops halfway does not blank a page that is already there', async ({ page }) => {
  await owner(page)
  const put = (items: string[]) => page.request.put('/api/lists/half', { headers: { 'X-Kinora': '1' }, data: { name: 'Half', items } })
  await put(['~fed:salt'])
  await page.goto('/#/playlist/half')
  await expect(page.locator('.pli')).toHaveCount(1)
  // From here every list answer gets its headers and then dies: at once, or when a newer request replaces it.
  await page.evaluate(() => {
    const w = window as any, real = w.fetch
    w.asked = 0; w.gone = 0; w.cut = false
    w.fetch = (p: string, o: any) => p !== '/api/lists' ? real(p, o) : (w.asked++, Promise.resolve(new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"later":['))
        if (w.cut) c.error(new TypeError('network error'))
        else o.signal.addEventListener('abort', () => c.error(new DOMException('gone', 'AbortError')))
      },
    }))))
    new MutationObserver(() => { if (!document.querySelector('.pli')) w.gone++ }).observe(document.body, { childList: true, subtree: true })
  })
  const asked = () => page.evaluate(() => (window as any).asked)
  await put(['~fed:salt', '~fed:lantern'])
  await expect.poll(asked).toBe(1)
  await put(['~fed:salt'])
  await expect.poll(asked).toBe(2)
  await page.evaluate(() => { (window as any).cut = true })
  await put(['~fed:salt', '~fed:lantern'])
  await expect.poll(asked).toBe(3)
  await page.waitForTimeout(200)
  expect(await page.evaluate(() => (window as any).gone)).toBe(0)
  await expect(page.locator('.pli')).toHaveCount(1)
})

test.describe('hunt 5', () => {
  test.beforeEach(async ({ page }) => { await owner(page) })

  test('a comet can be given a share', async ({ page }) => {
    const comet = '~dasrul-nimpet-tarlyn-marfen--ricnex-sorsep-lanlev-dibwyt'
    await page.goto('/#/owner/sharing')
    await page.getByRole('button', { name: 'Share with a ship' }).click()
    const dlg = page.getByRole('dialog', { name: 'Share with a ship' })
    await dlg.getByLabel('Ship name').fill(comet)
    await dlg.getByRole('switch', { name: 'Movies' }).click()
    await dlg.getByRole('switch', { name: 'They may be a comet' }).click()
    await dlg.getByRole('button', { name: 'Save share' }).click()
    await expect(page.locator('.oc', { hasText: comet })).toBeVisible()
  })

  test('Tab stays inside an open dialog, both ways round', async ({ page }) => {
    await page.goto('/#/owner/libraries')
    await page.getByRole('button', { name: 'Add a library' }).click()
    await expect(page.getByRole('dialog', { name: 'Add a library' })).toBeVisible()
    const inside = () => page.evaluate(() => !!document.activeElement?.closest('[aria-modal]'))
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 15; i++) {
      await page.keyboard.press(key)
      expect(await inside()).toBe(true)
    }
  })

  test('Escape in the folder picker keeps the form, and an unreadable folder has a way out', async ({ page }) => {
    await page.route('**/api/admin/folders?path=%2Fmedia', r => json(r, { error: 'bad-request', message: 'That folder cannot be read.' }, 400))
    await page.goto('/#/owner/libraries')
    await page.getByRole('button', { name: 'Add a library' }).click()
    const form = page.getByRole('dialog', { name: 'Add a library' })
    await form.getByLabel('Name').fill('Home videos')
    await form.getByRole('button', { name: 'Add a folder' }).click()
    const pick = page.getByRole('dialog', { name: 'Choose a folder' })
    await pick.getByRole('button', { name: 'media', exact: true }).click()
    await expect(pick.getByRole('alert')).toBeVisible()
    await expect(pick.getByRole('button', { name: 'media', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(pick).toHaveCount(0)
    await expect(form.getByLabel('Name')).toHaveValue('Home videos')
  })

  test('a profile that was removed leads back to the chooser', async ({ page }) => {
    await page.goto('/#/')
    await expect(page.locator('.hero h1')).toBeVisible()
    await page.route('**/api/me', async r => { const b = await (await r.fetch()).json(); await json(r, { ...b, profile: null }) })
    await page.route('**/api/items/**', r => json(r, { error: 'profile', message: 'Choose a profile first.' }, 403))
    await page.evaluate(() => { location.hash = '#/i/' + encodeURIComponent('~fed:vesper') })
    await expect(page.getByRole('heading', { name: 'Who is watching?' })).toBeVisible()
  })

  test('a sign out that failed says so', async ({ page }) => {
    await page.route('**/api/logout', r => json(r, { error: 'x', message: 'Try again.' }, 500))
    await page.goto('/#/')
    await page.getByRole('button', { name: 'Profile' }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()

    await page.getByRole('dialog', { name: 'Sign out this device?' }).getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'You are still signed in' })).toBeVisible()
  })

  test('a show is marked watched before its page has loaded', async ({ page }) => {
    let slow = true
    await page.route('**/api/items/*harbor', async r => { if (slow) await new Promise(ok => setTimeout(ok, 1500)); await r.continue() })
    // the card from a list is what the page shows first
    await page.goto('/#/lib/' + encodeURIComponent('~fed:shows'))
    await page.locator('.grid .card', { hasText: 'Harbor Lights' }).click()
    await page.getByRole('button', { name: 'Mark watched' }).click({ timeout: 1200 })
    slow = false
    await expect.poll(async () => (await (await page.request.get('/api/items/~fed:harbor')).json()).unwatched).toBe(0)
  })
})

test.describe('hunt 7', () => {
  const H = { 'X-Kinora': '1' }
  test.beforeEach(async ({ page }) => { await owner(page) })

  test('a change from elsewhere shows after a save made here', async ({ page }) => {
    await page.goto('/#/owner/sharing')
    await page.getByRole('button', { name: 'Share with a ship' }).click()
    await page.getByLabel('Ship name').fill('~sampel-palnet')
    await page.getByRole('switch', { name: 'Every library' }).click()
    await page.getByRole('button', { name: 'Save share' }).click()
    await expect(page.getByRole('heading', { name: '~sampel-palnet' })).toBeVisible()
    await page.waitForTimeout(500)
    for (const ship of ['~dopzod', '~marzod']) {
      expect((await page.request.put('/api/admin/shares/' + ship, { headers: H, data: { limits: {} } })).ok()).toBe(true)
      await expect(page.getByRole('heading', { name: ship })).toBeVisible({ timeout: 3000 })
    }
  })

  test('a second share with the same ship is refused, not saved over the first', async ({ page }) => {
    await page.request.put('/api/admin/shares/~dopzod', { headers: H, data: { limits: { age: 12 } } })
    await page.goto('/#/owner/sharing')
    await expect(page.getByRole('heading', { name: '~dopzod' })).toBeVisible()
    await page.getByRole('button', { name: 'Share with a ship' }).click()
    await page.getByLabel('Ship name').fill('~dopzod')
    await expect(page.getByText('You already share with this ship.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save share' })).toBeDisabled()
  })

  test('Back on a remote closes the PIN pad, and a PIN that is new asks for itself', async ({ page }) => {
    // the list is from before the profile got its PIN
    await page.route('**/api/me', async r => {
      const me = await (await r.fetch()).json()
      await json(r, { ...me, profile: null, profiles: me.profiles.map((p: any) => ({ ...p, pin: false })) })
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'Juniper' }).click()
    const pad = page.getByRole('dialog', { name: 'PIN for Juniper' })
    await expect(pad).toBeVisible()
    const url = page.url()
    await pad.getByRole('button', { name: '1', exact: true }).dispatchEvent('keydown', { key: 'GoBack', bubbles: true, cancelable: true })
    await expect(pad).toHaveCount(0)
    expect(page.url()).toBe(url)
  })

  test('moves made while a save is on its way are all kept', async ({ page }) => {
    const refs = ['~fed:vesper', '~fed:harbors1e1', '~fed:harbors1e2']
    expect((await page.request.put('/api/lists/fast', { headers: H, data: { name: 'Fast', items: refs } })).ok()).toBe(true)
    await page.goto('/#/playlist/fast')
    const up = page.getByRole('button', { name: /^Move .* up$/ })
    const order = () => up.evaluateAll(l => l.map(e => (e as HTMLElement).dataset.fk!.slice(2)))
    await expect.poll(order).toEqual(refs)
    // the first save takes long, the second longer
    let n = 0
    await page.route('**/api/lists/fast', async r => { if (r.request().method() === 'PUT') await new Promise(ok => setTimeout(ok, 500 * ++n)); await r.continue() })
    await up.nth(2).click()
    await up.nth(1).click()
    const want = [refs[2], refs[0], refs[1]]
    expect(await order()).toEqual(want)
    for (let i = 0; i < 25; i++) { expect(await order()).toEqual(want); await page.waitForTimeout(100) }
    await page.reload()
    await expect.poll(order).toEqual(want)
  })
})

test.describe('hunt 9', () => {
  test.beforeEach(async ({ page }) => { await owner(page) })

  test('an episode outside its show says which show it is from', async ({ page }) => {
    const c = await (await page.request.get('/api/items/~fed:harbors1e2')).json()
    c.art.backdrop = c.art.thumb // from a `-fanart` picture beside the file
    await page.route('**/api/home', r => json(r, { rows: [{ id: 'next', title: 'Next up', kind: 'next', items: [c] }] }))
    await page.goto('/')
    await expect(page.locator('.card .cap small')).toHaveText('Harbor Lights \u00b7 S1 E2')
    await expect(page.locator('.hero .meta')).toContainText('Harbor Lights \u00b7 S1 E2')
  })

  test('the order button speaks of what is sorted', async ({ page }) => {
    for (const [sort, text] of [['title', 'A to Z'], ['added', 'Newest first'], ['duration', 'Shortest first']]) {
      await page.goto('/#/lib/' + encodeURIComponent('~fed:movies') + '?sort=' + sort)
      await expect(page.getByRole('button', { name: /^(Asc|Desc)ending/ })).toHaveText(text)
    }
  })
})

test.describe('hunts 21 and 22', () => {
  test.beforeEach(async ({ page }) => { await owner(page) })

  test('an item page follows a change made on another device', async ({ page }) => {
    await page.goto('/#/i/' + encodeURIComponent('~fed:vesper'))
    const b = page.locator('main button[aria-pressed]').filter({ hasText: /watchlist/i })
    const was = await b.getAttribute('aria-pressed')
    await b.click()
    await expect(b).toHaveAttribute('aria-pressed', was === 'true' ? 'false' : 'true')
    await page.waitForTimeout(500) // the save and the reload after it are over
    expect((await page.request.post('/api/later', { headers: { 'X-Kinora': '1' }, data: { ref: '~fed:vesper', on: was === 'true' } })).ok()).toBe(true)
    await expect(b).toHaveAttribute('aria-pressed', was!)
  })

  // 200 films, of which some can go or come
  const long = async (page: any) => {
    const { items: [c] } = await (await page.request.get('/api/items?sort=title&limit=1')).json()
    const all = Array.from({ length: 200 }, (_, i) => ({ ...c, ref: '~fed:long' + i, title: 'Long ' + i }))
    await page.route(/\/api\/items\?/, (r: any) => {
      const q = new URL(r.request().url()).searchParams, o = Number(q.get('offset')), n = Number(q.get('limit') ?? 60)
      return json(r, { total: all.length, items: all.slice(o, o + n), genres: [], years: [], collections: [] })
    })
    return all
  }
  const down = (page: any) => page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  const card = (page: any, i: number) => page.locator(`.grid [data-fk="~fed:long${i}"]`)

  for (const what of ['goes', 'comes']) test('a title that ' + what + ' leaves no hole in a long list', async ({ page }) => {
    const all = await long(page), left = all.map(c => c.ref)
    await page.goto('/#/all')
    await expect(card(page, 0)).toBeVisible()
    await expect.poll(async () => { await down(page); return card(page, 119).count() }).toBe(1)
    if (what === 'goes') { all.splice(3, 1); left.splice(3, 1) } else { all.unshift({ ...all[0], ref: '~fed:longnew', title: 'Long new' }); left.unshift('~fed:longnew') }
    // any change of a list makes the page read again
    await page.request.post('/api/later', { headers: { 'X-Kinora': '1' }, data: { ref: '~fed:vesper', on: true } })
    const refs = () => page.locator('.grid .card').evaluateAll((l: any[]) => l.map(e => e.dataset.fk))
    await expect.poll(async () => { await down(page); return refs() }).toEqual(left)
  })

  test('Back finds a title far down a long list', async ({ page }) => {
    await long(page)
    // the page goes to the top first, and the restore of the place comes after it
    await page.addInitScript(() => {
      const o: string[] = (window as any).__ord = []
      const top = window.scrollTo.bind(window)
      window.scrollTo = ((...a: any[]) => { o.push('top'); return (top as any)(...a) }) as any
      const into = Element.prototype.scrollIntoView
      Element.prototype.scrollIntoView = function (this: any, ...a: any[]) { if (this.dataset?.fk) o.push('into'); return (into as any).apply(this, a) }
    })
    await page.goto('/#/all')
    await expect(card(page, 0)).toBeVisible()
    await expect.poll(async () => { await down(page); return card(page, 150).count() }).toBe(1)
    await card(page, 150).focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#\/i\//)
    await expect(card(page, 150)).toHaveCount(0) // Back only counts once the list is gone
    await page.evaluate(() => { (window as any).__ord.length = 0 })
    await page.goBack()
    await expect(card(page, 150)).toBeInViewport()
    await expect.poll(() => page.evaluate(() => (window as any).__ord.filter((x: string, i: number, l: string[]) => x !== l[i + 1]).slice(0, 2))).toEqual(['top', 'into'])
  })

  test('saving one setting leaves what another device changed', async ({ page }) => {
    const set = (data: object) => page.request.put('/api/admin/settings', { headers: { 'X-Kinora': '1' }, data })
    await set({ cacheGiB: 30 })
    await page.goto('/#/owner/settings')
    const size = page.getByLabel('Cache size in GiB')
    await expect(size).toHaveValue('30')
    await page.goto('/#/owner/status')
    await expect(page.getByRole('heading', { name: 'Status' })).toBeVisible()
    await set({ cacheGiB: 70 })
    await page.goto('/#/owner/settings')
    await expect(size).toHaveValue('70')
    await page.getByRole('button', { name: 'Video encoder' }).click()
    await page.getByRole('menuitemradio').nth(1).click()
    await set({ cacheGiB: 80 })
    await page.getByRole('button', { name: 'Save settings' }).click()
    await expect(size).toHaveValue('80')
  })
})

test('a very long title without spaces stays on the page', async ({ page }) => {
  await owner(page)
  const long = 'Donaudampfschifffahrtsgesellschaft'.repeat(6)
  await page.route('**/api/items/*', async r => { const a = await r.fetch(); const b = await a.json(); await r.fulfill({ response: a, json: { ...b, title: long } }) })
  await page.goto('/#/i/' + encodeURIComponent('~fed:vesper'))
  const h = page.getByRole('heading', { level: 1 })
  await expect(h).toHaveText(long)
  expect(await h.evaluate(e => { const b = e.getBoundingClientRect(); return Math.max(b.right, b.left + e.scrollWidth) - innerWidth })).toBeLessThanOrEqual(0)
})

test.describe('look', () => {
  test.beforeEach(async ({ page }) => { await owner(page) })
  const phone = (page: any) => (page.viewportSize()?.width ?? 999) <= 700

  test('phone tab bars have 44 px targets, an opaque bar and a readable ship name', async ({ page }) => {
    test.skip(!phone(page))
    await page.goto('/#/')
    await expect(page.locator('.top nav a').first()).toBeVisible()
    const nav = await page.evaluate(() => ({
      h: [...document.querySelectorAll('.top nav a')].map(a => a.getBoundingClientRect().height),
      bg: getComputedStyle(document.querySelector('.top nav')!).backgroundColor,
    }))
    for (const h of nav.h) expect(h).toBeGreaterThanOrEqual(44)
    expect(nav.bg).toBe('rgb(16, 17, 26)')
    await page.goto('/#/owner/libraries')
    await expect(page.locator('.osub a').first()).toBeVisible()
    const o = await page.evaluate(() => [...document.querySelectorAll('.osub a')].map(a => a.getBoundingClientRect().height))
    for (const h of o) expect(h).toBeGreaterThanOrEqual(44)
  })

  test('the ship name in the nav is not dimmed', async ({ page }) => {
    await page.goto('/#/')
    await expect(page.locator('.top nav a').first()).toBeVisible()
    const op = await page.evaluate(() => {
      const s = document.createElement('small'); document.querySelector('.top nav')!.append(s)
      return getComputedStyle(s).opacity
    })
    expect(op).toBe('1')
  })

  test('text fields show a focus ring', async ({ page }) => {
    await page.goto('/#/search')
    await page.locator('input[type=search]').focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    // one ring, around the whole box
    const ring = (s: string) => page.locator(s).evaluate(e => getComputedStyle(e).outlineStyle)
    expect(await ring('.searchbox')).toBe('solid')
    expect(await ring('.searchbox input')).toBe('none')
  })

  test('reduced motion stops the avatar zoom and the switch slide', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/#/owner/libraries')
    await expect(page.locator('.osub a').first()).toBeVisible()
    const t = await page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<button class="profile"><span class="avatar"></span></button><button class="switch"><i></i></button>')
      const d = (e: Element, p = '') => parseFloat(getComputedStyle(e, p).transitionDuration)
      return [d(document.querySelector('.profile .avatar')!), d(document.querySelector('.switch i')!), d(document.querySelector('.switch i')!, '::after')]
    })
    expect(t).toEqual([0, 0, 0])
  })

  test('sheets use the dynamic viewport height', async ({ page }) => {
    await page.goto('/#/owner/libraries')
    await expect(page.locator('.osub a').first()).toBeVisible()
    const css = await page.evaluate(() => [...document.styleSheets].flatMap(s => [...s.cssRules]).map(r => r.cssText).join('\n'))
    expect(css).toMatch(/\.dialog\s*\{[^}]*dvh/)
    expect(css).toMatch(/\.dialog\.sheet\s*\{[^}]*dvh/)
  })
})

test('a movie library counts titles, not artists', async ({ page }) => {
  await owner(page)
  await page.goto('/#/lib/' + encodeURIComponent('~fed:movies'))
  await expect(page.locator('.head .muted')).toHaveText(/^\d+ titles?$/)
  await page.goto('/#/all')
  await expect(page.locator('.head .muted')).toHaveText(/^\d+ titles?$/)
})

test('[F6] the profile picker shows the profiles as they are now', async ({ page }) => {
  await owner(page)
  await page.goto('/#/')
  await expect(page.locator('.hero h1')).toBeVisible()
  const me = await (await page.request.get('/api/me')).json()
  await page.route('**/api/me', r => json(r, { ...me, profiles: [...me.profiles, { id: 'new', name: 'Newcomer', color: '#336699', pin: false, owner: false }] }))
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitem', { name: 'Switch profile' }).click()
  await expect(page.getByRole('button', { name: 'Newcomer' })).toBeVisible()
})

test('[U64] a lost connection is not blamed on the ship', async ({ page }) => {
  await page.route('**/api/me', r => r.abort())
  await page.goto('/#/')
  await expect(page.getByRole('heading', { name: 'Cannot reach Kinora' })).toBeVisible()
  await expect(page.getByText('The ship is not answering')).toHaveCount(0)
})

// The ship app is a build of its own (SHIP is fixed then), so this reads the source.
test('[F22, U68, F10] the ship app leaves out what needs the gateway', () => {
  const app = readFileSync(new URL('../src/app.tsx', import.meta.url), 'utf8')
  for (const line of app.split('\n').filter(l => /label: '(Sign out|Switch profile)'/.test(l))) expect(line).toContain('SHIP')
  expect(app).toMatch(/libs\?\.filter\(l => !\(SHIP && l\.kind === 'music'\)\)/)
})

test('[U30] the profile menu closes when Tab leaves it', async ({ page }) => {
  await owner(page)
  await page.goto('/#/')
  await page.getByRole('button', { name: 'Profile' }).click()
  const menu = page.getByRole('menu', { name: 'Profile' })
  await expect(menu).toBeVisible()
  await expect(page.locator('.menu button').first()).toBeFocused() // the menu takes focus when it opens
  await page.locator('.menu button', { hasText: 'Sign out' }).focus()
  await page.keyboard.press('Tab')
  await expect(menu).toHaveCount(0)
})

test('[U58] the profile menu has plain items and Home and End keys', async ({ page }) => {
  await owner(page)
  await page.goto('/#/')
  await page.getByRole('button', { name: 'Profile' }).click()
  await expect(page.getByRole('menuitemradio')).toHaveCount(0)
  const items = page.getByRole('menuitem')
  await expect(items.first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(items.last()).toBeFocused()
  await page.keyboard.press('Home')
  await expect(items.first()).toBeFocused()
})

test('[U10] a menu stays on the screen', async ({ page }) => {
  await owner(page)
  await page.goto('/#/lib/' + encodeURIComponent('~fed:movies'))
  const w = page.viewportSize()!.width
  await page.getByRole('button', { name: 'Genre' }).click()
  await expect(page.getByRole('menu', { name: 'Genre' })).toBeVisible()
  const b = await page.getByRole('menu', { name: 'Genre' }).boundingBox()
  expect(b!.x).toBeGreaterThanOrEqual(0)
  expect(b!.x + b!.width).toBeLessThanOrEqual(w)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  // the player menus sit at the other edge
  await page.goto(play('~fed:vesper', '?at=0'))
  await page.mouse.move(200, 200); await page.mouse.move(220, 210)
  let seen = 0
  await expect(page.getByRole('button', { name: /^(Subtitles|Audio)$/ }).first()).toBeVisible()
  for (const name of ['Subtitles', 'Audio']) {
    const t = page.getByRole('button', { name, exact: true })
    if (!await t.count()) continue
    await t.click(); seen++
    const m = await page.getByRole('menu', { name }).boundingBox()
    expect(m!.x).toBeGreaterThanOrEqual(0)
    expect(m!.x + m!.width).toBeLessThanOrEqual(w)
    await page.keyboard.press('Escape')
  }
  expect(seen).toBeGreaterThan(0)
})

test('[U33] a title card is not read twice and a count has a unit', async ({ page }) => {
  await owner(page)
  await page.goto('/#/lib/' + encodeURIComponent('~fed:movies'))
  await expect(page.locator('.grid .card .tc').first()).toBeVisible()
  expect(await page.locator('.grid .card .tc').first().evaluate(e => e.closest('[aria-hidden]') !== null)).toBe(true)
  await page.goto('/#/lib/' + encodeURIComponent('~fed:shows'))
  await expect(page.locator('.card .count').first()).toHaveText(/\d+\s*unwatched/)
})

test('[U59] a cast link does not read the initial', async ({ page }) => {
  await owner(page)
  await page.goto('/#/i/' + encodeURIComponent('~fed:harbor'))
  await expect(page.locator('a.person').first()).toBeVisible()
  expect(await page.locator('a.person .avatar').first().getAttribute('aria-hidden')).toBe('true')
})

test('[F35] a profile name that starts with an emoji gives the whole emoji', async ({ page }) => {
  await owner(page)
  const me = await (await page.request.get('/api/me')).json()
  await page.route('**/api/me', r => json(r, { ...me, profiles: me.profiles.map((p: any) => ({ ...p, name: '\u{1F3AC} ' + p.name })) }))
  await page.goto('/#/')
  await expect(page.locator('.who .avatar')).toHaveText('\u{1F3AC}')
})

test('[F35] a flag or a family is one whole avatar character', async ({ page }) => {
  await owner(page)
  const me = await (await page.request.get('/api/me')).json()
  for (const c of ['\u{1F1FA}\u{1F1F8}', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}']) {
    await page.route('**/api/me', r => json(r, { ...me, profiles: me.profiles.map((p: any) => ({ ...p, name: c + ' ' + p.name })) }))
    await page.goto('/#/')
    await page.reload()
    await expect(page.locator('.who .avatar')).toHaveText(c)
    await page.unroute('**/api/me')
  }
})

test('[U19] a late invitation moves nothing on the page', async ({ page, mock }) => {
  await owner(page)
  await page.goto('/#/')
  await expect(page.locator('.hero h1')).toBeVisible()
  const top = () => page.evaluate(() => [document.querySelector('main')!.getBoundingClientRect().top, document.querySelector('.hero')!.getBoundingClientRect().top])
  await expect.poll(() => page.evaluate(() => document.querySelector('main')!.getAnimations({ subtree: true }).filter(a => a.effect!.getComputedTiming().iterations === 1 && a.playState === 'running').length)).toBe(0) // the page rises when it opens
  const before = await top()
  await page.request.post(mock.url + '/mock/room', { data: { host: '~pel', ref: '~fed:salt' } })
  await expect(page.getByRole('region', { name: 'Invitations to watch together' })).toBeVisible()
  const after = await top()
  after.forEach((y, i) => expect(Math.abs(y - before[i])).toBeLessThan(2))
})

test('[U5] an empty Home gives the owner a way to add a library', async ({ page }) => {
  await owner(page)
  await page.route('**/api/home', r => json(r, { rows: [] }))
  await page.goto('/#/')
  await page.getByRole('link', { name: 'Add a library' }).click()
  await expect(page).toHaveURL(/#\/owner\/libraries$/)
})

// The sum of the layout shifts of a page, from the first script on.
const watchShifts = (page: any) => page.addInitScript(() => {
  ;(window as any).__cls = 0
  new PerformanceObserver(l => { for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) (window as any).__cls += e.value }).observe({ type: 'layout-shift', buffered: true })
})
const shifts = (page: any) => page.evaluate(() => new Promise<number>(ok => setTimeout(() => ok((window as any).__cls), 400)))

test('[U20, S3] a Home without a backdrop does not jump when it loads', async ({ page }) => {
  await owner(page)
  await page.route('**/api/home', async r => {
    const a = await r.fetch(), b = await a.json()
    await new Promise(ok => setTimeout(ok, 700))
    await r.fulfill({ response: a, json: { rows: b.rows.map((row: any) => ({ ...row, items: row.items.map((c: any) => ({ ...c, art: { ...c.art, backdrop: undefined } })) })) } })
  })
  await watchShifts(page)
  await page.goto('/#/')
  await expect(page.locator('.row h2:not(.sk)').first()).toBeVisible()
  await page.reload() // the second visit knows that this Home has no hero
  await expect(page.locator('.row h2:not(.sk)').first()).toBeVisible()
  expect(await shifts(page)).toBeLessThan(0.02)
})

for (const [what, hash, sk, ready, box] of [['library', '/#/all', '.grid .sk-card', '.grid .card', '.grid'], ['title page', '/#/i/' + encodeURIComponent('~fed:lantern'), '.info .sk-line', '.info h1', '.info']])
  test(`[U22] the skeleton of a ${what} is the size of the page`, async ({ page }) => {
    test.skip(what === 'title page' && page.viewportSize()!.width <= 700, 'a phone has no poster')
    await owner(page)
    await page.route(/\/api\/items(\/|\?)/, async r => { await new Promise(ok => setTimeout(ok, 800)); await r.fallback() })
    await page.goto(hash)
    await expect(page.locator(sk).first()).toBeVisible()
    await page.waitForTimeout(450) // the page rises for .35 s
    const a = (await page.locator(box).first().boundingBox())!
    await expect(page.locator(ready).first()).toBeVisible()
    const b = (await page.locator(box).first().boundingBox())!
    expect(Math.abs(b.y - a.y)).toBeLessThan(2)
    if (what === 'title page') expect(Math.abs(b.height - a.height)).toBeLessThan(2)
  })

test('[U21] an episode opened from a card keeps its layout when the show art arrives', async ({ page }) => {
  await owner(page)
  await page.route('**/api/home*', async r => {
    const a = await r.fetch(), b = await a.json()
    await r.fulfill({ response: a, json: { rows: b.rows.map((row: any) => ({ ...row, items: row.items.map((c: any) => ({ ...c, art: { thumb: c.art?.thumb } })) })) } })
  })
  await page.route('**/api/items/*', async r => { await new Promise(ok => setTimeout(ok, 1200)); await r.fallback() })
  await page.goto('/#/')
  await page.locator('.row:has(h2:text("Up next")) .card').first().click()
  const item = page.locator('section.item')
  await expect(item).toBeVisible()
  // read at once: a negated expect would poll until the answer comes
  expect(await item.getAttribute('class')).not.toMatch(/plain/)
  await expect(page.locator('.crumbs')).toBeVisible()
  await expect(item).not.toHaveClass(/plain/)
})

test('[U21] a season opened from a card keeps its layout when the show art arrives', async ({ page }) => {
  await owner(page)
  await page.route('**/api/items/*', async r => {
    const a = await r.fetch(), b = await a.json()
    if (b.kind === 'season') await new Promise(ok => setTimeout(ok, 1200))
    await r.fulfill({ response: a, json: b.kind === 'show' ? { ...b, children: b.children.map((c: any) => ({ ...c, art: {} })) } : b })
  })
  await page.goto('/#/i/' + encodeURIComponent('~fed:harbor'))
  await page.locator('.row:has(h2:text("Seasons")) .card').first().click()
  const item = page.locator('section.item')
  await expect(item).toBeVisible()
  expect(await item.getAttribute('class')).not.toMatch(/plain/)
  await expect(page.locator('.crumbs')).toBeVisible()
})

test('[U32] a page has its own title and a skip link', async ({ page }) => {
  await owner(page)
  await page.goto('/#/all')
  await expect(page.locator('main h1')).toHaveText('All titles')
  await expect.poll(() => page.title()).toBe('All titles - Kinora')
  await page.goto('/#/i/' + encodeURIComponent('~fed:lantern'))
  await expect.poll(() => page.title()).not.toBe('All titles - Kinora')
  await expect.poll(() => page.title()).toMatch(/ - Kinora$/)
  await page.reload() // a new page has the focus in main already, a first load has not
  await expect(page.locator('main h1')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Skip to content' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('#main')).toBeFocused()
})

test('[U32] a new page takes the focus, and the arrows still scroll it', async ({ page }) => {
  await owner(page)
  await page.goto('/#/')
  await expect(page.locator('.card').first()).toBeVisible()
  await page.locator('.top nav').getByRole('link', { name: 'Movies' }).click()
  await expect(page.locator('#main')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('#main')).toBeFocused()
  // a dialog goes with its page, and the focus goes to the new page and not to nothing
  await page.goto('/#/owner/libraries')
  await page.getByRole('button', { name: 'Add a library' }).click()
  await expect(page.locator('[aria-modal]')).toBeVisible()
  await page.evaluate(() => { location.hash = '#/search' })
  await expect(page.locator('[aria-modal]')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('#main'))).toBe(true)
})

test('[U67] one save reads the lists again once', async ({ page }) => {
  await owner(page)
  await page.goto('/#/i/' + encodeURIComponent('~fed:lantern'))
  const b = page.getByRole('button', { name: /watchlist/i })
  await expect(b).toBeVisible()
  const gets: string[] = []
  page.on('request', r => { if (r.method() === 'GET' && /\/api\/(items\/|libraries|rooms)/.test(r.url())) gets.push(new URL(r.url()).pathname) })
  await b.click()
  await page.waitForTimeout(1200)
  expect(gets.filter(p => p.startsWith('/api/items/'))).toHaveLength(1)
  expect(gets.filter(p => p === '/api/libraries')).toHaveLength(1)
})

test('[U20] the Search link stays where it is when the library tabs arrive', async ({ page }) => {
  await owner(page)
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  await page.route('**/api/libraries', async r => { await gate; await r.continue() })
  await page.goto('/#/search')
  const search = page.locator('.top nav a[aria-label="Search"]')
  await expect(search).toBeVisible()
  const before = await search.boundingBox()
  expect(await page.locator('.top nav a').count()).toBe(3) // Home, Folders and Search
  release()
  await expect.poll(() => page.locator('.top nav a').count()).toBeGreaterThan(2)
  const after = await search.boundingBox()
  expect(after!.x).toBeCloseTo(before!.x, 0)
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2) // the bar of a phone may grow by a line of small type
})

test('[U67] Home asks for the rooms once at load', async ({ page }) => {
  await owner(page)
  let n = 0
  page.on('request', r => { if (r.method() === 'GET' && new URL(r.url()).pathname === '/api/rooms') n++ })
  await page.goto('/#/')
  await expect(page.locator('.card').first()).toBeVisible()
  await page.waitForTimeout(1500)
  expect(n).toBe(1)
})

test.describe('[U53] the layout item', () => {
  test('is in the profile menu of a browser', async ({ page }) => {
    await owner(page)
    await page.goto('/#/')
    await page.locator('.who .trigger').click()
    await expect(page.getByRole('menuitem', { name: /^TV layout/ })).toBeVisible()
  })
  test.describe('on a TV user agent', () => {
    test.use({ userAgent: 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) AppleWebKit/537.36 Chrome/94 TV Safari/537.36' })
    test('is not in the menu', async ({ page }) => {
      await owner(page)
      await page.goto('/#/')
      await page.locator('.who .trigger').click()
      await expect(page.getByRole('menuitem', { name: 'Watchlist' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: /^TV layout/ })).toHaveCount(0)
    })
    test('is in the menu when the layout was saved as normal', async ({ page }) => {
      await owner(page)
      await page.addInitScript(() => localStorage.setItem('kinora.layout', 'normal'))
      await page.goto('/#/')
      await page.locator('.who .trigger').click()
      await expect(page.getByRole('menuitem', { name: /^TV layout/ })).toBeVisible()
    })
  })
})

test.describe('[U6] an empty Home', () => {
  const empty = async (page: any, friends: unknown[]) => {
    await page.route('**/api/home', (r: any) => json(r, { rows: [] }))
    await page.route('**/api/admin/friends', (r: any) => json(r, friends))
  }
  test('of an owner with an invitation links to Sharing', async ({ page }) => {
    await owner(page)
    await empty(page, [{ ship: '~pel', state: 'invited', libraries: 1, items: 3, downloads: false, height: null, since: 0 }])
    await page.goto('/#/')
    await expect(page.getByText('~pel has shared films with you')).toBeVisible()
    await page.getByRole('link', { name: 'Open Sharing' }).click()
    await expect(page).toHaveURL(/#\/owner\/sharing/)
  })
  test('of an owner without one tells to add a library', async ({ page }) => {
    await owner(page)
    await empty(page, [{ ship: '~pel', state: 'live', libraries: 1, items: 3, downloads: false, height: null, since: 0 }])
    await page.goto('/#/')
    await expect(page.getByRole('link', { name: 'Add a library' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open Sharing' })).toHaveCount(0)
  })
  test('of another profile does not tell to add a library', async ({ page }) => {
    await owner(page, 'guest')
    await empty(page, [])
    await page.goto('/#/')
    await expect(page.getByRole('heading', { name: 'Nothing to watch yet' })).toBeVisible()
    await expect(page.locator('main')).not.toContainText('library')
    await expect(page.locator('main')).toContainText('Ask the owner')
  })
})

test('a browser that blocks its storage still shows the app', async ({ page }) => {
  await page.addInitScript(() => {
    for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('blocked', 'SecurityError') } })
  })
  await owner(page)
  await page.goto('/#/')
  await expect(page.locator('.hero h1')).toBeVisible()
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitem', { name: /TV layout/ }).click()
  await expect(page.locator('html')).toHaveAttribute('data-tv', '')
})

test('invitations do not cover the last row of a page', async ({ page, mock }) => {
  await owner(page)
  for (const host of ['~fed', '~pel', '~bus']) await page.request.post(mock.url + '/mock/room', { data: { host, ref: '~fed:lantern', open: true } })
  await page.goto('/#/watchlist') // any page
  await page.goto('/#/all')
  await expect(page.locator('.invite')).toHaveCount(3)
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await expect(async () => {
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    const last = (await page.locator('.grid .card').last().boundingBox())!, top = (await page.locator('.invites').boundingBox())!.y
    expect(last.y + last.height).toBeLessThanOrEqual(top)
  }).toPass({ timeout: 8000 })
})

test('a title without a space does not make a page wider than the screen', async ({ page }) => {
  await owner(page)
  const name = 'x'.repeat(120)
  await page.route('**/api/history*', async r => { const res = await r.fetch(), b = await res.json(); b.forEach((c: any) => { c.item.title = name; if (c.item.show) c.item.show = name }); return r.fulfill({ response: res, json: b }) })
  await page.route('**/api/home', async r => { const res = await r.fetch(), b = await res.json(); b.rows.forEach((x: any) => { x.title = name }); return r.fulfill({ response: res, json: b }) })
  for (const at of ['/#/', '/#/history']) {
    await page.goto(at)
    await expect(page.getByText(name).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth), at).toBeLessThanOrEqual(page.viewportSize()!.width)
  }
})

test('the glow behind a page is painted at its top only', async ({ page }) => {
  await owner(page)
  await page.goto('/#/')
  // Without a size, every tile of a long page computes it, which made taps slow on a TV.
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundSize)).toMatch(/^100% \d+(\.\d+)?px,/)
})

test('posters of a result that went do not hold up the next search', async ({ page }) => {
  await owner(page)
  await page.route('**/api/art/**', () => {}) // a poster that is still on its way
  const open = new Set<string>()
  page.on('request', r => { if (r.url().includes('/api/art/')) open.add(r.url()) })
  page.on('requestfailed', r => open.delete(r.url()))
  await page.goto('/#/search?q=the')
  await expect.poll(() => open.size).toBeGreaterThan(1)
  await page.locator('input[type=search]').fill('zzzz')
  await expect(page.getByText('Nothing found for')).toBeVisible()
  await expect.poll(() => open.size).toBe(0)
})
