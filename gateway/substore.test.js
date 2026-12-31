import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drop, fileOf, hashOf, langOf, listed, MAX_BYTES, offered, put, SUBS_TO_FRIENDS, textOf } from './substore.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'ksubstore-'));
const HASH = '0123456789abcdef';
const CUE = '1\n00:00:01,000 --> 00:00:02,000\nCaf\u00e9\n';

test('a language is a code and nothing else, and comes out in one form', () => {
  for (const [a, b] of [['en', 'en'], ['EN', 'en'], ['pt-br', 'pt-BR'], ['zh-CN', 'zh-CN'], ['fil', 'fil']]) assert.equal(langOf(a), b);
  for (const bad of ['', 'e', 'english', '../x', 'en/x', 'en.srt', 'en-', 'en-USA', 'en\u0000', ' en', 'en ', 'e\u0301n', 'e1', null, undefined, 5, ['en'], {}]) assert.equal(langOf(bad), null, String(bad));
});

test('a file id is a whole positive number, as a number or as plain digits', () => {
  for (const [a, b] of [[7, 7], ['7', 7], ['9007199254740', 9007199254740], [1e12, 1e12]]) assert.equal(fileOf(a), b);
  for (const bad of [0, -1, 1.5, '1e3', ' 12', '12 ', '012', '0', '-3', '1.0', '', '0x10', 1e13, 2 ** 60, NaN, Infinity, [1], ['1'], {}, null, undefined, true, '१२', '9'.repeat(14)]) assert.equal(fileOf(bad), null, String(bad));
});

test('the hash of a film is its size plus the 64-bit words of its first and last 64 KB', async () => {
  const dir = tmp();
  const b = Buffer.alloc(3 * 65536 + 5);
  for (let i = 0; i < b.length; i++) b[i] = (i * 31 + (i >> 8)) & 255;
  writeFileSync(join(dir, 'f'), b);
  const word = (buf, o) => { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(buf[o + i]); return v; };
  let want = BigInt(b.length);
  for (const from of [0, b.length - 65536]) for (let o = 0; o < 65536; o += 8) want += word(b, from + o);
  want &= (1n << 64n) - 1n;
  assert.equal(await hashOf(join(dir, 'f'), b.length, 1), want.toString(16).padStart(16, '0'));
  // a short file and an empty one give a hash and do not fail
  writeFileSync(join(dir, 's'), 'abc');
  assert.match(await hashOf(join(dir, 's'), 3, 1), /^[0-9a-f]{16}$/);
  writeFileSync(join(dir, 'e'), '');
  assert.equal(await hashOf(join(dir, 'e'), 0, 1), '0'.repeat(16));
  rmSync(dir, { recursive: true });
});

test('what is kept is listed oldest first, and only files with exactly the right name', async () => {
  const root = tmp();
  await put(root, HASH, 'en', 900, CUE);
  await put(root, HASH, 'de', 1, CUE);
  await put(root, HASH, 'en', 20, CUE);
  const d = join(root, HASH);
  assert.deepEqual((await listed(root, HASH)).map((x) => [x.lang, x.file]), [['en', 900], ['de', 1], ['en', 20]], 'a new one is last, whatever its name');
  // a clock that went back does not put a new one in the middle
  utimesSync(join(d, 'en.20.srt'), 1, 1);
  await put(root, HASH, 'fr', 3, CUE);
  assert.equal((await listed(root, HASH)).at(-1).file, 3);
  for (const n of ['en.5.srt.part', 'EN.5.srt', 'en.05.srt', 'en.5.SRT', 'en.5.srt~', '.en.5.srt', 'en.5.txt', 'en..srt', 'english.5.srt', 'en.5.5.srt', '.abc.part']) writeFileSync(join(d, n), CUE);
  symlinkSync(join(d, 'en.900.srt'), join(d, 'xx.7.srt'));
  mkdirSync(join(d, 'xx.8.srt'));
  assert.deepEqual((await listed(root, HASH)).map((x) => x.name), ['en.20.srt', 'en.900.srt', 'de.1.srt', 'fr.3.srt']);
  assert.deepEqual(await listed(root, 'nothing'), []);
  mkdirSync(join(root, 'inner'));
  writeFileSync(join(root, 'en.1.srt'), CUE);
  assert.deepEqual(await listed(join(root, 'inner'), '..'), [], 'a hash cannot lead out of the folder');
  // the clock is behind a file that is there: the new one is still last
  const future = Date.now() / 1000 + 86400;
  utimesSync(join(d, 'fr.3.srt'), future, future);
  await put(root, HASH, 'es', 4, CUE);
  assert.equal((await listed(root, HASH)).at(-1).file, 4);
  assert.deepEqual(await listed(root, '../' + HASH), []);
  assert.deepEqual(await listed(root, '0123456789ABCDEF'), []);
  rmSync(root, { recursive: true });
});

