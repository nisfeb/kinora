import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { until } from './testing/fake-ship.js';
import { profile, rig } from './testing/rig.js';

const reqWith = (token) => ({ headers: { cookie: token ? `kinora=${token}` : '' } });
const sha = (s) => createHash('sha256').update(s).digest('hex');

async function withProfiles(t) {
  const r = await rig(t);
  await r.ship.poke({ profile: { pid: 'kid', profile: profile('Kid') } });
  await r.ship.poke({ profile: { pid: 'teen', profile: profile('Teen') } });
  await r.ship.poke({ profile: { pid: 'mom', profile: profile('Mom', { owner: true }) } });
  await until(() => r.mirror.profiles().mom);
  return r;
}
const status = (p) => p.then(() => 200, (e) => e.status ?? e.code ?? String(e));

test('owner login: the ship checks the code, the token is stored hashed', async (t) => {
  const { auth, db } = await rig(t);
  await assert.rejects(auth.login('wrong-code', 'x', '1.1.1.1'), { status: 401 });
  await assert.rejects(auth.login(undefined, 'x', '1.1.1.1'), { status: 400 });
  const { token, id } = await auth.login('lidlut-tabwed-pillex-ridrup', 'My laptop', '1.1.1.1');
  const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
  assert.equal(row.token, sha(token));
  assert.ok(!JSON.stringify(row).includes(token));
  assert.equal(row.owner, 1);
  const who = auth.who(reqWith(token));
  assert.deepEqual(who, { device: { id, name: 'My laptop', owner: true, profiles: [] }, owner: true, pid: 'owner' });
  assert.equal(auth.who(reqWith('x'.repeat(43))), null);
  assert.equal(auth.who(reqWith('')), null);
  assert.equal(auth.who({ headers: {} }), null);
});

test('who: owner needs an owner profile, and is false when profiles are unreadable', async (t) => {
  const { auth, fake, ship } = await withProfiles(t);
  const { token } = await auth.login(fake.code, 'a', '1.1.1.1');
  await auth.switch(auth.who(reqWith(token)).device, 'kid');
  assert.equal(auth.who(reqWith(token)).owner, false);
  assert.equal(auth.who(reqWith(token)).pid, 'kid');
  await auth.switch(auth.who(reqWith(token)).device, 'owner');
  assert.equal(auth.who(reqWith(token)).owner, true);
  await fake.stop();
  await until(() => !ship.up);
  assert.equal(auth.who(reqWith(token)).owner, false);
  await fake.start();
});

test('login attempts: limited per address and overall, parallel tries count', async (t) => {
  const { auth, fake } = await rig(t);
  const wrong = await Promise.all(Array.from({ length: 10 }, () => status(auth.login('bad', 'x', '2.2.2.2'))));
  assert.equal(wrong.filter((s) => s === 401).length, 5);
  assert.equal(wrong.filter((s) => s === 429).length, 5);
  // the right code is refused too while the address is locked out
  assert.equal(await status(auth.login(fake.code, 'x', '2.2.2.2')), 429);
  // another address is fine until the overall limit
  assert.equal(await status(auth.login(fake.code, 'x', '3.3.3.3')), 200);
  // a few strangers do not lock the owner out
  for (let i = 0; i < 10; i++) for (let k = 0; k < 5; k++) await status(auth.login('nope', 'x', `9.9.9.${i}`));
  assert.equal(await status(auth.login(fake.code, 'x', '4.4.4.4')), 200);
  for (let i = 10; i < 40; i++) for (let k = 0; k < 5; k++) await status(auth.login('nope', 'x', `9.9.9.${i}`));
  assert.equal(await status(auth.login(fake.code, 'x', '4.4.4.4')), 429);
});

test('a code the ship refuses does not make a device', async (t) => {
  const { auth, db } = await rig(t);
  await status(auth.login('wrong', 'x', '1.1.1.1'));
  assert.equal(db.prepare('SELECT count(*) AS n FROM devices').get().n, 0);
});

