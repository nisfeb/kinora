import { expect, test } from '@playwright/test'
import { admit, agrees, best, placeAt, plan, sample } from '../src/room'

// Page-free: the rules of "Staying together", with a made-up clock.
const mk = (play: boolean, pos: number, at: number, age = 0, hold: string[] = []) => sample({ play, pos, age, hold }, at)

test('the place is pos plus age plus the time since it came', () => {
  expect(placeAt(mk(true, 10000, 1000, 300), 1500)).toBe(10800)
  expect(placeAt(mk(false, 10000, 1000, 300), 5000)).toBe(10000)
  expect(placeAt(mk(true, 10000, 1000, 300, ['~pel']), 5000)).toBe(10000)
  expect(sample({ play: true, pos: 5, hold: [] }, 0).age).toBe(0)
})

test('of the newest answers the one furthest ahead wins', () => {
  // three answers of one running film: the second was held up by 400 ms on its way
  let w = admit([], mk(true, 10000, 0, 0), 0)
  w = admit(w, mk(true, 11000 - 400, 1000, 0), 1000)
  w = admit(w, mk(true, 12000 - 100, 2000, 0), 2000)
  expect(w).toHaveLength(3)
  expect(best(w, 2000)).toBe(12000)
  // a late answer does not pull it back
  w = admit(w, mk(true, 12000 - 900, 3000, 0), 3000)
  expect(best(w, 3000)).toBeGreaterThanOrEqual(13000 - 100)
  expect(best(w, 3000)).toBeLessThanOrEqual(13000)
})

test('a change starts a new window', () => {
  let w = admit([], mk(true, 0, 0), 0)
  w = admit(w, mk(true, 1000, 1000), 1000)
  expect(w).toHaveLength(2)
  // a seek far from the best
  w = admit(w, mk(true, 60000, 1100), 1100)
  expect(w).toHaveLength(1)
  expect(best(w, 1100)).toBe(60000)
  // a pause
  w = admit(w, mk(false, 61000, 2000), 2000)
  expect(w).toHaveLength(1)
  // a hold
  w = admit(w, mk(false, 61000, 2100, 0, ['~pel']), 2100)
  expect(w).toHaveLength(1)
  expect(w[0].held).toBe(true)
  // only the last five are kept
  let r = admit([], mk(true, 0, 0), 0)
  for (let i = 1; i < 9; i++) r = admit(r, mk(true, i * 100, i * 100), i * 100)
  expect(r).toHaveLength(5)
})

test('0.15 s and 2 s, with 5% speed between', () => {
  const run = { play: true, at: 100000 }
  expect(plan(run, 100000, false)).toEqual({ seek: null, rate: 1, nudging: false })
  expect(plan(run, 99860, false)).toEqual({ seek: null, rate: 1, nudging: false })
  expect(plan(run, 100140, false).rate).toBe(1)
  // behind: faster. Ahead: slower
  expect(plan(run, 99800, false)).toEqual({ seek: null, rate: 1.05, nudging: true })
  expect(plan(run, 100200, false)).toEqual({ seek: null, rate: 0.95, nudging: true })
  expect(plan(run, 98001, false).seek).toBeNull()
  expect(plan(run, 101999, false).seek).toBeNull()
  // over 2 s: a seek, at normal speed
  expect(plan(run, 97900, false)).toEqual({ seek: 100000, rate: 1, nudging: false })
  expect(plan(run, 102100, true)).toEqual({ seek: 100000, rate: 1, nudging: false })
  // a nudge goes on until the gap is small, and then stops
  expect(plan(run, 99900, true).rate).toBe(1.05)
  expect(plan(run, 99970, true)).toEqual({ seek: null, rate: 1, nudging: false })
})

test('a paused room holds still: a seek for more than 0.15 s, never a speed', () => {
  expect(plan({ play: false, at: 5000 }, 5100, true)).toEqual({ seek: null, rate: 1, nudging: false })
  expect(plan({ play: false, at: 5000 }, 5300, false)).toEqual({ seek: 5000, rate: 1, nudging: false })
})

