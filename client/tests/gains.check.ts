// Run with: node --test tests/gains.check.ts (the pure part of the warning, no browser)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copy, gains, pkey, type Group, type World } from '../src/owner/gains.ts'

const L = { libs: [] as string[], items: [] as string[], age: null as number | null, unrated: false, allow: [] as string[], block: [] as string[], downloads: false, height: null, streams: null, until: null as number | null, folders: [] as string[] }
const G: Group = { name: 'Kids', pids: ['pip'], ships: [], libs: [], folders: [], age: null, unrated: false, block: [] }
const world = (own: Partial<typeof L>, g?: Partial<Group>): World => ({
  folders: {}, groups: g ? { g1: { ...G, ...g } } : {}, libs: {}, titles: {},
  people: { [pkey('pip')]: { name: 'Pip', limits: { ...L, ...own } } },
})
const say = (a: World, f: (d: World) => void) => gains(a, copy(a, f)).join(' ')
const own = (p: Partial<typeof L>) => (d: World) => { Object.assign(d.people[pkey('pip')].limits, p) }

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
  assert.match(say(w, d => { d.groups.g1.pids = [] }), /block on titles with no rating/)
})
test('leaving a group that has an age limit lifts it', () => {
  assert.match(say(world({}, { age: 8 }), d => { d.groups.g1.pids = [] }), /age limit of 8/)
})
test('a blocked label is compared without regard to case', () => {
  assert.equal(say(world({ block: ['Gore'] }), own({ block: ['gore'] })), '')
  assert.match(say(world({ block: ['Gore'] }), own({ block: [] })), /gore/)
})

test('a folder with titles that are not in the catalog says how many', () => {
  const w = world({})
  w.folders.f1 = { name: 'F', parent: null, items: ['~fed:gone1', '~fed:gone2'] }
  assert.match(say(w, own({ folders: ['f1'] })), /also given 2 titles that are not in the catalog now/)
  assert.equal(say(w, d => { d.folders.f1.items = [] }), '')
})