test('pairing: look-alike free codes, owner approval, handover that can be repeated for a minute', async (t) => {
  const { auth } = await withProfiles(t);
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const { code } = auth.pair('x', `10.0.0.${i}`);
    assert.match(code, /^[A-HJKMNP-Z2-9]{6}$/);
    seen.add(code);
  }
  assert.equal(seen.size, 40);
  const { code, poll } = auth.pair("Kid's tablet", '5.5.5.5');
  assert.deepEqual(auth.poll(poll), { state: 'waiting' });
  assert.deepEqual(auth.poll('nonsense'), { state: 'gone' });
  assert.throws(() => auth.approve('ZZZZZZ', { profiles: ['kid'] }), { status: 404 });
  assert.throws(() => auth.approve(code, { profiles: [] }), { status: 400 });
  assert.throws(() => auth.approve(code, { profiles: ['mom'] }), { status: 400 });
  assert.throws(() => auth.approve(code, { profiles: ['ghost'] }), { status: 400 });
  assert.throws(() => auth.approve(code, { profiles: ['__proto__'] }), { status: 400 });
  assert.deepEqual(auth.poll(poll), { state: 'waiting' });
  auth.approve(code.toLowerCase().replace(/^(...)/, '$1-'), { profiles: ['kid', 'teen'], name: 'Hallway' });
  const done = auth.poll(poll);
  assert.equal(done.state, 'ok');
  assert.deepEqual(auth.poll(poll), done); // a lost answer is asked again with the same secret
  assert.equal(auth.devices().length, 1);
  const who = auth.who(reqWith(done.token));
  assert.deepEqual(who, { device: { id: who.device.id, name: 'Hallway', owner: false, profiles: ['kid', 'teen'] }, owner: false, pid: null });
  assert.equal(auth.devices().length, 1);
  assert.equal(auth.remove(who.device.id), true);
  assert.equal(auth.who(reqWith(done.token)), null);
});

test('pairing requests are limited per address and in number', async (t) => {
  const { auth } = await rig(t);
  for (let i = 0; i < 10; i++) auth.pair('x', '6.6.6.6');
  assert.throws(() => auth.pair('x', '6.6.6.6'), { status: 429 });
  for (let i = 0; i < 10; i++) assert.throws(() => auth.approve('QQQQQQ', { profiles: ['kid'] }), { status: i < 10 ? 404 : 429 });
  assert.throws(() => auth.approve('QQQQQQ', { profiles: ['kid'] }), { status: 429 });
});

test('a managed device only gets its own profiles, never an owner one', async (t) => {
  const { auth } = await withProfiles(t);
  const { code, poll } = auth.pair('t', '7.7.7.7');
  auth.approve(code, { profiles: ['kid'] });
  const token = auth.poll(poll).token;
  const device = auth.who(reqWith(token)).device;
  await auth.switch(device, 'kid');
  assert.equal(auth.who(reqWith(token)).pid, 'kid');
  for (const pid of ['teen', 'mom', 'owner', 'ghost', '__proto__', undefined, 5]) {
    await assert.rejects(auth.switch(device, pid), { status: 403 }, String(pid));
  }
  assert.equal(auth.who(reqWith(token)).pid, 'kid');
  // an owner device may use any profile, and a managed profile there cannot administer
  const own = await auth.login('lidlut-tabwed-pillex-ridrup', 'o', '8.8.8.8');
  const od = auth.who(reqWith(own.token)).device;
  await auth.switch(od, 'teen');
  assert.equal(auth.who(reqWith(own.token)).owner, false);
});