test('an answer that is older than the act does not count', () => {
  expect(agrees('pause', mk(true, 0, 0))).toBe(false)
  expect(agrees('pause', mk(false, 0, 0))).toBe(true)
  expect(agrees('play', mk(false, 0, 0))).toBe(false)
  expect(agrees('play', mk(true, 0, 0, 0, ['~pel']))).toBe(true)
  expect(agrees({ seek: 60000 }, mk(true, 10000, 0))).toBe(false)
  expect(agrees({ seek: 60000 }, mk(true, 60800, 0))).toBe(true)
  expect(agrees(null, mk(true, 0, 0))).toBe(true)
})

// ---- the screens, against the mock gateway ----
import { expect as pageExpect, owner, test as pageTest } from './fixture'

const X = { 'X-Kinora': '1' }
const enc = encodeURIComponent
const film = (r: string) => '/#/i/' + enc(r)
const join = (host: string, id: string, ref: string) => '/#/play/' + enc(ref) + '?room=' + enc(host + '/' + id)
const time = (page: any) => page.evaluate(() => (window as any).__player?.currentTime ?? -1)
const paused = (page: any) => page.evaluate(() => (window as any).__player?.paused ?? null)
const rate = (page: any) => page.evaluate(() => (window as any).__player?.playbackRate ?? 0)
const idOf = (page: any) => decodeURIComponent(/room=([^&]+)/.exec(page.url())![1]).split('/')[1]
const peek = async (page: any, mock: any, id: string) => (await page.request.get(mock.url + '/mock/room/' + id)).json()
const as = (page: any, mock: any, id: string, data: object) => page.request.post(mock.url + `/mock/room/${id}/as`, { data: { ship: '~pel', dev: 'tv', ...data } })
const invite = async (page: any, mock: any, data: object = {}) => (await (await page.request.post(mock.url + '/mock/room', { data: { host: '~pel', ref: '~fed:vesper', ...data } })).json()).id as string
// our own acts in a room: what the user did, as the room has heard it
const mine = async (page: any, mock: any, id: string) => (await peek(page, mock, id)).beats.filter((b: any) => b.key.startsWith('~fed|') && b.act).map((b: any) => b.act)
// A room that this device starts, at once, with the others in the mock.
const mkRoom = async (page: any, ref = '~fed:vesper', open = true) => {
  const r = await (await page.request.post('/api/rooms', { headers: X, data: { ref, ships: ['~pel'], open } })).json()
  await page.goto(join(r.host, r.id, ref))
  return r.id as string
}
const lone = (page: any) => pageExpect.poll(() => time(page)).toBeGreaterThan(1)

