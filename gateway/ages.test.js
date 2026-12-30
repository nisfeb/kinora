import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AGES, ageOf } from './ages.js';

test('the table is the one in the Hoon policy library', () => {
  const hoon = readFileSync(new URL('../desk/lib/kinora-policy.hoon', import.meta.url), 'utf8');
  const block = hoon.slice(hoon.indexOf('++  ages'), hoon.indexOf('++  age-of'));
  const pairs = [...block.matchAll(/\['([a-z0-9]+)' (\d+)\]/g)].map((m) => [m[1], Number(m[2])]);
  assert.ok(pairs.length > 30);
  assert.deepEqual(Object.entries(AGES).map(([k, v]) => [k, v]).sort(), pairs.sort());
});

test('ratings as printed become ages, unknown ones are null', () => {
  const age = { 'PG-13': 13, 'TV-MA': 17, 'FSK 12': 12, 'Rated R': 17, 'us:PG': 10, 'TV-14 / 12': 14, 'G': 0, '18': 18 };
  for (const [r, n] of Object.entries(age)) assert.equal(ageOf(r), n, r);
  for (const r of ['', 'Unrated', 'NR', null, undefined, 'PG / Banana', ':PG', 'PG-13 / ']) assert.equal(ageOf(r), null, String(r));
});