test('PINs: scrypt, constant-time check, limited per device and overall', async (t) => {
  const { auth, db } = await withProfiles(t);
  await assert.rejects(auth.setPin('kid', '12'), { status: 400 });
  await auth.setPin('kid', '4821');
  const hash = db.prepare("SELECT hash FROM pins WHERE pid = 'kid'").get().hash;
  assert.match(hash, /^[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.ok(!hash.includes('4821'));
  assert.equal(auth.hasPin('kid'), true);
  assert.equal(auth.hasPin('teen'), false);

  const { code, poll } = auth.pair('t', '7.7.7.7');
  auth.approve(code, { profiles: ['kid', 'teen'] });
  const { token } = { token: auth.poll(poll).token };
  const device = auth.who(reqWith(token)).device;
  await assert.rejects(auth.switch(device, 'kid'), { error: 'pin' });
  await assert.rejects(auth.switch(device, 'kid', ''), { error: 'pin' });
  await assert.rejects(auth.switch(device, 'kid', '0000'), { error: 'bad-pin' });
  await auth.switch(device, 'kid', '4821');
  assert.equal(auth.who(reqWith(token)).pid, 'kid');
  await auth.switch(device, 'teen');

  // five wrong tries in parallel use up the device's allowance, the right PIN then waits
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => status(auth.switch(device, 'kid', `99${i}9`))));
  assert.equal(results.filter((s) => s === 403).length, 4);
  assert.equal(results.filter((s) => s === 429).length, 4);
  assert.equal(await status(auth.switch(device, 'kid', '4821')), 429);

  await auth.setPin('kid', null);
  assert.equal(auth.hasPin('kid'), false);
  await auth.switch(device, 'kid');
});

test('a removed profile leaves the devices, and a new one with its id is not theirs', async (t) => {
  const { auth, ship, mirror } = await withProfiles(t);
  await auth.setPin('kid', '4821');
  const first = auth.pair('t', '7.7.7.7'), second = auth.pair('u', '7.7.7.7');
  auth.approve(first.code, { profiles: ['kid', 'teen'] });
  auth.approve(second.code, { profiles: ['kid', 'teen'] });
  const { token } = auth.poll(first.poll);
  await auth.switch(auth.who(reqWith(token)).device, 'kid', '4821');
  await ship.poke({ 'drop-profile': { pid: 'kid' } });
  auth.dropProfile('kid');
  await until(() => !mirror.profiles().kid);
  await ship.poke({ profile: { pid: 'kid', profile: profile('Another kid') } });
  await until(() => mirror.profiles().kid);
  assert.equal(auth.hasPin('kid'), false);
  for (const x of [token, auth.poll(second.poll).token]) { // the second was approved and not yet handed over
    const who = auth.who(reqWith(x));
    assert.equal(who.pid, null);
    assert.deepEqual(who.device.profiles, ['teen']);
    await assert.rejects(auth.switch(who.device, 'kid'), { error: 'forbidden' });
  }
});

test('the PIN of an owner profile keeps a child from switching back', async (t) => {
  const { auth } = await withProfiles(t);
  await auth.setPin('owner', '2468');
  const { token } = await auth.login('lidlut-tabwed-pillex-ridrup', 'o', '8.8.8.8');
  const device = auth.who(reqWith(token)).device;
  await auth.switch(device, 'kid');
  await assert.rejects(auth.switch(device, 'owner'), { error: 'pin' });
  await auth.switch(device, 'owner', '2468');
  assert.equal(auth.who(reqWith(token)).owner, true);
});

