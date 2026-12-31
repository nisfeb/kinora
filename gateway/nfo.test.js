import test from 'node:test';
import assert from 'node:assert/strict';
import { ageOf } from './ages.js';
import { parseNfo } from './nfo.js';

test('a movie with entities, CDATA and people', () => {
  const n = parseNfo(`<?xml version="1.0" encoding="UTF-8"?>
<!-- made by hand -->
<movie>
  <title>Tom &amp; Jerry &#233; &#x41;</title><sorttitle>tom</sorttitle>
  <year>2001</year><mpaa>Rated PG-13</mpaa>
  <plot><![CDATA[Cats <b>and</b> mice & more]]></plot>
  <genre>Drama</genre><genre>Comedy</genre><tag>kids</tag>
  <set><name>Chase</name><overview>x</overview></set>
  <director>Dee Rector</director>
  <actor><name>Ann Example</name><role>Mara</role><thumb>http://x/y.jpg</thumb></actor>
  <studio>Studio</studio><tagline>Run</tagline>
</movie>`);
  assert.equal(n.type, 'movie');
  assert.equal(n.title, 'Tom & Jerry \u00e9 A');
  assert.equal(n.sort, 'tom');
  assert.equal(n.year, 2001);
  assert.equal(n.rating, 'PG-13');
  assert.equal(n.summary, 'Cats <b>and</b> mice & more');
  assert.deepEqual(n.genres, ['Drama', 'Comedy']);
  assert.deepEqual(n.labels, ['kids']);
  assert.deepEqual(n.collections, ['Chase']);
  assert.deepEqual(n.people, [{ name: 'Dee Rector', role: '', job: 'director' }, { name: 'Ann Example', role: 'Mara', job: 'actor' }]);
});

test('year and date come from premiered or aired', () => {
  const n = parseNfo('<episodedetails><title>x</title><aired>2019-05-06</aired><certification>US:TV-MA</certification></episodedetails>');
  assert.equal(n.type, 'episode');
  assert.equal(n.year, 2019);
  assert.equal(n.aired, '2019-05-06');
  assert.equal(n.rating, 'TV-MA');
  assert.equal(parseNfo('<tvshow><premiered>1999-01-02</premiered></tvshow>').type, 'show');
});

test('bad markup does not stop the rest', () => {
  const n = parseNfo('junk <movie><title>A < B</title><plot>one<br>two</plot><genre>Drama</movie> trailing </oops>');
  assert.equal(n.title, 'A < B');
  assert.equal(n.summary, 'onetwo');
  assert.deepEqual(n.genres, ['Drama']);
  assert.equal(parseNfo('<movie><title>cut off').title, 'cut off');
});

test('not an nfo, or too big or deep, is null', () => {
  assert.equal(parseNfo('https://www.themoviedb.org/movie/1'), null);
  assert.equal(parseNfo(''), null);
  assert.equal(parseNfo(null), null);
  assert.equal(parseNfo('<movie>' + 'x'.repeat(1 << 20) + '</movie>'), null);
  assert.equal(parseNfo('<movie>' + '<a>'.repeat(40) + '</movie>'), null);
  assert.equal(parseNfo('<movie>' + '<a/>'.repeat(30000) + '</movie>'), null);
});

test('entities that a file defines are never expanded or read', () => {
  const n = parseNfo(`<?xml version="1.0"?><!DOCTYPE m [<!ENTITY x SYSTEM "file:///etc/passwd">]><movie><title>&x;</title><plot>&lol;&#0;&#xD800;ok</plot></movie>`);
  assert.equal(n.title, '&x;');
  assert.equal(n.summary, '&lol;ok');
});

test('long text is clipped', () => {
  const n = parseNfo(`<movie><title>${'t'.repeat(1000)}</title><plot>${'p'.repeat(9000)}</plot></movie>`);
  assert.equal(n.title.length, 300);
  assert.equal(n.summary.length, 4000);
});

test('hostile text without a closing bracket is parsed in linear time', () => {
  const t = Date.now();
  parseNfo('<movie><title>x</title>' + '<a'.repeat(100000));
  parseNfo('<movie>' + '<a '.repeat(80000) + '</movie>');
  assert.ok(Date.now() - t < 1000);
  assert.equal(parseNfo('<movie><title>a</title><br/><tag>k</tag></movie>').labels[0], 'k');
});

test('an album and an artist can carry a rating and a label', () => {
  const a = parseNfo('<album><title>Salt Roads</title><mpaa>R</mpaa><label>Sandbar</label><tag>x</tag></album>');
  assert.deepEqual([a.type, a.title, a.rating, a.studio, a.labels], ['album', 'Salt Roads', 'R', 'Sandbar', ['x']]);
  assert.equal(parseNfo('<artist><title>A</title></artist>').type, 'artist');
  assert.equal(parseNfo('<constructor><title>A</title></constructor>'), null);
});

test('a certificate with several parts keeps the strictest one, and an unknown part keeps it unknown', () => {
  const rated = (s) => parseNfo(`<movie><title>x</title><mpaa>${s}</mpaa></movie>`).rating;
  assert.equal(rated('US:R / UK:15'), 'R');
  assert.equal(rated('UK:15 / US:Rated R'), 'R');
  assert.equal(rated('Rated R|UK:12'), 'R');
  assert.equal(rated('United States:PG | Germany:FSK 16'), 'FSK 16');
  assert.equal(rated('US:R'), 'R');
  for (const s of ['US:R:G', 'US:R / G / nonsense', 'nonsense|G', `PG${' '.repeat(30)}x`, 'Rated Banana for strong language']) assert.equal(ageOf(rated(s)), null, s);
  // unrated, and at least as strict as the strictest of the others
  for (const [s, want] of [['NR / PG', 'NR / PG'], ['NR / PG / R', 'NR / R'], ['R/NR / PG', 'NR / R'], ['NR / NR / PG', 'NR / PG'], [`NR / PG${' '.repeat(20)}/ TV-MA`, 'NR / TV-MA'], ['NR', 'NR']]) assert.equal(rated(s), want, s);
});

test('long Kodi text after a known rating keeps only the rating', () => {
  const rated = (s) => parseNfo(`<movie><title>x</title><mpaa>${s}</mpaa></movie>`).rating;
  assert.equal(rated('Rated R for language'), 'R');
  assert.equal(rated('Rated PG-13 for intense violence'), 'PG-13');
  assert.equal(rated('Rated R for strong language and G'), 'R');
});

test('every tag up to the edit form limit is kept', () => {
  const tags = Array.from({ length: 60 }, (_, i) => `<tag>${i === 55 ? 'gore' : 't' + i}</tag>`).join('');
  assert.ok(parseNfo(`<movie><title>x</title>${tags}</movie>`).labels.includes('gore'));
});
