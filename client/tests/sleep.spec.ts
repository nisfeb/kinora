import { expect, owner, test } from './fixture'

const enc = encodeURIComponent
const play = (r: string) => '/#/play/' + enc(r) + '?at=0'
const time = (page: any) => page.evaluate(() => (window as any).__player?.currentTime ?? -1)
const sessions = async (page: any) => (await page.request.get('/mock/sessions')).json()
const pos = async (page: any, r: string) => (await (await page.request.get('/api/items/' + r)).json()).watch?.pos
const timer = (page: any) => page.getByRole('button', { name: 'Sleep timer' })

// A fake clock drives the timer. The picture runs in real time, and the clip is short, so each test is quick.
test.beforeEach(async ({ page }) => { await owner(page); await page.clock.install() })

async function choose(page: any, label: string) {
  await page.mouse.move(300, 300)
  await timer(page).click()
  await page.getByRole('menuitemradio', { name: label }).click()
}

test('the menu has four choices, and the button says what is on', async ({ page }) => {
  await page.goto(play('~fed:vesper'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await page.mouse.move(300, 300)
  await timer(page).click()
  await expect(page.getByRole('menuitemradio')).toHaveText(['Off', 'After this film', '30 minutes', '60 minutes'])
  await page.keyboard.press('Escape')
  await expect(timer(page)).toHaveText('')
  await choose(page, '30 minutes')
  await expect(timer(page)).toHaveText('30 min')
  await page.clock.fastForward(5 * 60000)
  await expect(timer(page)).toHaveText('25 min')
  await choose(page, 'Off')
  await expect(timer(page)).toHaveText('')
})

test('it counts only while the film plays', async ({ page }) => {
  await page.goto(play('~fed:vesper'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await choose(page, '30 minutes')
  await page.keyboard.press('k')
  await expect.poll(() => page.evaluate(() => (window as any).__player.paused)).toBe(true)
  await page.clock.fastForward(20 * 60000)
  await expect(timer(page)).toHaveText('30 min')
  await page.keyboard.press('k')
  await page.clock.fastForward(10 * 60000)
  await expect(timer(page)).toHaveText('20 min')
})

test('the last minute offers Keep watching, and one press of Enter cancels', async ({ page }) => {
  await page.goto(play('~fed:vesper'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await choose(page, '30 minutes')
  await page.clock.fastForward(29 * 60000 - 5000)
  await expect(page.getByText('Sleep timer: stopping in')).toHaveCount(0)
  await page.clock.fastForward(10000)
  await expect(page.getByRole('button', { name: 'Keep watching' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Keep watching' })).toHaveCount(0)
  await expect(timer(page)).toHaveText('')
  await page.clock.fastForward(40 * 60000)
  await expect(page.getByRole('dialog', { name: 'Sleep timer' })).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).__player.paused)).toBe(false)
})

test('at the end it pauses, keeps the place, ends the stream and starts nothing', async ({ page }) => {
  await page.goto(play('~fed:harbors1e2'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  expect((await sessions(page)).length).toBe(1)
  await choose(page, '30 minutes')
  await page.clock.fastForward(31 * 60000)
  const d = page.getByRole('dialog', { name: 'Sleep timer' })
  await expect(d).toContainText('Playback stopped at')
  expect(await page.evaluate(() => (window as any).__player.paused)).toBe(true)
  await expect.poll(() => sessions(page)).toEqual([]) // no stream, so no ffmpeg
  await expect.poll(() => pos(page, '~fed:harbors1e2')).toBeGreaterThan(500)
  await page.clock.fastForward(20000)
  await expect(page).toHaveURL(/harbors1e2/) // and no next episode
  await d.getByRole('button', { name: 'Keep watching' }).click()
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await expect(timer(page)).toHaveText('') // the timer is off again
})

test('after this episode there is no Up next, and the timer is spent', async ({ page }) => {
  await page.goto(play('~fed:harbors1e2'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await choose(page, 'After this episode')
  await expect(timer(page)).toHaveText('End')
  await page.evaluate(() => { (window as any).__player.currentTime = 39 })
  await expect.poll(() => page.evaluate(() => (window as any).__player.ended)).toBe(true)
  await page.clock.fastForward(15000)
  await expect(page.getByRole('dialog', { name: 'Up next' })).toHaveCount(0)
  await expect(page).toHaveURL(/harbors1e2/)
  await expect(timer(page)).toHaveText('')
})

test('without it the same end does show Up next', async ({ page }) => {
  await page.goto(play('~fed:harbors1e2'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await page.evaluate(() => { (window as any).__player.currentTime = 39 })
  await expect(page.getByRole('dialog', { name: 'Up next' })).toBeVisible()
})

test('it goes on into the next episode, and a new start of the app has it off', async ({ page }) => {
  await page.goto(play('~fed:harbors1e2'))
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  await choose(page, '60 minutes')
  await page.evaluate(() => { (window as any).__player.currentTime = 39 })
  await page.getByRole('dialog', { name: 'Up next' }).getByRole('button', { name: 'Play now' }).click()
  await expect(page).not.toHaveURL(/harbors1e2/)
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await expect(timer(page)).toHaveText(/^(60|59) min$/)
  await page.reload()
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await expect(timer(page)).toHaveText('')
})

test('leaving the player ends the timer', async ({ page }) => {
  await page.goto(play('~fed:vesper'))
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await choose(page, '30 minutes')
  await page.evaluate(() => { location.hash = '#/' })
  await page.goto(play('~fed:vesper'))
  await page.evaluate(() => { location.hash = '#/' })
  await page.evaluate(() => { location.hash = '#/play/' + encodeURIComponent('~fed:lantern') + '?at=0' })
  await expect.poll(() => time(page)).toBeGreaterThan(0.5)
  await expect(timer(page)).toHaveText('')
})

test('in a room the timer only takes this viewer out, and the room plays on', async ({ page }) => {
  await page.goto('/#/i/' + enc('~fed:salt'))
  await page.getByRole('button', { name: 'Watch together' }).click()
  await page.getByRole('button', { name: '~pel' }).click()
  await page.getByRole('button', { name: 'Start' }).click()
  await expect(page).toHaveURL(/room=/)
  await expect.poll(() => time(page)).toBeGreaterThan(1)
  const id = decodeURIComponent(/room=([^&]+)/.exec(page.url())![1]).split('/')[1]
  await expect.poll(() => page.evaluate(() => (window as any).__player.paused)).toBe(false)
  // the room's beat follows the fake clock and would pause the 40 s clip at its end, so the test keeps it playing
  await page.evaluate(() => { const v = document.querySelector('video')!; v.loop = true; v.pause = () => {} })
  await choose(page, '30 minutes')
  await page.clock.fastForward(31 * 60000)
  // a tick that finds the room paused for a moment does not count, so the clock goes on a little
  await expect(async () => { await page.clock.fastForward(1500); expect(page.url()).not.toMatch(/\/play\//) }).toPass()
  const room = await (await page.request.get('/mock/room/' + id)).json()
  expect([room.play, room.over]).toEqual([true, false])
})