test('cookie header', async (t) => {
  const { auth } = await rig(t);
  const c = auth.cookie({ headers: {} }, 'abc');
  assert.match(c, /^kinora=abc; HttpOnly; SameSite=Strict; Path=\//);
  assert.ok(!c.includes('Secure'));
  assert.ok(auth.cookie({ headers: { 'x-forwarded-proto': 'https' } }, 'abc').includes('Secure'));
  assert.match(auth.cookie({ headers: {} }, null), /Max-Age=0/);
});

test('a device loses a profile that is removed, or that becomes an owner profile', async (t) => {
  const { auth, ship, mirror } = await withProfiles(t);
  const { code, poll } = auth.pair('tablet', '5.5.5.5');
  auth.approve(code, { profiles: ['kid', 'teen'] });
  const { token } = auth.poll(poll);
  const who = () => auth.who(reqWith(token));
  await auth.switch(who().device, 'kid');
  assert.equal(who().pid, 'kid');
  await ship.poke({ profile: { pid: 'kid', profile: profile('Kid', { owner: true }) } });
  await until(() => mirror.profiles().kid.owner);
  assert.deepEqual([who().pid, who().owner], [null, false]);
  await ship.poke({ profile: { pid: 'kid', profile: profile('Kid') } });
  await until(() => !mirror.profiles().kid.owner);
  assert.equal(who().pid, 'kid');
  await ship.poke({ profile: { pid: 'kid', profile: null } });
  await until(() => !mirror.profiles().kid);
  assert.equal(who().pid, null);
});

test('strangers who ask for codes do not stop the owner from approving one', async (t) => {
  const { auth } = await withProfiles(t);
  const { code } = auth.pair('tablet', '5.5.5.5');
  for (let i = 0; i < 59; i++) auth.pair('x', `10.0.0.${i}`);
  assert.throws(() => auth.pair('x', '10.0.1.1'), { status: 429 });
  auth.approve(code, { profiles: ['kid'] });
});

test('a database that cannot be written does not sign anyone out', async (t) => {
  const { auth, db, fake } = await withProfiles(t);
  const { token } = await auth.login(fake.code, 'a', '1.1.1.1');
  db.prepare('UPDATE devices SET seen = 0').run();
  db.exec('PRAGMA query_only = 1');
  assert.equal(auth.who(reqWith(token)).owner, true);
});

test('a handed-over token is kept for a minute only', async (t) => {
  const { auth } = await withProfiles(t);
  t.mock.timers.enable({ apis: ['Date'] });
  const { code, poll } = auth.pair('t', '5.5.5.5');
  auth.approve(code, { profiles: ['kid'] });
  const first = auth.poll(poll);
  t.mock.timers.tick(59_000);
  assert.deepEqual(auth.poll(poll), first);
  t.mock.timers.tick(2_000);
  assert.deepEqual(auth.poll(poll), { state: 'gone' });
  assert.equal(auth.devices().length, 1);
});

test('a pairing code expires after ten minutes, for approve and for poll', async (t) => {
  const { auth } = await withProfiles(t);
  t.mock.timers.enable({ apis: ['Date'] });
  const a = auth.pair('a', '5.5.5.5'), b = auth.pair('b', '5.5.5.6');
  t.mock.timers.tick(10 * 60_000);
  auth.approve(a.code, { profiles: ['kid'] }); // exactly ten minutes still counts
  t.mock.timers.tick(1);
  assert.throws(() => auth.approve(b.code, { profiles: ['kid'] }), { status: 404 });
  assert.deepEqual(auth.poll(b.poll), { state: 'gone' });
  const c = auth.pair('c', '5.5.5.7');
  auth.approve(c.code, { profiles: ['kid'] });
  t.mock.timers.tick(10 * 60_000 + 1);
  assert.deepEqual(auth.poll(c.poll), { state: 'gone' }); // approved, but not fetched in time
  assert.equal(auth.devices().length, 0);
});

test('PINs and login codes have a length cap', async (t) => {
  const { auth, fake } = await withProfiles(t);
  await assert.rejects(auth.setPin('kid', 'x'.repeat(65)), { status: 400 });
  await auth.setPin('kid', 'x'.repeat(64));
  const own = await auth.login(fake.code, 'o', '8.8.8.8');
  const device = auth.who(reqWith(own.token)).device;
  await assert.rejects(auth.switch(device, 'kid', 'x'.repeat(65)), { error: 'pin' });
  await assert.rejects(auth.login('x'.repeat(101), 'o', '8.8.8.8'), { status: 400 });
  await auth.switch(device, 'kid', 'x'.repeat(64));
});

test('a right code or PIN gives its try back, even when other tries are in between', async (t) => {
  const { auth, fake } = await withProfiles(t);
  for (let i = 0; i < 8; i++) await auth.login(fake.code, 'o', '8.8.8.8'); // the limit is 5 wrong tries
  await auth.setPin('kid', '4821');
  const a = auth.who(reqWith((await auth.login(fake.code, 'a', '1.1.1.1')).token)).device;
  const b = auth.who(reqWith((await auth.login(fake.code, 'b', '1.1.1.2')).token)).device;
  for (let i = 0; i < 7; i++) { // two switches at once: the second try is taken while the first is checked
    await Promise.all([auth.switch(a, 'kid', '4821'), auth.switch(a, 'kid', '4821'), auth.switch(b, 'kid', '4821')]);
  }
});
