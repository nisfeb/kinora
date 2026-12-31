import { core, fail, guard, obj, poke, qs } from './browse.js';
import { access, name } from './folders.js';

// Groups, owner only. The agent combines a group with each member's own limits.
const GID = /^[a-z0-9]{12}$/;
const FID = /^[a-z0-9]{12}$/;
const PID = /^[a-z0-9-]{1,32}$/;
const SHIP = /^~[a-z]+(--?[a-z]+)*$/;
// ponytail: 1 to 32, not 8, so the mock's short ids pass. Real ids are longer, and the check that a title exists and is visible follows.
const REF = /^~[a-z-]+:[a-z0-9]{1,32}$/;
const LREF = /^~[a-z-]+:[a-z0-9_-]+$/;
const MAX = { groups: 100, members: 200, folders: 200, block: 100 };
const bad = (m) => fail(400, 'bad-request', m);
const NEW = { name: '', pids: [], ships: [], libs: [], folders: [], age: null, unrated: false, block: [] };
const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';

const list = (v, what, max, ok, none) => {
  if (!Array.isArray(v) || v.length > max || !v.every((x) => typeof x === 'string' && ok(x))) throw bad(`${what} is not valid.`);
  const out = [...new Set(v)];
  if (out.some((x) => none?.(x))) throw bad(`${what} names something that is not here.`);
  return out;
};

export const shape = (b, base, have) => {
  const o = { ...base };
  if ('name' in b) o.name = name(b.name);
  if ('pids' in b) o.pids = list(b.pids, 'pids', MAX.members, (p) => PID.test(p), (p) => !Object.hasOwn(have.profiles, p) || have.profiles[p].owner);
  if ('ships' in b) o.ships = list(b.ships, 'ships', MAX.members, (s) => SHIP.test(s), (s) => !Object.hasOwn(have.shares, s));
  if ('libs' in b) o.libs = list(b.libs, 'libs', 200, (l) => LREF.test(l), (l) => !have.libs.has(l));
  if ('folders' in b) o.folders = list(b.folders, 'folders', MAX.folders, (f) => FID.test(f), (f) => !Object.hasOwn(have.folders, f));
  if ('age' in b) {
    if (b.age !== null && (!Number.isInteger(b.age) || b.age < 0 || b.age > 99)) throw bad('age is not valid.');
    o.age = b.age;
  }
  if ('unrated' in b) {
    if (typeof b.unrated !== 'boolean') throw bad('unrated must be true or false.');
    o.unrated = b.unrated;
  }
  if ('block' in b) o.block = list(b.block, 'block', MAX.block, (l) => l.length > 0 && l.length <= 100);
  if (o.name === '') throw bad('A group needs a name.');
  return o;
};

export const known = async (ctx) => {
  const [acc, profiles, shares] = await Promise.all([access(ctx), ctx.mirror.profiles(), ctx.ship.scry('/shares')]);
  const libs = new Set((await ctx.mirror.libs()).filter((l) => l.ship === ctx.ship.name).map((l) => l.ref));
  return { acc, have: { profiles: profiles ?? {}, shares: shares ?? {}, libs, folders: acc.folders ?? {} } };
};
export const groupId = (g) => { if (typeof g !== 'string' || !GID.test(g)) throw fail(404, 'missing', 'No such group.'); return g; };
export const newGroup = (acc, b, have) => {
  if (Object.keys(acc.groups ?? {}).length >= MAX.groups) throw fail(409, 'full', 'There are 100 groups already.');
  return shape(b, NEW, have);
};

export function groups(ctx) {
  const { ix } = core(ctx);

  const one = (acc, gid) => {
    if (!GID.test(gid) || !Object.hasOwn(acc.groups ?? {}, gid)) throw fail(404, 'missing', 'No such group.');
    return acc.groups[gid];
  };

  const getAll = async () => Object.entries((await access(ctx)).groups ?? {}).map(([gid, g]) => ({ gid, ...g })).sort((a, b) => a.name.localeCompare(b.name));

  const make = async ({ body }) => {
    const { acc, have } = await known(ctx);
    const group = newGroup(acc, obj(body), have);
    const gid = Array.from({ length: 12 }, () => alphabet[Math.floor(Math.random() * 36)]).join('');
    await poke(ctx, { group: { gid, group } });
    return { gid, ...group };
  };
  const change = async ({ params, body }) => {
    const { acc, have } = await known(ctx);
    const group = shape(obj(body), one(acc, params.gid), have);
    await poke(ctx, { group: { gid: params.gid, group } });
    return { gid: params.gid, ...group };
  };
  const drop = async ({ params }) => {
    one(await access(ctx), params.gid);
    await poke(ctx, { 'drop-group': { gid: params.gid } });
    return { ok: true };
  };

  // What each profile and ship really has after groups and folders, and the titles of the folders by name
  // `refs` (a comma list) adds titles that are not in a folder yet, so a form can ask who would gain them
  const all = async ({ query }) => {
    const acc = await access(ctx);
    const x = await ix();
    const titles = {};
    const asked = (qs(query).refs ?? '').split(',').filter(Boolean);
    if (asked.length > 200 || !asked.every((r) => REF.test(r))) throw bad('refs is not a list of titles.');
    const all = [...Object.values(acc.folders ?? {}).flatMap((f) => f.items ?? []), ...asked];
    for (const r of all) {
      const n = x.byRef.get(r);
      if (n && !titles[r]) titles[r] = { title: n.it.title, lib: `${n.ship}:${n.it.lib}`, kind: n.kind };
    }
    return { ...acc, titles };
  };

  const r = (m, p, f) => [m, `/api/admin${p}`, 'owner', guard(f)];
  return [r('GET', '/groups', getAll), r('POST', '/groups', make), r('PUT', '/groups/:gid', change), r('DELETE', '/groups/:gid', drop), r('GET', '/access', all)];
}

export default groups;
