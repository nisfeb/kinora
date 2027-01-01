import { setTimeout as nap } from 'node:timers/promises';
import { HttpError } from '../http.js';
import { Unavailable } from '../ship.js';

const MAX_STREAMS = 64;
const DEVICE_STREAMS = 6;
const LOAD_MS = 10_000;

// Signing in, profiles, and the event stream.
export default function session(ctx) {
  const { auth, ship, mirror, scanner, rooms, photos } = ctx;
  // Behind a proxy every socket address is the proxy's, so with trustProxy the
  // client is the right-most X-Forwarded-For entry, the one the proxy added.
  const ip = (req) => (ctx.config.trustProxy && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress || '?';
  const obj = (b) => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'bad-request', 'Send a JSON object.');
    return b;
  };
  let streams = 0;
  const open = new Map(); // device id -> the end() of its streams, oldest first
  for (const src of [mirror, scanner, rooms, photos]) src?.setMaxListeners(MAX_STREAMS + 8);

  // The first sign-in is also what connects the gateway to its ship, so this can
  // be asked before the catalog has been read. An answer without profiles would
  // leave the owner with no owner area until a reload, so it waits for them.
  async function me({ req, res, who }) {
    const until = Date.now() + LOAD_MS;
    while (who && ship.state === 'ok' && !mirror.up && !req.socket.destroyed && Date.now() < until) await nap(50);
    who &&= auth.who(req);
    const out = { ship: ship.name ?? '', state: ship.state };
    if (who && out.state === 'ok' && !mirror.up) out.state = 'ship-down';
    if (!who) return ship.state === 'ok' ? { ...out, state: 'login' } : out;
    res.setHeader('set-cookie', auth.renew(req));
    let profiles = [];
    try {
      profiles = Object.entries(mirror.profiles())
        .filter(([id, p]) => who.device.owner || (!p.owner && who.device.profiles.includes(id)))
        .map(([id, p]) => ({ id, name: p.name, color: p.color, pin: auth.hasPin(id), owner: p.owner === true }));
    } catch (e) {
      if (!(e instanceof Unavailable)) throw e;
    }
    return { ...out, owner: who.owner, device: { id: who.device.id, name: who.device.name }, profile: who.pid, profiles };
  }

  // a device that signs out, or signs in anew, leaves no stream behind
  const leave = (id) => { auth.remove(id); ctx.plays?.drop?.(id); };

  async function login({ req, res, body, who }) {
    const { token } = await auth.login(obj(body).code, body.name, ip(req));
    if (who) leave(who.device.id);
    res.setHeader('set-cookie', auth.cookie(req, token));
    return { ok: true };
  }

  function logout({ req, res, who }) {
    if (who) leave(who.device.id);
    res.setHeader('set-cookie', auth.cookie(req, null));
    return { ok: true };
  }

  function poll({ req, res, params }) {
    const { state, token } = auth.poll(params.secret);
    if (token) res.setHeader('set-cookie', auth.cookie(req, token));
    return { state };
  }

  async function profile({ body, who }) {
    await auth.switch(who.device, obj(body).id, body.pin);
    return { ok: true, profile: body.id };
  }

  // What each event may tell a device is decided when it is sent, so a device
  // that was removed, or switched to another profile, stops hearing at once.
  function events({ req, res, who }) {
    const tabs = open.get(who.device.id) ?? new Set();
    for (const old of tabs) if (tabs.size >= DEVICE_STREAMS) old(); // the oldest goes: likely a dead tab
    if (streams >= MAX_STREAMS) throw new HttpError(429, 'slow-down', 'Too many event streams are open.');
    streams++;
    tabs.add(end);
    open.set(who.device.id, tabs);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    res.write('retry: 3000\n\n');
    const any = () => true;
    const mine = (w, e) => w.pid === e.pid;
    const owner = (w) => w.owner;
    // what the profile may be told of a room, or nothing. The agent says what it may see. The owner
    // also hears of a room whose film is not shared with us, as in /rooms/<pid>, and never which film.
    const room = (w, e) => mirror.visible(w.pid).then((v) => (w.owner || v.has(e.ref)) && { host: e.host, id: e.id, ...rooms.view(e, w.device.id) });
    const feeds = [
      [mirror, 'changed', 'library', any], [mirror, 'profiles', 'profiles', any], [mirror, 'stop', 'stop', owner],
      [mirror, 'watch', 'watch', mine], [mirror, 'lists', 'lists', mine],
      [mirror, 'shares', 'shares', owner], [scanner, 'scan', 'scan', owner],
      [rooms, 'room', 'room', room], [rooms, 'room-over', 'room-over', any],
      // photo libraries: who hears of a change is decided by the libraries that the profile may see
      [photos, 'changed', 'library', async (w, e) => photos.may(w, e.best !== false).includes(e.lib) && { lib: e.lib }], [photos, 'scan', 'photos', owner],
    ].filter(([src]) => src);
    const write = (event, data) => !done && res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // `allowed` may answer later, and with what to send. An answer that cannot be had tells nothing.
    const tell = (event, allowed, data = {}) => {
      const w = auth.who(req);
      if (!w) return end();
      const ok = allowed(w, data);
      if (!ok?.then) return void (ok && write(event, data));
      ok.then((d) => d && auth.who(req)?.pid === w.pid && write(event, d), () => {});
    };
    let soon = null;
    const subs = feeds.map(([src, name, event, allowed]) => {
      // A scan changes the catalog many times a second, so those are gathered.
      const f = event === 'library' && src === mirror
        ? () => { soon ??= setTimeout(() => { soon = null; tell(event, allowed); }, 250); }
        : (data) => tell(event, allowed, data);
      src.on(name, f);
      return [src, name, f];
    });
    const beat = setInterval(() => res.write(': ping\n\n'), 25_000);
    let done = false;
    function end() {
      if (done) return;
      done = true;
      streams--;
      tabs.delete(end);
      if (!tabs.size) open.delete(who.device.id);
      clearInterval(beat);
      clearTimeout(soon);
      for (const [src, name, f] of subs) src.off(name, f);
      res.end();
    }
    req.on('close', end);
    res.on('close', end);
  }

  return [
    ['GET', '/api/me', 'none', me],
    ['POST', '/api/login', 'none', login],
    ['POST', '/api/logout', 'none', logout],
    ['POST', '/api/pair', 'none', ({ req, body }) => auth.pair(obj(body).name, ip(req))],
    ['GET', '/api/pair/:secret', 'none', poll],
    ['POST', '/api/profile', 'device', profile],
    ['GET', '/api/events', 'device', events],
  ];
}
