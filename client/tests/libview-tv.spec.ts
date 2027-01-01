import type { Page } from '@playwright/test'
import { expect, fullRows, owner, test, tvMode } from './fixture'

const LONG = 'The Long Way Home to the Harbour Lights'
async function open(page: Page) {
  await tvMode(page); await owner(page)
  await page.route(/\/api\/items\?/, async r => {
    const a = await r.fetch(), b = await a.json()
    await r.fulfill({ response: a, json: { ...b, total: 60, items: Array.from({ length: 60 }, (_, i) => ({ ...b.items[i % b.items.length], ref: '~fed:many' + i, unwatched: 5, watch: null, ...i === 1 && { title: LONG, year: 1987 } })) } })
  })
  await page.goto('/#/lib/' + encodeURIComponent('~fed:movies'))
  await expect(page.locator('.grid .card').first()).toBeVisible()
  await page.waitForTimeout(450) // the page rises for .35 s
}

// Android TV gives a page 960x540 with two dots for each pixel, whatever the screen is.
for (const [width, height] of [[1920, 1080], [1280, 720], [3840, 2160], [960, 540]])
  test(`a TV of ${width}x${height} shows three full rows, and the whole title of the card with the focus`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await open(page)
    await page.screenshot({ path: `shots/libview-tv-${width}.png` })
    expect(await fullRows(page)).toBeGreaterThanOrEqual(3)
    // the size of all other text
    expect(await page.locator('.grid .cap b').first().evaluate(e => getComputedStyle(e).fontSize === getComputedStyle(document.documentElement).fontSize)).toBe(true)

    const card = page.locator('.grid .card').nth(1), name = card.locator('.cap b'), year = card.locator('.cap small')
    const size = () => card.evaluate((e: HTMLElement) => [e.offsetTop, e.offsetHeight])
    const before = await size()
    await expect(year).toBeHidden()
    await page.locator('.grid .card').first().focus()
    await page.keyboard.press('ArrowRight')
    await expect(card).toBeFocused()
    await expect(year).toBeInViewport({ ratio: 1 })
    expect(await name.evaluate(e => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1)).toBe(true)
    expect(await size()).toEqual(before)
    expect(await fullRows(page)).toBeGreaterThanOrEqual(3)
    await page.waitForTimeout(250)
    await page.screenshot({ path: `shots/libview-tv-${width}-focus.png` })
  })

for (const [width, height] of [[1920, 1080], [1280, 720], [3840, 2160], [960, 540]])
  test(`a TV of ${width}x${height} shows two full rows of medium posters, and keeps two while the focus walks`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(() => localStorage.setItem('kinora.view', 'medium'))
    await open(page)
    expect(await fullRows(page)).toBe(2)
    await page.screenshot({ path: `shots/libview-tv-medium-${width}.png` })
    await page.locator('.grid .card').first().focus()
    let moved = 0
    // not fullRows: the frame with the focus is drawn larger, and would count as a row of its own
    const rows = () => page.evaluate(() => {
      const top = document.querySelector('.top')!.getBoundingClientRect().bottom
      const whole = [...document.querySelectorAll<HTMLElement>('.grid .card')].filter(c => { const r = c.getBoundingClientRect(); return r.top >= top && r.bottom <= innerHeight })
      return new Set(whole.map(c => c.offsetTop)).size
    })
    const at = () => page.evaluate(() => scrollY), top = await at()
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp']) {
      const was = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.fk)
      await page.keyboard.press(key)
      await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement).dataset.fk)).not.toBe(was)
      await expect(page.locator('.grid .card:focus')).toHaveCount(1)
      await expect.poll(rows).toBe(2)
      if (!moved++) expect(await at()).toBe(top) // the second row is already there
    }
  })

test('the keyboard of a TV does not make the posters smaller', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 })
  await open(page)
  const wide = () => page.locator('.grid .card').first().evaluate(e => e.getBoundingClientRect().width)
  const before = await wide()
  await page.setViewportSize({ width: 960, height: 300 })
  expect(await wide()).toBe(before)
})

