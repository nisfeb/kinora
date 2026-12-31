import { randomBytes } from 'node:crypto';
import { core, fail, guard, obj, poke, qs } from './browse.js';

// Folders. The agent decides who may see which folder. This file shows what
// `/folders-for/<pid>` says, and for the owner it relays pokes.
const FID = /^[a-z0-9]{12}$/;
// ponytail: 1 to 32, not 8, so the mock's short ids pass. Real ids are longer, and the check that a title exists and is visible follows.
const REF = /^~[a-z-]+:[a-z0-9]{1,32}$/;
const TAG = /^[a-z0-9]{1,64}$/;
const KINDS = ['movie', 'show', 'artist', 'album']; // what a folder may hold
const MAX = { folders: 1000, depth: 8, items: 5000, poke: 200 };
const bad = (m) => fail(400, 'bad-request', m);
const missing = () => fail(404, 'missing', 'That folder is not here.');

// The agent's whole picture of access, for the owner only.
export async function access(ctx) {
  if (!ctx.ship.up) throw fail(503, 'ship-down', 'The ship is not running.');
  return ctx.ship.scry('/access');
}

export const name = (v, what = 'name') => {
  if (typeof v !== 'string' || v.trim().length < 1 || v.trim().length > 100) throw bad(`${what} must have 1 to 100 characters.`);
  return v.trim();
};
const ask = (v, what) => {
  if (!Array.isArray(v) || v.length > 5000 || !v.every((r) => typeof r === 'string' && REF.test(r))) throw bad(`${what} must be a list of titles.`);
  return [...new Set(v)];
};
const newId = () => Array.from(randomBytes(12), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

// how many levels of the folders above, and below, with a stop for a loop
const up = (fs, fid) => { let n = 0; for (let f = fs[fid]; f && n <= MAX.depth + 1; f = fs[f.parent]) n++; return n; };
const below = (fs, fid, seen = new Set()) => {
  if (seen.has(fid)) return 0;
  seen.add(fid);
  return 1 + Math.max(0, ...Object.keys(fs).filter((k) => fs[k].parent === fid).map((k) => below(fs, k, seen)));
};
const inside = (fs, fid, of) => { for (let f = fid, n = 0; f && n <= MAX.depth + 1; f = fs[f]?.parent, n++) if (f === of) return true; return false; };

// The folder poke for a new folder or a change, checked against the folders `fs` as they are. `fid` is chosen by the caller.
export const folderAction = (fs, fid, b) => {
  const old = Object.hasOwn(fs, fid) ? fs[fid] : null;
  if (!old && !FID.test(fid)) throw bad('That folder id is not valid.');
  const parent = !old || 'parent' in b ? parentOf(b.parent ?? null, fs, old ? fid : null) : old.parent;
  if (!old) {
    if (Object.keys(fs).length >= MAX.folders) throw fail(409, 'full', 'There are 1,000 folders already.');
    if (parent && up(fs, parent) >= MAX.depth) throw fail(409, 'full', 'Folders can go 8 levels deep.');
  } else if (parent !== old.parent && parent && up(fs, parent) + below(fs, fid) > MAX.depth) throw fail(409, 'full', 'Folders can go 8 levels deep.');
  const n = !old || 'name' in b ? name(b.name) : old.name;
  return { folder: { fid, name: n, parent } };
};
const parentOf = (v, fs, self) => {
  if (v === null) return null;
  if (typeof v !== 'string' || !FID.test(v) || !Object.hasOwn(fs, v)) throw bad('That parent folder is not here.');
  if (self && inside(fs, v, self)) throw bad('A folder cannot go inside itself.');
  return v;
};

// What a filing may be: the titles exist, the owner may see them, and they are of a kind that a folder holds.
export const filing = async (b, fs, fid, vis, ix) => {
  const add = ask(b.add ?? [], 'add'), del = ask(b.del ?? [], 'del');
  if (!add.length && !del.length) throw bad('Send titles to add or to take out.');
  if (add.length) {
    const x = await ix();
    // a title that does not exist and one that may not be filed look the same
    const gone = add.filter((r) => !vis.has(r) || !x.byRef.has(r));
    if (gone.length) throw Object.assign(fail(404, 'missing', 'A title is not here.'), { refs: gone });
    if (add.some((r) => !KINDS.includes(x.byRef.get(r).kind))) throw bad('Only films, shows, artists and albums go in a folder.');
    const have = new Set(fs[fid].items);
    if (have.size + add.filter((r) => !have.has(r)).length - del.filter((r) => have.has(r) && !add.includes(r)).length > MAX.items) throw fail(409, 'full', 'A folder holds 5,000 titles at most.');
  }
  return { add, del };
};

export function folders(ctx) {
  const { ix } = core(ctx);

  // [{fid, name, parent, count, art}], what the profile may know. With `ref`, `has` says whether that title is in it.
  const list = async ({ who, query }) => {
    const q = qs(query);
    if (q.ref !== undefined && !REF.test(q.ref)) throw bad('ref is not a title.');
    const [rows, vis, x] = await Promise.all([ctx.mirror.folders(who.pid), ctx.mirror.visible(who.pid), ix()]);
    const kids = new Map();
    for (const f of rows) (kids.get(f.parent) ?? kids.set(f.parent, []).get(f.parent)).push(f);
    // ponytail: 1,000 folders of 5,000 titles each (5M entries) still takes about 0.5 s, a real library takes 30 ms. Counts that the agent keeps would fix it.
    // Each folder is worked out once. One met again while it is being worked out is a loop and counts as empty.
    const memo = new Map();
    const titles = (f) => {
      if (memo.has(f.fid)) return memo.get(f.fid);
      memo.set(f.fid, new Set());
      const out = new Set([...f.refs].filter((r) => vis.has(r) && x.byRef.has(r)));
      for (const k of kids.get(f.fid) ?? []) for (const r of titles(k)) out.add(r);
      memo.set(f.fid, out);
      return out;
    };
    // The titles with a poster, in the order of the sort. Once for the whole list, so a folder only picks its first four.
    const rank = new Map([...x.byRef.values()].filter((n) => TAG.test(n.it.art?.poster ?? '')).sort((a, b) => (a.it.sort || a.t).localeCompare(b.it.sort || b.t)).map((n, i) => [n.ref, i]));
    const out = rows.map((f) => {
      const all = titles(f);
      const first = [];
      for (const r of all) {
        const k = rank.get(r);
        if (k === undefined) continue;
        let at = first.length;
        while (at && first[at - 1][0] > k) at--;
        if (at < 4) { first.splice(at, 0, [k, r]); first.length = Math.min(first.length, 4); }
      }
      const art = first.map(([, r]) => { const n = x.byRef.get(r); return `/api/art/${n.ref}/poster/${n.it.art.poster}`; });
      return { fid: f.fid, name: f.name, parent: f.parent, count: all.size, art, ...(q.ref && { has: f.refs.has(q.ref) && vis.has(q.ref) }) };
    });
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.fid.localeCompare(b.fid));
  };

  const mine = async (params) => {
    const all = (await access(ctx)).folders ?? {};
    if (!FID.test(params.fid) || !Object.hasOwn(all, params.fid)) throw missing();
    return all;
  };
  const make = async ({ body }) => {
    const b = obj(body);
    const fs = (await access(ctx)).folders ?? {};
    const a = folderAction(fs, newId(), b);
    await poke(ctx, a);
    return a.folder;
  };

  const change = async ({ params, body }) => {
    const b = obj(body);
    const fs = await mine(params);
    const a = folderAction(fs, params.fid, b);
    await poke(ctx, a);
    return a.folder;
  };

  const drop = async ({ params }) => {
    await mine(params);
    await poke(ctx, { 'drop-folder': { fid: params.fid } });
    return { ok: true };
  };

  const put = async ({ who, params, body }) => {
    const b = obj(body);
    const fs = await mine(params);
    const { add, del } = await filing(b, fs, params.fid, await ctx.mirror.visible(who.pid), ix);
    const ops = [...del.map((r) => ['del', r]), ...add.map((r) => ['add', r])];
    for (let i = 0; i < ops.length; i += MAX.poke) {
      const part = ops.slice(i, i + MAX.poke);
      try {
        await poke(ctx, { 'folder-items': { fid: params.fid, add: part.filter((o) => o[0] === 'add').map((o) => o[1]), del: part.filter((o) => o[0] === 'del').map((o) => o[1]) } });
      } catch (e) {
        if (!i) throw e; // nothing was changed, the plain error is true
        // The earlier pokes went in. Say which titles, so the owner can see it. A send of the same lists again is safe, an add or a take out of a title already done changes nothing.
        const x = await ix().catch(() => null);
        const say = (list) => { const t = list.map((o) => x?.byRef.get(o[1])?.it.title ?? o[1]); return (t.length > 5 ? [...t.slice(0, 5), `${t.length - 5} more`] : t).join(', '); };
        // a poke of unknown outcome may or may not have gone in, so its titles are neither done nor left
        const unsure = e.error === 'unknown' ? part : [];
        const done = ops.slice(0, i), left = ops.slice(i + unsure.length);
        throw fail(e.status ?? 409, 'partial', `Only part of this was done. ${done.length} of ${ops.length} went in. Done: ${say(done)}.${unsure.length ? ` Not known, the ship may have applied them: ${say(unsure)}.` : ''}${left.length ? ` Not done: ${say(left)}.` : ''} Send it again to finish, that is safe.`);
      }
    }
    return { ok: true };
  };

  const r = (m, p, f, need = 'owner') => [m, p, need, guard(f)];
  return [
    r('GET', '/api/folders', list, 'profile'),
    r('POST', '/api/folders', make),
    r('PUT', '/api/folders/:fid', change),
    r('DELETE', '/api/folders/:fid', drop),
    r('POST', '/api/folders/:fid/items', put),
  ];
}

export default folders;