test('a file is whole or not there: a failed write leaves no part file and no name', async () => {
  const root = tmp();
  const d = join(root, HASH);
  mkdirSync(join(d, 'en.5.srt'), { recursive: true }); // the rename onto this fails
  writeFileSync(join(d, 'en.5.srt', 'x'), '1');
  await assert.rejects(put(root, HASH, 'en', 5, CUE));
  assert.deepEqual(readdirSync(d), ['en.5.srt'], 'no part file is left');
  assert.deepEqual(await listed(root, HASH), []);
  // what a crash leaves is never offered, and an old one is swept by the next write
  writeFileSync(join(d, '.dead.part'), '1\n00:00:01,000 --> 00:0');
  utimesSync(join(d, '.dead.part'), 1, 1);
  writeFileSync(join(d, '.fresh.part'), 'x');
  await put(root, HASH, 'en', 6, CUE);
  assert.deepEqual(readdirSync(d).sort(), ['.fresh.part', 'en.5.srt', 'en.6.srt']);
  assert.equal(readFileSync(join(d, 'en.6.srt'), 'utf8'), CUE);
  assert.equal(((await import('node:fs')).statSync(join(d, 'en.6.srt')).mode & 0o077), 0, 'private');
  rmSync(root, { recursive: true });
});

test('nothing but a checked name can be written or removed', async () => {
  const root = tmp();
  writeFileSync(join(root, 'keep'), 'x');
  for (const [h, l, f] of [['../x', 'en', 1], [HASH, '../x', 1], [HASH, 'en', '1e3'], [HASH, 'en', 0], [HASH, 'EN', 1], [HASH, 'en/..', 1], ['', 'en', 1], [HASH.toUpperCase(), 'en', 1], [HASH, 'en', '5']]) {
    await assert.rejects(put(root, h, l, f, CUE), /bad name/, [h, l, f].join());
    await assert.rejects(drop(root, h, l, f), /bad name/);
  }
  assert.deepEqual(readdirSync(root), ['keep']);
  assert.equal(await drop(root, HASH, 'en', 5), false);
  await put(root, HASH, 'en', 5, CUE);
  assert.equal(await drop(root, HASH, 'en', 5), true);
  assert.equal(await drop(root, HASH, 'en', 5), false);
  rmSync(root, { recursive: true });
});

test('text: UTF-8 stays, UTF-16 and Windows text become UTF-8, and what is no subtitle is refused', () => {
  const u16 = (s, le = true) => { const b = Buffer.from(s, 'utf16le'); return Buffer.concat([Buffer.from(le ? [0xff, 0xfe] : [0xfe, 0xff]), le ? b : Buffer.from(b).swap16()]); };
  assert.equal(textOf(Buffer.from(CUE)), CUE);
  assert.equal(textOf(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(CUE)])), CUE, 'a byte order mark goes');
  assert.equal(textOf(u16(CUE)), CUE);
  assert.equal(textOf(u16(CUE, false)), CUE);
  assert.equal(textOf(Buffer.from(CUE.replace('\u00e9', '\xe9'), 'latin1'), 'fr'), CUE, 'Windows text');
  assert.equal(textOf(Buffer.from('1\r\n00:01.000 --> 00:02.000\r\nx')), null, 'a cue needs hours');
  assert.equal(textOf(Buffer.from('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nx')) !== null, true);
  const no = {
    empty: Buffer.alloc(0), html: Buffer.from('<html><body>Error</body></html>'), text: Buffer.from('just words'),
    zip: Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from(CUE)]), gzip: Buffer.concat([Buffer.from([0x1f, 0x8b, 8]), Buffer.from(CUE)]),
    rar: Buffer.concat([Buffer.from('Rar!'), Buffer.from(CUE)]), sevenz: Buffer.concat([Buffer.from([0x37, 0x7a, 0xbc, 0xaf]), Buffer.from(CUE)]), bz: Buffer.concat([Buffer.from('BZh9'), Buffer.from(CUE)]),
    nul: Buffer.from(CUE + '\u0000'), binary: Buffer.concat([Buffer.from(CUE), Buffer.from([0, 1, 2, 0xff])]),
    big: Buffer.concat([Buffer.from(CUE), Buffer.alloc(MAX_BYTES, 65)]),
  };
  for (const [k, b] of Object.entries(no)) assert.equal(textOf(b), null, k);
  assert.equal(textOf(null), null);
  assert.equal(textOf(Buffer.concat([Buffer.from(CUE), Buffer.alloc(MAX_BYTES - CUE.length - 1, 65)])) !== null, true);
});

