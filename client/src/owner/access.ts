import { api, Library } from '../api'
import { adm, Prof } from './common'
import type { Limits } from './limits'

export * from './gains'
import { pkey, skey, World, Folder, Group } from './gains'

const chunks = <T,>(l: T[], n: number) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n))

// `refs` are titles that are about to be filed, so the world knows their library.
export async function loadWorld(refs: string[] = []): Promise<World> {
  const [acc, profs, shares, libs] = await Promise.all([
    adm<{ folders: Record<string, Folder>; groups: Record<string, Group>; titles: World['titles'] }>('/access'),
    adm<Prof[]>('/profiles'),
    adm<{ ship: string; limits: Limits }[]>('/shares'),
    api<Library[]>('/api/libraries'),
  ])
  const titles = { ...acc.titles }
  for (const part of chunks(refs.filter(r => !titles[r]), 200)) Object.assign(titles, (await adm<{ titles: World['titles'] }>('/access?refs=' + part.join(','))).titles)
  const people: World['people'] = {}
  const mine = (l: Limits): Limits => ({ ...l, folders: l.folders ?? [] })
  for (const p of profs) if (!p.owner) people[pkey(p.id)] = { name: p.name, limits: mine(p.limits) }
  for (const s of shares) people[skey(s.ship)] = { name: s.ship, limits: mine(s.limits) }
  return { folders: acc.folders ?? {}, groups: acc.groups ?? {}, people, titles, libs: Object.fromEntries(libs.map(l => [l.ref, l.name])) }
}

