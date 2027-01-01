export type Photo = { id: string; lib: string; album: string; name: string; taken: number; w: number; h: number; thumb: string; view: string; best?: boolean; pick?: boolean | null }
// Dates are UTC, as `taken` is, so a picture has the same day on every screen.
const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }
export const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', DAY)
export const named = (p: Photo) => `Photo, ${day(p.taken)}, ${p.name}`
export const monthName = (m: string) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
