import { expect, owner, test } from './fixture'
import { skipAt } from '../src/skip'

const play = (r: string, at: number) => '/#/play/' + encodeURIComponent(r) + '?at=' + at
const time = (page: any) => page.evaluate(() => (window as any).__player?.currentTime ?? -1)

test('which chapters can be skipped', () => {
  const MIN = 60_000, film = 100 * MIN
  const at = (title: string, start: number, end: number | null) =>
    skipAt([{ at: 0, title: 'Cold open' }, { at: start, title }, ...(end === null ? [] : [{ at: end, title: 'Part 2' }])], start + 1000, film)
  for (const t of ['Intro', ' INTRO ', 'Opening', 'OP', 'OP1', 'Opening Credits', 'Main Titles', 'Title Sequence', 'Credits', 'Theme Song'])
    expect(at(t, MIN, 2 * MIN), t).toEqual({ label: 'Skip intro', to: 2 * MIN, end: false })
  for (const t of ['Recap', 'Previously on Harbor']) expect(at(t, MIN, 2 * MIN)?.label, t).toBe('Skip recap')
  for (const t of ['End Credits', 'Credits', 'Outro', 'ED', 'Closing titles']) expect(at(t, 90 * MIN, 95 * MIN)?.label, t).toBe('Skip credits')
  expect(at('Credits', 90 * MIN, null)).toEqual({ label: 'Skip credits', to: film, end: true })
  // scenes, long openings, and titles that only contain such a word
  for (const t of ['', 'Chapter 1', 'The introduction of Mara', 'Opening night', 'Ending', 'Operation', 'Credit where due'])
    expect(at(t, MIN, 2 * MIN), t).toBeNull()
  expect(at('Opening', MIN, 4 * MIN + 1)).toBeNull()
  expect(at('Intro', MIN, null)).toBeNull()
  expect(skipAt([], 0, film)).toBeNull()
  expect(skipAt([{ at: 5000, title: 'Intro' }, { at: 9000, title: 'x' }], 1000, film)).toBeNull()
  expect(skipAt([{ at: 0, title: 'Intro' }, { at: 9000, title: 'x' }], 8500, film)).toBeNull()
})

test.describe('in the player', () => {
  test.beforeEach(async ({ page }) => { await owner(page) })

  test('skip the intro with the button and with S', async ({ page }) => {
    await page.goto(play('~fed:vesper', 0))
    const btn = page.getByRole('button', { name: 'Skip intro' })
    await btn.click()
    await expect.poll(() => time(page)).toBeGreaterThan(11.9)
    await expect(btn).toHaveCount(0)
    expect(await time(page)).toBeLessThan(20)
    await page.evaluate(() => { (window as any).__player.currentTime = 2 })
    await expect(btn).toBeVisible()
    await page.keyboard.press('s')
    await expect.poll(() => time(page)).toBeGreaterThan(11.9)
    // outside such a chapter the key does nothing
    const t = await time(page)
    await page.keyboard.press('s')
    await page.waitForTimeout(300)
    expect(await time(page)).toBeLessThan(t + 3)
  })
  test('the button stays when the controls hide', async ({ page }) => {
    await page.goto(play('~fed:vesper', 0))
    await expect(page.locator('.playshell[data-hide]')).toHaveCount(1, { timeout: 9000 })
    await expect(page.getByRole('button', { name: 'Skip intro' })).toBeVisible()
  })
  test('skipping the last credits leads to the next episode', async ({ page }) => {
    await page.goto(play('~fed:kestrels1e1', 35000))
    await page.getByRole('button', { name: 'Skip credits' }).click()
    await expect(page.getByRole('dialog', { name: 'Up next' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Skip credits' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Play now' }).click()
    await expect(page).toHaveURL(/kestrels1e2/)
  })
  test('the last episode offers no credits to skip', async ({ page }) => {
    await page.goto(play('~fed:kestrels1e3', 35000))
    await expect.poll(() => time(page)).toBeGreaterThan(35.2)
    await expect(page.getByRole('button', { name: 'Skip credits' })).toHaveCount(0)
  })
})
