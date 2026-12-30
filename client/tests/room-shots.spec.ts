import { mkdirSync } from 'node:fs'
import { expect, owner, test, tvMode } from './fixture'

// Pictures of the watching-together screens, at three sizes, for a person to look at.
const dir = 'shots'
mkdirSync(dir, { recursive: true })
const enc = encodeURIComponent
const X = { 'X-Kinora': '1' }

test('watching together screens', async ({ page }, info) => {
  test.setTimeout(120000)
  const size = info.project.name
  if (size === 'tv') await tvMode(page)
  await owner(page)
  const shot = async (name: string) => { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/${size}-room-${name}.png` }) }
  const post = (p: string, data: object) => page.request.post(p, { data })
  const time = () => page.evaluate(() => (window as any).__player?.currentTime ?? -1)

  await page.goto('/#/i/' + enc('~fed:salt'))
  await page.getByRole('button', { name: 'Watch together' }).click()
  await expect(page.getByRole('button', { name: '~pel' })).toBeVisible()
  await page.getByRole('button', { name: '~pel' }).click()
  await shot('01-dialog')
  await page.getByRole('button', { name: 'Start' }).click()
  await expect(page).toHaveURL(/room=/)
  await expect.poll(time).toBeGreaterThan(1)
  const id = decodeURIComponent(/room=([^&]+)/.exec(page.url())![1]).split('/')[1]
  await post(`/mock/room/${id}/as`, { ship: '~pel', dev: 'tv' })
  await page.mouse.move(300, 300)
  await page.keyboard.press('ArrowUp')
  await shot('02-strip')
  await post(`/mock/room/${id}/as`, { ship: '~pel', dev: 'tv', wait: true })
  await expect(page.getByText('Waiting for ~pel')).toBeVisible()
  await shot('03-waiting')
  await post(`/mock/room/${id}/as`, { ship: '~pel', dev: 'tv', wait: false })
  await page.getByRole('button', { name: 'End for everybody' }).click()
  await page.waitForTimeout(4500) // let the toast go
  await page.goto('/#/')
  await expect(page.locator('.hero h1')).toBeVisible()

  const a = (await (await post('/mock/room', { host: '~pel', ref: '~fed:vesper', open: false })).json()).id
  await post(`/mock/room/${a}/as`, { ship: '~pel', dev: 'starter', act: 'play' })
  await post('/mock/room', { host: '~bus', ref: '~fed:salt', unshared: true })
  await expect(page.getByRole('region', { name: 'Invitations to watch together' })).toContainText('~pel')
  await shot('04-home')
  await page.goto('/#/search')
  await shot('05-notice-elsewhere')
  await page.getByRole('link', { name: /^Join / }).first().click()
  await expect(page).toHaveURL(/room=/)
  await expect.poll(time).toBeGreaterThan(1)
  await page.mouse.move(300, 300)
  await page.keyboard.press('ArrowUp')
  await shot('06-steering-off')
})
