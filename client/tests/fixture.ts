import { test as base, expect, Page } from '@playwright/test'
// @ts-ignore plain JS module
import { start } from '../mock/server.js'

export const CODE = 'lidlut-tabwed-pillex-ridrup'
type Mock = { url: string; close: () => Promise<void> }

// Each test gets its own mock gateway on a free port, so state never leaks.
export const test = base.extend<{ mock: Mock; csp: string[] }>({
  mock: async ({}, use) => { const s = await start(); await use(s); await s.close() },
  baseURL: async ({ mock }, use) => use(mock.url),
  // Any content security policy violation fails the test that caused it.
  csp: async ({ page }, use) => {
    const bad: string[] = []
    page.on('console', m => { if (/Content Security Policy|violates the following/i.test(m.text())) bad.push(m.text()) })
    await use(bad)
    expect(bad).toEqual([])
  },
})
export { expect }

// The same, with a music library and its invented artists (docs/MUSIC.md). Other tests keep their libraries.
export const musicTest = test.extend({
  mock: async ({}, use) => { const s = await start({ music: true }); await use(s); await s.close() },
})

// Signs in as the owner through the API, which is what the form does.
export async function owner(page: Page, profile: string | null = 'owner') {
  // A device that is signed in only changes its profile. A new sign-in has no profile for a moment, and a page that is
  // open and asks just then shows "Who is watching?" and stays there.
  if (profile && (await page.request.post('/api/profile', { headers: { 'X-Kinora': '1' }, data: { id: profile } })).ok()) return
  await page.request.post('/api/login', { headers: { 'X-Kinora': '1' }, data: { code: CODE, name: 'test' } })
  if (profile) await page.request.post('/api/profile', { headers: { 'X-Kinora': '1' }, data: { id: profile } })
}
export const tvMode = (page: Page) => page.addInitScript(() => localStorage.setItem('kinora.layout', 'tv'))

// Rows whose posters and captions are all inside the window, under the header.
export const fullRows = (page: Page) => page.evaluate(() => {
  const top = document.querySelector('.top')!.getBoundingClientRect().bottom, rows = new Map<number, boolean>()
  for (const c of document.querySelectorAll('.grid .card')) {
    const f = c.querySelector('.frame')!.getBoundingClientRect(), t = c.querySelector('.cap')!.getBoundingClientRect()
    const b = c.querySelector('.cap b')!.getBoundingClientRect(), y = Math.round(f.top)
    rows.set(y, (rows.get(y) ?? true) && f.top >= top && t.bottom <= innerHeight && b.height > 10 && b.bottom <= t.bottom + 1)
  }
  return [...rows.values()].filter(Boolean).length
})

// To a button of a title page with the arrows alone. The buttons lie in rows, and where a row breaks depends on how many there are.
export async function toButton(page: any, label: string) {
  await expect(page.locator('.actions').getByRole('button', { name: label, exact: true })).toBeVisible()
  await expect(page.locator('.actions :focus')).toHaveCount(1)
  for (let i = 0; i < 12; i++) {
    const key = await page.evaluate((label: string) => {
      const at = document.activeElement!, to = [...document.querySelectorAll('.actions .btn')].find(e => (e.getAttribute('aria-label') || e.textContent)!.trim() === label)!
      if (at === to) return ''
      const a = at.getBoundingClientRect(), b = to.getBoundingClientRect()
      return b.top >= a.bottom ? 'ArrowDown' : b.bottom <= a.top ? 'ArrowUp' : b.left > a.left ? 'ArrowRight' : 'ArrowLeft'
    }, label)
    if (!key) return
    await page.keyboard.press(key)
  }
  throw new Error('the arrows never reached ' + label)
}

// The tools of the owner are in the Edit menu of a title page.
export async function tool(page: any, name: string) {
  await page.locator('.actions').getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
export async function toTool(page: any, name: string) {
  await toButton(page, 'Edit')
  await page.keyboard.press('Enter')
  for (let i = 0; i < 5; i++) {
    if ((await page.evaluate(() => document.activeElement!.textContent)) === name) return
    await page.keyboard.press('ArrowDown')
  }
  throw new Error('the menu has no ' + name)
}

// The same, with photo libraries and their invented photos (docs/PHOTOS.md). `big` is one library of 50,000.
export const photosTest = test.extend({
  mock: async ({}, use) => { const s = await start({ photos: true }); await use(s); await s.close() },
})
export const bigTest = test.extend({
  mock: async ({}, use) => { const s = await start({ photos: { count: 50000 } }); await use(s); await s.close() },
})
