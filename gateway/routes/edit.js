// Editing that sticks, and tags. The agent keeps an edit apart from what a scan found,
// so no scan and no search can overwrite it. A missing key keeps what is stored, and null undoes a field.
import { sortKey } from '../scan.js';
import { core, fail, guard, obj, poke } from './browse.js';

const IID = /^[a-z0-9]{8,32}$/;
const JOBS = ['actor', 'director', 'writer', 'artist'];
const bad = (m) => fail(400, 'bad-request', m);

const str = (v, what, min, max) => {
  if (typeof v !== 'string' || v.trim().length < min || v.length > max) throw bad(`${what} is not valid.`);
  return v.trim();
};
const list = (v, what, max, ok) => {
  if (!Array.isArray(v) || v.length > max || !v.every(ok)) throw bad(`${what} is not valid.`);
  return [...new Set(v)];
};
const strs = (v, what, n, m) => list(v, what, n, (s) => typeof s === 'string' && s.length > 0 && s.length <= m);
const year = (v) => {
  if (!Number.isInteger(v) || v < 1800 || v > 2200) throw bad('year is not valid.');
  return v;
};
const person = (p) => {
  const o = p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 300 || typeof o.role !== 'string' || o.role.length > 300 || !JOBS.includes(o.job)) {
    throw bad('people is not valid.');
  }
  return { name: o.name.trim(), role: o.role, job: o.job };
};

// The keys of the request become the keys of the edit. A null year or rating needs no clear.
// The form sends back what the scan found, so nothing here may be tighter than nfo.js and scan.js.
export function parseEdit(b, it) {
  const has = (k) => b[k] !== undefined && b[k] !== null;
  const edit = {
    title: has('title') ? str(b.title, 'title', 1, 300) : null,
    sort: has('sort') ? str(b.sort, 'sort', 1, 300) : null,
    year: has('year') ? year(b.year) : null,
    rating: has('rating') ? str(b.rating, 'rating', 1, 24) : null,
    labels: has('labels') ? strs(b.labels, 'labels', 200, 100) : null,
    summary: has('summary') ? str(b.summary, 'summary', 0, 10000) : null,
    genres: has('genres') ? strs(b.genres, 'genres', 200, 300) : null,
    collections: has('collections') ? strs(b.collections, 'collections', 30, 300) : null,
    people: has('people') ? (Array.isArray(b.people) && b.people.length <= 100 ? b.people.map(person) : (() => { throw bad('people is not valid.'); })()) : null,
    studio: has('studio') ? str(b.studio, 'studio', 0, 300) : null,
    tagline: has('tagline') ? str(b.tagline, 'tagline', 0, 300) : null,
    aired: has('aired') ? (/^(\d{4}-\d{2}-\d{2})?$/.test(b.aired) ? b.aired : (() => { throw bad('aired is not valid.'); })()) : null,
    clear: b.clear === undefined ? undefined : b.clear === null ? [] : list(b.clear, 'clear', 2, (s) => s === 'year' || s === 'rating'),
  };
  for (const k of ['year', 'rating']) if (edit.clear?.includes(k) && edit[k] !== null) throw bad(`${k} cannot be set and cleared together.`);
  // The agent keeps what is left out here, and null undoes the edit of a field.
  for (const k of Object.keys(edit)) if (b[k] === undefined && !(k === 'sort' && b.title !== undefined)) delete edit[k];
  // A new title moves the item, unless its place was chosen by hand: "00002 old" becomes "00002 new".
  const [sort, key] = [it.sort ?? '', sortKey(it.title)];
  if (has('title') && !edit.sort && sort) edit.sort = key && sort.endsWith(key) ? sort.slice(0, -key.length) + sortKey(edit.title) : sort;
  return edit;
}

const CHUNK = 200;

export function edit(ctx) {
  const { ix } = core(ctx);
  const self = () => ctx.ship.name;
  // Edits are for our own items only.
  const mine = async (iid) => {
    const it = IID.test(iid) ? (await ix()).byRef.get(`${self()}:${iid}`)?.it : null;
    if (!it) throw fail(404, 'missing', 'No such item.');
    return it;
  };

  const getItem = async ({ params }) => {
    await mine(params.iid);
    const r = await ctx.ship.scry(`/item/${params.iid}`).catch((e) => { if (e?.status === 404) return null; throw e; });
    if (!r?.scanned) throw fail(404, 'missing', 'No such item.');
    return r;
  };

  const editItem = async ({ params, body }) => {
    const it = await mine(params.iid);
    await poke(ctx, { edit: { iid: params.iid, edit: parseEdit(obj(body), it) } });
    return { ok: true };
  };

  // Many titles in pokes of 200. A poke is all or nothing, so a failure says exactly which titles
  // are done and which are not, and the answer is 200 with `unchanged` and `error`.
  const tags = async ({ body }) => {
    const b = obj(body);
    const refs = list(b.refs, 'refs', 5000, (s) => typeof s === 'string');
    const add = b.add === undefined ? [] : strs(b.add, 'add', 50, 100);
    const del = b.del === undefined ? [] : strs(b.del, 'del', 50, 100);
    if (!refs.length || !(add.length || del.length)) throw bad('Name the titles and the tags.');
    const byRef = (await ix()).byRef;
    for (const r of refs) if (!r.startsWith(`${self()}:`) || !IID.test(r.slice(self().length + 1)) || !byRef.has(r)) throw fail(404, 'missing', 'One of the titles is not here, or is not ours.');
    const changed = [];
    for (let i = 0; i < refs.length; i += CHUNK) {
      const part = refs.slice(i, i + CHUNK);
      try {
        await poke(ctx, { tag: { iids: part.map((r) => r.slice(self().length + 1)), add, del } });
      } catch (e) {
        return { changed, unchanged: refs.slice(i), error: e.message };
      }
      changed.push(...part);
    }
    return { changed, unchanged: [], error: null };
  };

  const r = (m, p, f) => [m, `/api/admin${p}`, 'owner', guard(f)];
  return [r('GET', '/items/:iid', getItem), r('PUT', '/items/:iid', editItem), r('POST', '/tags', tags)];
}

export default edit;
