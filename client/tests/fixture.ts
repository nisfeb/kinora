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
