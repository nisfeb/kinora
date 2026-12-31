// Run with: node --test tests/lifted.check.ts (the sentences about lifted limits, no browser)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lifted, type Act, type G, type View } from '../src/owner/lifted.ts'

const L = { libs: [] as string[], items: [] as string[], age: null as number | null, unrated: false, allow: [] as string[], block: [] as string[], downloads: false, height: null, streams: null, until: null as number | null, folders: [] as string[] }
const KIDS: G = { name: 'Kids', pids: ['pip'], ships: [], folders: [], age: null, unrated: false, block: [] }
const world = (own: Partial<typeof L>, g?: Partial<G>): View => ({
  groups: g ? { g1: { ...KIDS, ...g } } : {},
  people: { 'p:pip': { name: 'Pip', limits: { ...L, ...own } } },
})
const say = (a: View, acts: Act[]) => lifted(a, acts).join(' ')
const own = (p: Partial<typeof L>): Act[] => [{ profile: { pid: 'pip', profile: { limits: p } } }]
const leave = (gid = 'g1'): Act[] => [{ group: { gid, group: { pids: [] } } }]

test('own unrated off to on, with an age limit', () => {
  assert.match(say(world({ age: 8 }), own({ unrated: true })), /no longer has the block on titles with no rating/)
})
test('own unrated on with no age limit changes nothing', () => {
  assert.equal(say(world({}), own({ unrated: true })), '')
})
test('a personal allow list emptied opens titles, and one that grows too', () => {
  assert.match(say(world({ allow: ['Cozy'] }), own({ allow: [] })), /list of labels that a title needs/)
  assert.match(say(world({ allow: ['cozy'] }), own({ allow: ['cozy', 'Calm'] })), /can now also see titles with the label calm/)
})
test('an allow list that shrinks, or starts, opens nothing', () => {
  assert.equal(say(world({ allow: ['a', 'b'] }), own({ allow: ['a'] })), '')
  assert.equal(say(world({}), own({ allow: ['a'] })), '')
  assert.equal(say(world({ allow: ['A'] }), own({ allow: ['a'] })), '') // case does not matter
})
test('an end date cleared or moved later opens titles, and one moved nearer does not', () => {
  assert.match(say(world({ until: 1000 }), own({ until: null })), /no longer has an end date/)
  assert.match(say(world({ until: 1000 }), own({ until: 2000 })), /no longer has the end date it had/)
  assert.equal(say(world({ until: 2000 }), own({ until: 1000 })), '')
})
test('leaving a group with unrated off, at the same age, opens unrated titles', () => {
  const w = world({ age: 8, unrated: true }, { age: 8, unrated: false })
  assert.match(say(w, leave()), /block on titles with no rating/)
})
test('leaving a group that has an age limit lifts it', () => {
  assert.match(say(world({}, { age: 8 }), leave()), /age limit of 8/)
})
test('a blocked label is compared without regard to case', () => {
  assert.equal(say(world({ block: ['Gore'] }), own({ block: ['gore'] })), '')
  assert.match(say(world({ block: ['Gore'] }), own({ block: [] })), /gore/)
})