for (const view of ['medium', 'large'])
  test(`the card with the focus shows its whole title in ${view} too, and nothing moves`, async ({ page }) => {
    await page.setViewportSize({ width: 960, height: 540 })
    await page.addInitScript(v => localStorage.setItem('kinora.view', v), view)
    await open(page)
    const card = page.locator('.grid .card').nth(1), name = card.locator('.cap b')
    const size = () => card.evaluate((e: HTMLElement) => [e.offsetTop, e.offsetHeight]), before = await size()
    const cut = () => name.evaluate(e => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1)
    expect(await cut()).toBe(true)
    await page.locator('.grid .card').first().focus()
    await page.keyboard.press('ArrowRight')
    await expect(card).toBeFocused()
    expect(await cut()).toBe(false)
    await expect(card.locator('.cap small')).toBeInViewport({ ratio: 1 })
    expect(await size()).toEqual(before)
    await page.waitForTimeout(250)
    await page.screenshot({ path: `shots/libview-tv-${view}-focus.png` })
  })

test('left from the first tool and right from the last one stay in the page', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 })
  await open(page)
  const tools = page.locator('.bar-tools button, .bar-tools a')
  for (const [b, key] of [[tools.first(), 'ArrowLeft'], [tools.last(), 'ArrowRight']] as const) {
    await b.focus()
    await page.keyboard.press(key)
    await expect(b).toBeFocused()
  }
  await tools.first().focus()
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('header :focus')).toHaveCount(1)
})

test('the arrows of a TV walk the grid and the list', async ({ page }) => {
  await open(page)
  const view = page.getByRole('button', { name: 'View' })
  await view.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.grid .card:focus')).toHaveCount(1)
  await view.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitemradio', { name: 'Small posters' })).toBeFocused()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.locator('.list')).toBeVisible()
  await expect(view).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.list th button:focus')).toHaveCount(1)
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown')
  await expect(page.locator('.list td a:focus')).toBeInViewport()
  await page.screenshot({ path: 'shots/libview-tv-list.png' })
})

// A TV took 200 ms to draw one frame of an animated highlight over blurred badges, so a press was answered a second late.
test('the highlight moves at once on a TV, with no animation and no blur on the cards', async ({ page }) => {
  await open(page)
  await page.locator('.grid .card').first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.grid .card').nth(1)).toBeFocused()
  expect(await page.locator('.grid .card .frame').evaluateAll(all => all.filter(e => getComputedStyle(e).transitionDuration !== '0s').length)).toBe(0)
  await expect(page.locator('.grid .count')).toHaveCount(60)
  expect(await page.locator('.grid .card *').evaluateAll(all => all.filter(e => getComputedStyle(e).backdropFilter !== 'none').length)).toBe(0)
})

// The tab of the header was scrolled into view at each refresh, and the page with it.
test('a page that nobody touches stays where it is when its lists are read again', async ({ page }) => {
  await page.addInitScript(() => { const E = EventSource; (window as any).EventSource = class extends E { constructor(u: string) { super(u); (window as any).es = this } } })
  await open(page)
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown')
  const at = () => page.evaluate(() => [scrollY, (document.activeElement as HTMLElement).dataset.fk])
  const before = await at()
  expect(before[0]).toBeGreaterThan(100)
  for (let i = 0; i < 2; i++) {
    const read = page.waitForResponse(/\/api\/libraries/)
    await page.evaluate(() => (window as any).es.dispatchEvent(new MessageEvent('watch', { data: '{}' })))
    await read
    await page.waitForTimeout(200)
  }
  expect(await at()).toEqual(before)
})

test('the ring round each tab of the header is whole', async ({ page }) => {
  await open(page)
  const tabs = page.locator('.top nav a')
  await page.locator('.top .brandlink').focus()
  for (let i = 0; i < await tabs.count(); i++) {
    await page.keyboard.press('ArrowRight')
    await expect(tabs.nth(i)).toBeFocused()
    expect(await tabs.nth(i).evaluate(e => {
      const s = getComputedStyle(e), out = parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset), a = e.getBoundingClientRect(), b = e.closest('nav')!.getBoundingClientRect()
      return s.outlineStyle === 'solid' && a.left - out >= b.left - .5 && a.right + out <= b.right + .5 && a.top - out >= b.top - .5 && a.bottom + out <= b.bottom + .5
    })).toBe(true)
  }
})
