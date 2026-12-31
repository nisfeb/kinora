// The browser's storage. A browser that blocks it throws at each touch: then a value lasts as long as the page.
const mem = new Map<string, string>()
export const load = (k: string): string | null => {
  try { return localStorage.getItem(k) } catch { return mem.get(k) ?? null }
}
export const save = (k: string, v: string) => {
  try { localStorage.setItem(k, v) } catch { mem.set(k, v) }
}