test('the one condition for friends: off, and both answers can be tried', () => {
  assert.equal(SUBS_TO_FRIENDS, false);
  assert.equal(offered({ remote: false }), true);
  assert.equal(offered({ remote: true }), false);
  assert.equal(offered({ remote: true }, true), true);
  assert.equal(offered({ remote: false }, false), true);
});

test('a file in an old code page is read by the language, and a few bad bytes do not spoil good UTF-8', async () => {
  const { textOf } = await import('./substore.js');
  const cue = (t) => `1\n00:00:01,000 --> 00:00:02,000\n${t}\n`;
  const cp1251 = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]); // Привет
  assert.match(textOf(Buffer.concat([Buffer.from(cue('')).subarray(0, 32), cp1251, Buffer.from('\n')]), 'ru'), /Привет/);
  const cp1250 = Buffer.from([0x5a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6]); // Zażółć
  assert.match(textOf(Buffer.concat([Buffer.from(cue('')).subarray(0, 32), cp1250, Buffer.from('\n')]), 'pl'), /Zażółć/);
  assert.match(textOf(Buffer.concat([Buffer.from(cue('')).subarray(0, 32), Buffer.from([0xe9]), Buffer.from('\n')]), 'fr-CA'), /é/);
  const mostly = Buffer.concat([Buffer.from(cue('Zażółć gęślą jaźń, don')), Buffer.from([0x92]), Buffer.from('t')]);
  assert.match(textOf(mostly, 'ru'), /Zażółć gęślą jaźń/, 'the good UTF-8 stays whatever the language');
});

test('old code pages by language, with real bytes, and no garbage for a language that is not known', () => {
  const cue = (...x) => Buffer.concat([Buffer.from('1\n00:00:01,000 --> 00:00:02,000\n'), Buffer.from(x), Buffer.from('\n')]);
  const line = (b, lang) => textOf(b, lang)?.split('\n')[2];
  assert.equal(line(cue(0xc4, 0xe3, 0xba, 0xc3), 'zh'), '\u4f60\u597d');
  assert.equal(line(cue(0xc4, 0xe3, 0xba, 0xc3), 'zh-CN'), '\u4f60\u597d');
  assert.equal(line(cue(0xa7, 0x41, 0xa6, 0x6e), 'zh-TW'), '\u4f60\u597d');
  assert.equal(line(cue(0xa7, 0x41, 0xa6, 0x6e), 'zh-HK'), '\u4f60\u597d');
  assert.equal(line(cue(0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd), 'ja'), '\u3053\u3093\u306b\u3061\u306f');
  assert.equal(line(cue(0xbe, 0xc8, 0xb3, 0xe7), 'ko'), '\uc548\ub155');
  assert.equal(line(cue(0xca, 0xc7, 0xd1, 0xca, 0xb4, 0xd5), 'th'), '\u0e2a\u0e27\u0e31\u0e2a\u0e14\u0e35');
  assert.equal(line(cue(0xc0, 0xfe), 'lt'), '\u0104\u017e');
  assert.equal(line(cue(0xc0, 0xfe), 'lv'), '\u0104\u017e');
  assert.equal(line(cue(0xea), 'vi'), '\u00ea');
  assert.equal(line(cue(0xe9), 'fr'), '\u00e9');
  assert.equal(textOf(cue(0xe9), 'xx'), null, 'a language with no known page is refused, not stored as garbage');
  assert.equal(textOf(cue(0xe9), undefined), null);
  assert.equal(textOf(cue(0xc4, 0xe3, 0xba), 'zh'), null, 'a cut multi-byte character is refused');
  assert.equal(line(Buffer.from(CUE), 'xx'), 'Caf\u00e9', 'UTF-8 needs no page');
});
