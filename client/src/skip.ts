// Which chapters a viewer may want to jump over, judged by their titles.
export type Chapter = { at: number; title: string }
export type Skip = { label: string; to: number; end: boolean }

const KINDS: [string, RegExp][] = [
  ['Skip intro', /^(intro(duction)?|op(ening)?|(opening |main )?(credits|titles?|theme)|(title|opening) sequence|(opening |theme )song)$/],
  ['Skip recap', /^(recap|previously( on .*)?)$/],
  ['Skip credits', /^((end|ending|closing) (credits|titles?|theme)|credits|outro|ed)$/],
]
// An "Opening" that runs longer than this is a scene, not a title sequence.
const LONGEST_INTRO = 180_000

// `t` and `duration` in ms. `end` says that nothing follows the chapter.
export function skipAt(chapters: Chapter[], t: number, duration: number): Skip | null {
  const l = [...chapters].sort((a, b) => a.at - b.at)
  const i = l.filter(c => c.at <= t).length - 1
  if (i < 0) return null
  const title = l[i].title.trim().toLowerCase().replace(/\s*\d+$/, '')
  const next = l[i + 1]
  const to = next ? next.at : duration
  // plain "Credits" are an intro at the front and the end credits at the back
  const kinds = l[i].at < duration / 2 ? KINDS : [...KINDS].reverse()
  const label = kinds.find(([, re]) => re.test(title))?.[0]
  if (!label || to - t < 1000) return null
  if (label !== 'Skip credits' && (!next || to - l[i].at > LONGEST_INTRO)) return null
  return { label, to, end: !next }
}