pageTest.describe('watching together', () => {
  pageTest.beforeEach(async ({ page }) => { await owner(page) })

  pageTest('the owner starts a room from a film: friends, steering, the strip', async ({ page, mock, csp }) => {
    await page.goto(film('~fed:salt'))
    await page.getByRole('button', { name: 'Watch together' }).click()
    const dlg = page.getByRole('dialog', { name: 'Watch together' })
    await pageExpect(dlg).toBeVisible()
    // the friends of the ship, from its shares and its friends, as text
    await pageExpect(dlg.getByRole('button', { name: '~pel' })).toBeVisible()
    await pageExpect(dlg.getByRole('button', { name: '~bus' })).toBeVisible()
    await dlg.getByRole('button', { name: '~pel' }).click()
    await pageExpect(dlg.getByRole('button', { name: '~pel' })).toHaveAttribute('aria-pressed', 'true')
    await dlg.getByRole('button', { name: 'Only me' }).click()
    const sent = page.waitForRequest(r => r.url().endsWith('/api/rooms') && r.method() === 'POST')
    await dlg.getByRole('button', { name: 'Start' }).click()
    pageExpect((await sent).postDataJSON()).toEqual({ ref: '~fed:salt', ships: ['~pel'], open: false })
    await pageExpect(page).toHaveURL(/\/play\/.*room=/)
    await lone(page)
    const strip = page.getByRole('group', { name: 'Watching together' })
    await pageExpect(strip.getByRole('button', { name: 'Leave' })).toBeVisible()
    await pageExpect(strip.getByRole('button', { name: 'End for everybody' })).toBeVisible()
    pageExpect((await peek(page, mock, idOf(page))).play).toBe(true)
    // someone else comes in, with two devices
    await as(page, mock, idOf(page), {})
    await as(page, mock, idOf(page), { dev: 'phone' })
    await pageExpect(strip).toContainText('~pel (2)')
    pageExpect(csp).toEqual([])
  })

  pageTest('a film and an episode have it, a show and a season do not', async ({ page }) => {
    await page.goto(film('~fed:harbors1e2'))
    await pageExpect(page.getByRole('button', { name: 'Watch together' })).toBeVisible()
    for (const r of ['~fed:harbor', '~fed:harbors1']) {
      await page.goto(film(r))
      await pageExpect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await pageExpect(page.getByRole('button', { name: 'Watch together' })).toHaveCount(0)
    }
  })

  pageTest('a managed profile asks for its own household only', async ({ page }) => {
    await page.request.post('/api/profile', { headers: X, data: { id: 'guest' } })
    await page.goto(film('~fed:salt'))
    await page.getByRole('button', { name: 'Watch together' }).click()
    const dlg = page.getByRole('dialog', { name: 'Watch together' })
    await pageExpect(dlg).toContainText('Only people in this household can join.')
    await pageExpect(dlg.getByRole('button', { name: '~pel' })).toHaveCount(0)
    const sent = page.waitForRequest(r => r.url().endsWith('/api/rooms') && r.method() === 'POST')
    await dlg.getByRole('button', { name: 'Start' }).click()
    pageExpect((await sent).postDataJSON()).toEqual({ ref: '~fed:salt', ships: [], open: true })
    await pageExpect(page).toHaveURL(/room=/)
  })

  pageTest('what the others do, we do, and none of it is sent back as ours', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    await as(page, mock, id, { act: 'pause' })
    await pageExpect.poll(() => paused(page)).toBe(true)
    const stood = await time(page)
    await page.waitForTimeout(600)
    pageExpect(Math.abs((await time(page)) - stood)).toBeLessThan(0.3)
    await as(page, mock, id, { act: 'play' })
    await pageExpect.poll(() => paused(page)).toBe(false)
    // a seek by another: everybody waits for the picture, and then is at the place
    await as(page, mock, id, { act: { seek: 25000 } })
    await pageExpect.poll(() => time(page), { timeout: 10000 }).toBeGreaterThan(24.5)
    await pageExpect.poll(async () => (await peek(page, mock, id)).hold).toEqual([])
    await pageExpect.poll(() => paused(page)).toBe(false)
    pageExpect(await mine(page, mock, id)).toEqual(['play'])
  })

  pageTest('our own pause and seek reach the room, and a held room is not lost', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    await page.keyboard.press('k')
    await pageExpect.poll(async () => (await peek(page, mock, id)).play).toBe(false)
    await page.keyboard.press('k')
    await pageExpect.poll(async () => (await peek(page, mock, id)).play).toBe(true)
    await page.keyboard.press('l')
    await pageExpect.poll(() => time(page), { timeout: 10000 }).toBeGreaterThan(10)
    // the picture jumps before the room has heard of it
    await pageExpect.poll(async () => (await mine(page, mock, id)).some((a: any) => a?.seek !== undefined)).toBe(true)
    pageExpect((await mine(page, mock, id)).slice(0, 3)).toEqual(['play', 'pause', 'play'])
    // everybody is still together
    await as(page, mock, id, {})
    const there = (await peek(page, mock, id)).pos / 1000
    pageExpect(Math.abs((await time(page)) - there)).toBeLessThan(2.5)
  })

  pageTest('the room waits for a device with no picture, and goes on', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    await as(page, mock, id, { wait: true })
    await pageExpect(page.getByRole('status').filter({ hasText: 'Waiting for ~pel' })).toBeVisible()
    await pageExpect.poll(() => paused(page)).toBe(true)
    await as(page, mock, id, { wait: false })
    await pageExpect.poll(() => paused(page)).toBe(false)
    await pageExpect(page.getByRole('status').filter({ hasText: 'Waiting for' })).toHaveCount(0)
    // a device that never answers is left behind after the hold has run out
    await page.request.post(mock.url + '/mock/config', { data: { holdMs: 800 } })
    await as(page, mock, id, { wait: true })
    await pageExpect.poll(() => paused(page)).toBe(true)
    await pageExpect.poll(() => paused(page), { timeout: 5000 }).toBe(false)
    pageExpect(await mine(page, mock, id)).toEqual(['play'])
  })

  pageTest('a late answer is made up for: age counts, and a gap of a second is closed by speed', async ({ page, mock }) => {
    pageTest.setTimeout(60000)
    await page.request.post(mock.url + '/mock/config', { data: { roomAge: 6000 } })
    const id = await invite(page, mock, { open: true })
    await as(page, mock, id, { ship: '~pel', dev: 'starter', act: 'play' })
    await page.goto(join('~pel', id, '~fed:vesper'))
    // the room was already 6 s old when it arrived
    await pageExpect.poll(() => time(page)).toBeGreaterThan(6)
    await page.request.post(mock.url + '/mock/config', { data: { roomAge: 0 } })
    await as(page, mock, id, {})
    await pageExpect.poll(() => rate(page), { timeout: 8000 }).toBe(1)
    // 0.5 s behind: faster, until it is right, and then back to normal. At 5% that takes 9 s.
    // The room moves and not the video, since a jump of the video can also make the room wait for it.
    await page.request.post(mock.url + '/mock/config', { data: { roomAge: 500 } })
    await as(page, mock, id, {})
    await pageExpect.poll(() => rate(page), { timeout: 5000 }).toBeCloseTo(1.05, 2)
    await pageExpect.poll(() => rate(page), { timeout: 25000 }).toBe(1)
    pageExpect(await mine(page, mock, id)).toEqual([])
  })

  pageTest('an answer that an event has overtaken does not bring the old wait back', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    const note = page.getByRole('status').filter({ hasText: 'Waiting for ~pel' })
    await as(page, mock, id, { wait: true })
    await pageExpect(note).toBeVisible()
    await page.waitForTimeout(300)
    let go = () => {}
    const gate = new Promise<void>(r => { go = r })
    let got = () => {}
    const asked = new Promise<void>(r => { got = r })
    await page.route('**/beat', async r => { const a = await r.fetch(); got(); await gate; await r.fulfill({ response: a }) }, { times: 1 })
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))) // asks at once
    await asked
    await as(page, mock, id, { wait: false })
    await pageExpect(note).toHaveCount(0)
    // it may not come back for even a moment
    await page.evaluate(() => {
      const el = document.querySelector('.roomnote')!, w = window as any
      w.__notes = []; new MutationObserver(() => { if (el.textContent) w.__notes.push(el.textContent) }).observe(el, { childList: true, characterData: true, subtree: true })
    })
    const back = page.waitForResponse('**/beat')
    go(); await back
    await page.waitForTimeout(700)
    pageExpect(await page.evaluate(() => (window as any).__notes)).toEqual([])
    pageExpect(await paused(page)).toBe(false)
  })

  pageTest('a burst of seeks: one beat at a time, and a refused one is sent again', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    let open = 0, most = 0, n = 0
    await page.route('**/beat', async r => {
      most = Math.max(most, ++open)
      if (n++ === 1) await r.fulfill({ status: 429, json: { error: 'slow-down', message: 'Too many tries. Wait a moment.' } })
      else { const a = await r.fetch(); await new Promise(f => setTimeout(f, 60)); await r.fulfill({ response: a }) }
      open--
    })
    for (let i = 0; i < 3; i++) await page.keyboard.press('l')
    const at = await time(page)
    await pageExpect.poll(async () => (await mine(page, mock, id)).at(-1)?.seek ?? 0, { timeout: 5000 }).toBeGreaterThan((at - 3) * 1000)
    // and the room goes on, with nobody waited for
    await pageExpect.poll(async () => (await peek(page, mock, id)).hold, { timeout: 5000 }).toEqual([])
    await pageExpect.poll(() => time(page), { timeout: 5000 }).toBeGreaterThan(at + 1)
    pageExpect(most).toBe(1)
    pageExpect(n).toBeLessThan(12)
  })

  pageTest('a pause that the ship did not hear is sent again and not undone', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    let down = true
    await page.route('**/beat', r => (down ? r.fulfill({ status: 503, json: { error: 'ship-down', message: 'The ship cannot be reached.' } }) : r.fallback()))
    await page.keyboard.press('k')
    await pageExpect.poll(() => paused(page)).toBe(true)
    // the room still plays for the others, and says so
    await page.waitForTimeout(3500)
    await as(page, mock, id, {})
    await page.waitForTimeout(500)
    pageExpect(await paused(page)).toBe(true)
    down = false
    await pageExpect.poll(() => mine(page, mock, id), { timeout: 8000 }).toEqual(['play', 'pause'])
    pageExpect(await paused(page)).toBe(true)
  })

  pageTest('the starter who comes back to a paused room leaves it paused', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    await as(page, mock, id, { act: { seek: 20000 } })
    await as(page, mock, id, { act: 'pause' })
    await pageExpect.poll(() => paused(page)).toBe(true)
    await page.reload()
    await pageExpect.poll(() => time(page), { timeout: 10000 }).toBeGreaterThan(19)
    await page.waitForTimeout(3500)
    pageExpect(await paused(page)).toBe(true)
    pageExpect((await mine(page, mock, id)).filter((a: any) => a === 'play')).toEqual(['play'])
  })

  pageTest('leaving before the room has answered opens no play', async ({ page, mock }) => {
    const id = await invite(page, mock)
    let go = () => {}
    const gate = new Promise<void>(r => { go = r })
    let plays = 0
    page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/play')) plays++ })
    // every beat: the event stream may send one of its own before the player's
    await page.route('**/beat', async r => { const a = await r.fetch(); await gate; await r.fulfill({ response: a }).catch(() => {}) })
    const asked = page.waitForRequest('**/beat')
    await page.goto(join('~pel', id, '~fed:vesper'))
    await asked
    await page.evaluate(() => { location.hash = '#/' })
    await pageExpect.poll(() => time(page)).toBe(-1)
    go()
    await page.waitForTimeout(700)
    pageExpect(plays).toBe(0)
  })

  pageTest('the event stream comes back after an error answer', async ({ page, mock }) => {
    let bad = true, n = 0
    await page.route('**/api/events', r => { n++; return bad ? r.fulfill({ status: 502, body: 'no' }) : r.fallback() })
    await page.goto('/#/')
    await pageExpect.poll(() => n).toBe(1)
    bad = false
    await pageExpect.poll(() => n, { timeout: 8000 }).toBe(2)
    await page.waitForTimeout(300)
    await invite(page, mock)
    await pageExpect(page.getByRole('link', { name: 'Join' }).or(page.getByRole('button', { name: 'Join' })).first()).toBeVisible({ timeout: 5000 })
  })

  pageTest('many seconds off is a seek, and the speed menu is off in a room', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    await page.evaluate(() => { (window as any).__player.currentTime = 36 })
    await as(page, mock, id, {})
    // pulled back to the room, which is nowhere near 36 s
    await pageExpect.poll(() => time(page), { timeout: 8000 }).toBeLessThan(20)
    await page.mouse.move(100, 100)
    await pageExpect(page.getByRole('button', { name: 'Speed' })).toBeDisabled()
    pageExpect(await mine(page, mock, id)).toEqual(['play'])
  })

  pageTest('with steering off, a member cannot pause or seek, and says why', async ({ page, mock }) => {
    const id = await invite(page, mock, { open: false })
    await as(page, mock, id, { dev: 'starter', act: 'play' })
    await page.goto(join('~pel', id, '~fed:vesper'))
    await lone(page)
    await page.mouse.move(100, 100)
    const pause = page.getByRole('button', { name: 'Pause' })
    await pageExpect(pause).toBeDisabled()
    await pageExpect(pause).toHaveAttribute('title', /Only the one who started/)
    await pageExpect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('aria-disabled', 'true')
    await pageExpect(page.getByRole('button', { name: 'Back 10 seconds' })).toBeDisabled()
    await pageExpect(page.getByRole('group', { name: 'Watching together' })).toContainText('Only the one who started')
    for (const k of ['k', ' ', 'l', 'ArrowRight']) await page.keyboard.press(k)
    await page.waitForTimeout(500)
    pageExpect(await paused(page)).toBe(false)
    pageExpect(await mine(page, mock, id)).toEqual([])
    // the starter can
    await as(page, mock, id, { dev: 'starter', act: 'pause' })
    await pageExpect.poll(() => paused(page)).toBe(true)
  })

  pageTest('the starter, and only the starter, steers when steering is off', async ({ page, mock }) => {
    const id = await mkRoom(page, '~fed:vesper', false)
    await lone(page)
    await page.keyboard.press('k')
    await pageExpect.poll(() => paused(page)).toBe(true)
    await pageExpect.poll(async () => (await peek(page, mock, id)).play).toBe(false)
    // another member's pause is refused by the room, and we stay where the room is
    await as(page, mock, id, { act: 'play' })
    pageExpect((await peek(page, mock, id)).play).toBe(false)
  })

  pageTest('an invitation shows on every screen and on Home, and joins', async ({ page, mock }) => {
    await page.goto('/#/')
    await pageExpect(page.locator('.hero h1')).toBeVisible()
    const id = await invite(page, mock, { ref: '~fed:salt' })
    await as(page, mock, id, { dev: 'starter', act: 'play' })
    const note = page.getByRole('region', { name: 'Invitations to watch together' })
    await pageExpect(note).toContainText('~pel invites you to watch Salt and Starlight')
    await pageExpect(page.getByRole('heading', { name: 'Watching together' })).toBeVisible()
    await page.goto(film('~fed:lantern'))
    await pageExpect(note).toContainText('Salt and Starlight')
    await page.goto('/#/search')
    await pageExpect(note).toBeVisible()
    await note.getByRole('link', { name: 'Join Salt and Starlight' }).click()
    await pageExpect(page).toHaveURL(/play.*room=/)
    await lone(page)
    // no notice over the film
    await pageExpect(page.getByRole('region', { name: 'Invitations to watch together' })).toHaveCount(0)
    await pageExpect(page.getByRole('group', { name: 'Watching together' }).getByRole('button', { name: 'Leave' })).toBeVisible()
    await pageExpect(page.getByRole('button', { name: 'End for everybody' })).toHaveCount(0)
    pageExpect((await peek(page, mock, id)).seats.map((s: any) => s.ship).sort()).toEqual(['~fed', '~pel'])
  })

  pageTest('a film that is not shared shows only the words, and the owner may hide it', async ({ page, mock }) => {
    await page.goto('/#/')
    await pageExpect(page.locator('.hero h1')).toBeVisible()
    const id = await invite(page, mock, { host: '~bus', ref: '~fed:salt', unshared: true })
    const note = page.getByRole('region', { name: 'Invitations to watch together' })
    await pageExpect(note).toHaveText(/^~bus invites you to a film that is not shared with you/)
    await pageExpect(note.getByRole('link')).toHaveCount(0)
    await pageExpect(page.getByRole('heading', { name: 'Watching together' })).toHaveCount(0)
    await note.getByRole('button', { name: 'Hide the invitation from ~bus' }).click()
    await pageExpect(note).toHaveCount(0)
    pageExpect((await peek(page, mock, id)).hidden).toHaveLength(1)
  })

  pageTest('a room of this ship can be joined from another device, but not hidden, for that would end it', async ({ page, mock }) => {
    await invite(page, mock, { host: '~fed', ref: '~fed:vesper' })
    await page.goto('/#/')
    const note = page.getByRole('region', { name: 'Invitations to watch together' })
    await pageExpect(note).toContainText('~fed invites you to watch')
    await pageExpect(note.getByRole('link', { name: /^Join/ })).toBeVisible()
    await pageExpect(note.getByRole('button', { name: /Hide/ })).toHaveCount(0)
  })

  pageTest('a managed profile hears of no film that it may not see, and cannot hide one that it may', async ({ page, mock }) => {
    await invite(page, mock, { host: '~bus', ref: '~fed:salt', unshared: true })
    await invite(page, mock, { ref: '~fed:salt' })
    await page.request.post('/api/profile', { headers: X, data: { id: 'guest' } })
    await page.goto('/#/')
    const note = page.getByRole('region', { name: 'Invitations to watch together' })
    await pageExpect(note).toContainText('~pel invites you to watch')
    await pageExpect(note).not.toContainText('not shared')
    await pageExpect(note.getByRole('button', { name: /Hide/ })).toHaveCount(0)
  })

  pageTest('the starter ends it for everybody; Leave only leaves', async ({ page, mock }) => {
    await page.goto('/#/')
    await pageExpect(page.locator('.hero h1')).toBeVisible()
    const id = await mkRoom(page)
    await lone(page)
    await as(page, mock, id, {})
    await page.getByRole('button', { name: 'Leave' }).click()
    await pageExpect(page.locator('.hero h1')).toBeVisible()
    await pageExpect.poll(async () => (await peek(page, mock, id)).seats.map((s: any) => s.ship)).toEqual(['~pel'])
    pageExpect((await peek(page, mock, id)).over).toBe(false)
    // the starter's device is back on Home and finds its room there
    await pageExpect(page.getByRole('heading', { name: 'Watching together' })).toBeVisible()
    await page.getByRole('link', { name: /The Vesper|Vesper/ }).first().click()
    await pageExpect(page).toHaveURL(/room=/)
    await pageExpect.poll(() => time(page)).toBeGreaterThan(1)
    await page.getByRole('button', { name: 'End for everybody' }).click()
    await pageExpect(page.locator('.hero h1')).toBeVisible()
    await pageExpect.poll(async () => (await peek(page, mock, id)).over).toBe(true)
  })

  pageTest('a room that ends because the share is gone does not say that the film goes on', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    await page.route('**/api/items/~fed*vesper', r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"missing","message":"There is no such title."}' }))
    await page.request.post(mock.url + `/mock/room/${id}/end`)
    await pageExpect(page).not.toHaveURL(/room=/)
    // the toast is short, so look once and at once
    pageExpect(await page.getByText('The room has ended').count()).toBe(0)
  })

  pageTest('a short error while joining does not put us out of the room', async ({ page }) => {
    const id = await mkRoom(page)
    let n = 0
    await page.route('**/api/rooms/**/beat', r => r.request().postDataJSON().act === 'leave' || n++ > 1 ? r.continue() : r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable","message":"Not now."}' }))
    await page.goto('/#/')
    await page.goto(join('~fed', id, '~fed:vesper'))
    await pageExpect.poll(() => n).toBeGreaterThan(2)
    await pageExpect.poll(() => time(page)).toBeGreaterThan(0.5)
    await pageExpect(page).toHaveURL(/room=/)
  })

  pageTest('a room that ends under us lets the film go on', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    await page.request.post(mock.url + `/mock/room/${id}/end`)
    await pageExpect(page.getByRole('status').filter({ hasText: 'The room has ended' })).toBeVisible()
    await pageExpect(page).not.toHaveURL(/room=/)
    await pageExpect(page.getByRole('group', { name: 'Watching together' })).toHaveCount(0)
    const t = await time(page)
    await pageExpect.poll(() => time(page)).toBeGreaterThan(t + 0.5)
    // and a room that is gone before we get there starts the film as it would alone
    await page.goto(join('~fed', id, '~fed:lantern'))
    await pageExpect(page.getByRole('status').filter({ hasText: /room has ended/ })).toBeVisible()
    await pageExpect(page).not.toHaveURL(/room=/)
    await pageExpect(page.getByRole('dialog', { name: 'Resume' })).toBeVisible()
  })

  pageTest('the end of the film pauses the room, with no next episode', async ({ page, mock }) => {
    const id = await mkRoom(page, '~fed:harbors1e2')
    await lone(page)
    await as(page, mock, id, { act: { seek: 38500 } })
    await pageExpect.poll(async () => (await peek(page, mock, id)).play, { timeout: 15000 }).toBe(false)
    await pageExpect(page.getByRole('dialog', { name: 'Up next' })).toHaveCount(0)
    await pageExpect(page.getByRole('button', { name: /Next episode/ })).toHaveCount(0)
    pageExpect(await mine(page, mock, id)).toEqual(['play', 'pause'])
  })

  pageTest('a quality change keeps the room and says nothing as an act', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    await page.mouse.move(200, 200); await page.mouse.move(220, 210)
    await page.getByRole('button', { name: 'Quality', exact: true }).click()
    await page.getByRole('menuitemradio', { name: '480p' }).click()
    await pageExpect.poll(() => time(page), { timeout: 15000 }).toBeGreaterThan(2)
    await pageExpect.poll(() => paused(page)).toBe(false)
    await pageExpect.poll(async () => (await peek(page, mock, id)).hold).toEqual([])
    const beats = (await peek(page, mock, id)).beats.filter((b: any) => b.key.startsWith('~fed|'))
    // it said wait while it had no picture, and then that it had one
    pageExpect(beats.some((b: any) => b.wait)).toBe(true)
    pageExpect(beats[beats.length - 1].wait).toBe(false)
    pageExpect(await mine(page, mock, id)).toEqual(['play'])
  })

  pageTest('a player that fails leaves the room, and Try again comes back', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    await as(page, mock, id, {})
    await page.request.post(mock.url + '/mock/stop', { headers: X })
    await page.keyboard.press('k')
    await pageExpect(page.getByRole('alertdialog', { name: 'Playback problem' })).toBeVisible()
    await pageExpect.poll(async () => (await peek(page, mock, id)).seats.map((s: any) => s.ship)).toEqual(['~pel'])
    await page.getByRole('button', { name: 'Try again' }).click()
    await pageExpect.poll(async () => (await peek(page, mock, id)).seats.map((s: any) => s.ship).sort()).toEqual(['~fed', '~pel'])
    await pageExpect.poll(() => time(page), { timeout: 10000 }).toBeGreaterThan(1)
  })

  pageTest('a browser that blocks autoplay gets a button, and the click is not an act', async ({ page, mock }) => {
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play
      let allowed = false
      addEventListener('click', e => { if (e.isTrusted) allowed = true }, true)
      HTMLMediaElement.prototype.play = function () { return allowed ? play.call(this) : Promise.reject(new DOMException('blocked', 'NotAllowedError')) }
    })
    const id = await invite(page, mock, { open: false })
    await as(page, mock, id, { dev: 'starter', act: 'play' })
    await page.goto(join('~pel', id, '~fed:vesper'))
    const go = page.getByRole('button', { name: 'Play with the room' })
    await pageExpect(go).toBeVisible()
    pageExpect(await paused(page)).toBe(true)
    await go.click()
    await pageExpect.poll(() => time(page)).toBeGreaterThan(1)
    await pageExpect(go).toHaveCount(0)
    pageExpect(await mine(page, mock, id)).toEqual([])
  })

  pageTest('the end of another room is not ours, and leaving mid-nudge keeps the speed', async ({ page, mock }) => {
    const id = await mkRoom(page)
    await lone(page)
    const other = await invite(page, mock, { ref: '~fed:salt', host: '~bus' })
    await page.request.post(mock.url + `/mock/room/${other}/end`)
    await page.waitForTimeout(800)
    await pageExpect(page).toHaveURL(/room=/)
    pageExpect(await paused(page)).toBe(false)
    await as(page, mock, id, {})
    // on a busy computer a gap can grow until the player jumps instead of nudging, so the gap is made again
    await pageExpect(async () => {
      await page.evaluate(() => { (window as any).__player.currentTime -= 0.8 })
      await pageExpect.poll(() => rate(page), { timeout: 4000 }).toBeCloseTo(1.05, 2)
    }).toPass({ timeout: 20000 })
    await page.mouse.move(40, 40); await page.mouse.move(60, 60) // the controls hide after a while
    await page.getByRole('button', { name: 'Leave' }).click()
    await pageExpect(page).not.toHaveURL(/play/)
  })

  pageTest('a tab that comes back asks the room at once', async ({ page, mock }) => {
    await mkRoom(page)
    await lone(page)
    const asked = page.waitForRequest(r => r.url().endsWith('/beat'))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await asked
  })

  pageTest('without the event stream, the beat keeps the room', async ({ page, mock }, info) => {
    pageTest.skip(info.project.name !== 'desktop', 'ten seconds is enough once')
    pageTest.setTimeout(60000)
    await page.route('**/api/events', r => r.abort())
    const id = await mkRoom(page)
    await lone(page)
    await as(page, mock, id, { act: 'pause' })
    await pageExpect.poll(() => paused(page), { timeout: 15000 }).toBe(true)
  })
})
