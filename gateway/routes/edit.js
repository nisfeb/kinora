// Editing that sticks, and tags. The agent keeps an edit apart from what a scan found,
// so no scan and no search can overwrite it. A missing key keeps what is stored, and null undoes a field.
import { heldLimits, sortKey } from '../scan.js';
import { limitsKey, limitsOf } from '../series.js';
import { core, fail, guard, obj, poke } from './browse.js';
import { planActions } from '../wouldplan.js';

const IID = /^[a-z0-9]{8,32}$/;
const JOBS = ['actor', 'director', 'writer', 'artist'];
const bad = (m) => fail(400, 'bad-request', m);

// Text the agent can keep: whole characters, no NUL.
const clean = (s) => typeof s === 'string' && s.isWellFormed() && !s.includes('\0');
const str = (v, what, min, max) => {
  if (!clean(v) || v.trim().length < min || v.length > max) throw bad(`${what} is not valid.`);
  return v.trim();
};
const list = (v, what, max, ok) => {
  if (!Array.isArray(v) || v.length > max || !v.every(ok)) throw bad(`${what} is not valid.`);
  return [...new Set(v)];
};
const strs = (v, what, n, m) => list(v, what, n, (s) => clean(s) && s.trim().length > 0 && s.length <= m);
const year = (v) => {
  if (!Number.isInteger(v) || v < 1800 || v > 2200) throw bad('year is not valid.');
  return v;
};
const person = (p) => {
  const o = p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  if (!clean(o.name) || !o.name.trim() || o.name.length > 300 || !clean(o.role) || o.role.length > 300 || !JOBS.includes(o.job)) {
    throw bad('people is not valid.');
  }
  return { name: o.name.trim(), role: o.role, job: o.job };
};

// clear says it per field: {year: true} clears the year and leaves the rating as it is stored.
// A list, or null, is the older form and names both fields.
const clearOf = (v) => {
  if (v === null || Array.isArray(v)) {
    const l = v === null ? [] : list(v, 'clear', 2, (s) => s === 'year' || s === 'rating');
    return { year: l.includes('year'), rating: l.includes('rating') };
  }
  if (typeof v !== 'object' || !Object.keys(v).length || !Object.entries(v).every(([k, x]) => (k === 'year' || k === 'rating') && typeof x === 'boolean')) throw bad('clear is not valid.');
  return v;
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
    aired: has('aired') ? (typeof b.aired === 'string' && /^(\d{4}-\d{2}-\d{2})?$/.test(b.aired) ? b.aired : (() => { throw bad('aired is not valid.'); })()) : null,
    clear: b.clear === undefined ? undefined : clearOf(b.clear),
  };
  for (const k of ['year', 'rating']) if (edit.clear?.[k] && edit[k] !== null) throw bad(`${k} cannot be set and cleared together.`);
  // The agent keeps what is left out here, and null undoes the edit of a field.
  for (const k of Object.keys(edit)) if (b[k] === undefined && !(k === 'sort' && b.title !== undefined)) delete edit[k];
  // A new title moves the item, unless its place was chosen by hand: "00002 old" becomes "00002 new".
  const [sort, key] = [it.sort ?? '', sortKey(it.title)];
  if (has('title') && !edit.sort && sort) edit.sort = key && sort.endsWith(key) ? sort.slice(0, -key.length) + sortKey(edit.title) : sort;
  return edit;
}

// The agent names refs. The answer to the owner names the titles too. The mock shapes its answer the same way.
// A title of a friend carries the name of the friend, so two of the same name are told apart.
export const wouldShape = (r, byRef, ship) => {
  const name = (ref) => { const t = byRef.get(ref)?.it.title ?? ref; return ref.startsWith(ship + ':') ? t : `${t} (from ${ref.split(':')[0]})`; };
  const cut = (x) => ({ count: x.count, titles: x.refs.map((ref) => ({ ref, title: name(ref) })) });
  const side = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { gain: cut(v.gain), lose: cut(v.lose) }]));
  return { profiles: side(r.profiles), ships: side(r.ships) };
};

// Limits that an item holds from other copies or titles. Only the owner reads them, by the item. A line says where it comes
// from: a title that is there (ref, title), or a copy that is gone. The mock shapes its answer the same way.
export const heldShape = (held, byRef, ship) => {
  const seen = new Set();
  return held.flatMap((h) => {
    const key = JSON.stringify(h);
    if (seen.has(key)) return [];
    seen.add(key);
    const ref = h.from && `${ship}:${h.from}`;
    return [{ kind: h.twin ? 'copy' : 'title', rating: h.rating, labels: h.labels, gone: h.from === null, ref, title: (ref && byRef.get(ref)?.it.title) || null }];
  });
};

// Which limit to let go of: the rating and the labels of a line, as it was told.
export const parseRelease = (b) => ({
  rating: b.rating === undefined || b.rating === null ? null : str(b.rating, 'rating', 1, 200),
  labels: b.labels === undefined ? [] : strs(b.labels, 'labels', 200, 100),
});
// Only a limit from a copy that is gone is let go of. One from a title that is there is edited at that title.
export const heldFor = (held, rel) => {
  const hit = held.filter((h) => h.rating === rel.rating && JSON.stringify(h.labels) === JSON.stringify(rel.labels));
  if (!hit.length) throw fail(404, 'missing', 'This title holds no such limit.');
  if (!hit.some((h) => h.from === null)) throw fail(409, 'still-there', 'This limit comes from a title that is still there. Edit that title instead.');
};
// The edit that has the same effect for the question who sees more: the fields without what is let go of. It cannot know
// what the files say as well, so a label that is let go of is asked as gone, which is the most that can open. A rating is not
// like that, since the file may say one of its parts, and then the title stays rated and may open more than unrated does.
// So when no part of the rating is left it is null: nothing can be told. {} when nothing of the item is held that way.
export const releaseEdit = (rel, { scanned: sc, edit: e }) => {
  const out = {}, parts = (r) => (r ?? '').split(' / ').filter(Boolean);
  const labels = (sc.labels ?? []).filter((x) => !rel.labels.includes(x));
  if (e.labels == null && labels.length !== (sc.labels ?? []).length) out.labels = labels;
  const left = parts(sc.rating).filter((x) => !parts(rel.rating).includes(x));
  if (e.rating == null && !e.clear?.includes('rating') && left.length !== parts(sc.rating).length) {
    if (!left.length) return null;
    out.rating = left.join(' / ');
  }
  return out;
};

const CHUNK = 200;
// A scry path may not be longer than this. The path is the hex of the JSON, so the JSON may be half of it.
const WOULD_PATH = 7000;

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
  // The limits that it holds from others are told only here, and only to the owner.
  const getHeld = async (req) => {
    const r = await getItem(req);
    return { ...r, held: heldShape(heldLimits(ctx.db, req.params.iid), (await ix()).byRef, self()) };
  };
  const release = async ({ params, body }) => {
    const it = await mine(params.iid), rel = parseRelease(obj(body));
    heldFor(heldLimits(ctx.db, it.id), rel);
    const released = await ctx.scanner.release(it.id, rel);
    if (released) Promise.resolve(ctx.scanner.scan(it.lib)).catch((e) => ctx.log?.('scan failed', e?.message)); // the item goes anew from the scan
    return { ok: true, released };
  };

  const editItem = async ({ params, body }) => {
    const it = await mine(params.iid);
    await poke(ctx, { edit: { iid: params.iid, edit: parseEdit(obj(body), it) } });
    return { ok: true };
  };

  // Many titles in pokes of 200. A poke is all or nothing, so the answer says exactly which titles
  // are done (`changed`), which are not (`unchanged`), which may or may not be (`unknown`) and which
  // have gone (`missing`). A refused poke is halved to find the title that it refuses, so one bad title
  // does not block the others. The answer is 200 and `error` says why it stopped.
  // The same checks for the write and for the question who sees more.
  const plan = async (body) => {
    const b = obj(body);
    const refs = list(b.refs, 'refs', 5000, (s) => typeof s === 'string');
    const add = b.add === undefined ? [] : strs(b.add, 'add', 50, 100);
    const del = b.del === undefined ? [] : strs(b.del, 'del', 50, 100);
    if (!refs.length || !(add.length || del.length)) throw bad('Name the titles and the tags.');
    for (const r of refs) if (!r.startsWith(`${self()}:`) || !IID.test(r.slice(self().length + 1))) throw fail(404, 'missing', 'One of the titles is not ours.');
    const byRef = (await ix()).byRef;
    return { add, del, missing: refs.filter((r) => !byRef.has(r)), todo: refs.filter((r) => byRef.has(r)) };
  };
  const tags = async ({ body }) => {
    const { add, del, missing, todo } = await plan(body);
    const out = { changed: [], unchanged: [], unknown: [], missing, error: null };
    const file = async (part) => {
      try {
        await poke(ctx, { tag: { iids: part.map((r) => r.slice(self().length + 1)), add, del } });
        out.changed.push(...part);
      } catch (e) {
        if (e.error === 'unknown') { out.unknown.push(...part); out.error = e.message; return false; }
        if (e.error === 'refused' && part.length > 1) {
          const h = part.length >> 1;
          return (await file(part.slice(0, h))) && (await file(part.slice(h)));
        }
        out.unchanged.push(...part);
        out.error ??= e.message;
        return e.error === 'refused'; // one title is refused, the others go on
      }
      return true;
    };
    for (let i = 0; i < todo.length; i += CHUNK) {
      if (!(await file(todo.slice(i, i + CHUNK)))) {
        // after an unknown outcome or a ship that is gone nothing more is tried
        const seen = new Set([...out.changed, ...out.unchanged, ...out.unknown]);
        out.unchanged.push(...todo.filter((r) => !seen.has(r)));
        break;
      }
    }
    return out;
  };

  // In a film library a season and a show have the limits that all their episodes share, and the scanner makes these anew
  // once an episode has others (settle). So a change of an episode is asked with what follows for them, or the answer
  // would be that nobody sees more while they do. What the owner set on the season or the show itself stays.
  // ponytail: a question about a few hundred episodes at once may get too long by this, and is "too-big" then.
  const follow = async (list) => {
    if (!list.some((a) => a.edit || a.tag)) return [];
    const x = await ix(), at = (iid) => x.byRef.get(`${self()}:${iid}`), next = new Map(), ups = new Map();
    const lim = (n) => next.get(n.ref) ?? { rating: n.it.rating ?? null, labels: n.it.labels ?? [] };
    const film = (n) => ctx.db.prepare('SELECT kind FROM libraries WHERE lid = ?').get(n.it.lib)?.kind === 'movie';
    for (const a of list) {
      for (const n of (a.edit ? [a.edit.iid] : a.tag?.iids ?? []).map(at)) {
        if (n?.kind !== 'episode' || !n.show || !film(n)) continue;
        const { rating, labels } = lim(n);
        if (a.tag) next.set(n.ref, { rating, labels: [...new Set([...labels.filter((l) => !a.tag.del.includes(l)), ...a.tag.add])] });
        else {
          const e = a.edit.edit, clear = e.clear?.rating;
          if (e.labels === undefined && e.rating === undefined && clear === undefined) continue;
          const { scanned, edit: was } = await getItem({ params: { iid: n.it.id } });
          next.set(n.ref, {
            rating: clear ? null : e.rating !== undefined || clear === false ? e.rating ?? scanned.rating ?? null : rating,
            labels: e.labels === undefined ? labels : [...new Set([...e.labels ?? scanned.labels ?? [], ...was?.tags ?? []])],
          });
        }
        for (const [ref, eps] of [[n.parent, x.kids.get(n.parent)], [n.show, x.eps.get(n.show)]]) ups.set(ref, eps);
      }
    }
    const out = [], old = (n) => ({ rating: n.it.rating ?? null, labels: n.it.labels ?? [] });
    for (const [ref, eps] of ups) {
      const [was, now] = [limitsOf(eps.map(old)), limitsOf(eps.map(lim))];
      if (limitsKey(was) === limitsKey(now)) continue;
      const iid = ref.slice(self().length + 1), { scanned, edit: own } = await getItem({ params: { iid } }), e = {};
      const mine = own?.rating != null || own?.clear?.includes('rating');
      // without limits in common the episodes become films, and an NFO of the show has a part in its rating
      if (!now || (!mine && was?.rating !== now.rating && (scanned.rating ?? null) !== (was?.rating ?? null))) throw fail(502, 'cannot-tell', 'The ship cannot say who this changes, since the limits of the whole series change with it.');
      if (own?.labels == null) e.labels = now.labels;
      if (!mine && was?.rating !== now.rating) Object.assign(e, now.rating ? { rating: now.rating } : { clear: { rating: true } });
      if (Object.keys(e).length) out.push({ edit: { iid, edit: e } });
    }
    return out;
  };
  // Who would see more or less after these changes, asked of the agent, which runs the real pokes one
  // after the other on a copy of its state and compares once. The answer is for our own titles. Nothing
  // is stored. Changes that can affect each other go in one question: a title and every selected title
  // above or below it. A family that does not fit in a path, or too many titles, is "too-big".
  const ask = async (list) => {
    const actions = [...list, ...await follow(list)], path = `/would/${Buffer.from(JSON.stringify(actions)).reverse().toString('hex')}`;
    if (path.length > WOULD_PATH) throw fail(400, 'too-big', 'This change is too long to check.');
    const r = await ctx.ship.scry(path).catch((e) => { if (e?.status === 404) throw fail(502, 'cannot-tell', 'The ship could not say who this changes.'); throw e; });
    if (r?.error) throw fail(409, 'refused', 'The ship would not accept that change.');
    return r;
  };
  const join = (a, b) => ({ count: a.count + b.count, refs: [...a.refs, ...b.refs].slice(0, 20) });
  const sum = (rs) => {
    const out = { profiles: {}, ships: {} };
    for (const r of rs) {
      for (const k of ['profiles', 'ships']) {
        for (const [who, v] of Object.entries(r[k])) {
          const o = out[k][who] ??= { gain: { count: 0, refs: [] }, lose: { count: 0, refs: [] } };
          o.gain = join(o.gain, v.gain);
          o.lose = join(o.lose, v.lose);
        }
      }
    }
    return out;
  };
  const gains = (r) => Object.values({ ...r.profiles, ...Object.fromEntries(Object.entries(r.ships).map(([k, v]) => ['s' + k, v])) }).reduce((n, v) => n + v.gain.count, 0);
  // The titles that share a top: the only ones whose answers can depend on each other.
  const families = (refs, byRef) => {
    const top = (r) => { const seen = new Set(); while (byRef.get(r)?.parent && !seen.has(r)) { seen.add(r); r = byRef.get(r).parent; } return r; };
    const fam = new Map();
    for (const r of refs) { const t = top(r); (fam.get(t) ?? fam.set(t, []).get(t)).push(r.slice(self().length + 1)); }
    return [...fam.values()];
  };
  // A path of the agent has room for so many characters. A list of changes that does not fit is asked in parts only when
  // that is exact: a filing that only adds, in parts that never split a show from its seasons and episodes. What one
  // title gains then does not depend on the others, so the counts add up. A part that fails fails the whole answer.
  const fits = async (acts) => `/would/`.length + JSON.stringify(acts).length * 2 <= WOULD_PATH;
  const PARTS = { most: 80, at_once: 3 };
  const parted = async ({ fid, add, del }, byRef) => {
    if (del.length || !add.length) throw fail(400, 'too-big', 'This change is too long to check.');
    // a friend's title is asked too, since a profile can gain it. The agent judges it with the shelf of the friend.
    const top = (r) => { const seen = new Set(); while (byRef.get(r)?.parent && !seen.has(r)) { seen.add(r); r = byRef.get(r).parent; } return r; };
    const fam = new Map();
    for (const r of add) (fam.get(top(r)) ?? fam.set(top(r), []).get(top(r))).push(r);
    const room = Math.floor((WOULD_PATH - '/would/'.length) / 2) - JSON.stringify([{ 'folder-items': { fid, add: [], del: [] } }]).length - 8;
    const parts = [];
    let cur = [], size = 0;
    for (const f of fam.values()) {
      const n = f.reduce((x, r) => x + JSON.stringify(r).length + 1, 0);
      if (n > room) throw fail(400, 'too-big', 'This change is too long to check.');
      if (cur.length && size + n > room) { parts.push(cur); cur = []; size = 0; }
      cur.push(...f); size += n;
    }
    if (cur.length) parts.push(cur);
    if (parts.length > PARTS.most) throw fail(400, 'too-big', 'Too many titles to check.');
    // a few at once, so the ship still answers others. The first part to fail stops the rest.
    const got = [];
    let next = 0, failed = null;
    const work = async () => {
      while (!failed && next < parts.length) {
        const i = next++;
        try { got[i] = await ask([{ 'folder-items': { fid, add: parts[i], del: [] } }]); } catch (e) { failed ??= e; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARTS.at_once, parts.length) }, work));
    if (failed) throw failed;
    return sum(got);
  };
  // Folders, groups, profiles and shares: a list of changes, each checked as the route that does it checks it,
  // and asked in order, because a grant of a folder that is not made yet is dropped. Only one long filing
  // is asked in parts, since the parts do not depend on each other.
  const would = async (who, list) => {
    const acts = await planActions(ctx, who, list, ix);
    const byRef = (await ix()).byRef;
    const one = acts.length === 1 && acts[0]['folder-items'];
    const whole = one && !(await fits(acts)) ? await parted(one, byRef) : await ask(acts);
    return wouldShape(whole, byRef, self());
  };
  const wouldBoth = async ({ body, who }) => {
    const b = obj(body);
    if (b.release !== undefined) {
      if (Object.keys(b).length > 1) throw bad('Send release alone.');
      const it = await mine(obj(b.release).iid), rel = parseRelease(obj(b.release));
      heldFor(heldLimits(ctx.db, it.id), rel);
      const sim = releaseEdit(rel, await getItem({ params: { iid: it.id } }));
      if (!sim) throw fail(502, 'cannot-tell', 'The ship cannot say who this changes, since the file may have a rating of its own.');
      if (!Object.keys(sim).length) return { profiles: {}, ships: {} };
      return wouldShape(await ask([{ edit: { iid: it.id, edit: parseEdit(sim, it) } }]), (await ix()).byRef, self());
    }
    if (b.actions !== undefined) {
      if (Object.keys(b).length > 1) throw bad('Send actions alone.');
      return would(who, b.actions);
    }
    const edit = b.edit === undefined ? null : { edit: { iid: b.iid, edit: parseEdit(obj(b.edit), await mine(b.iid)) } };
    const tag = b.tags === undefined ? null : await plan(b.tags);
    if (!edit && !tag) throw bad('Name a change.');
    if (tag && tag.todo.length > 400) throw fail(400, 'too-big', 'Too many titles to check.');
    const byRef = (await ix()).byRef;
    // with an edit the tags go in the same question, so the edit and the tags may touch the same family
    let parts = [];
    if (tag) {
      const mk = (iids) => ({ tag: { iids, add: tag.add, del: tag.del } });
      const fams = edit ? [tag.todo.map((r) => r.slice(self().length + 1))] : families(tag.todo, byRef);
      let cur = [];
      for (const f of fams) {
        const next = [...cur, ...f];
        if (cur.length && JSON.stringify(mk(next)).length * 2 > WOULD_PATH - 100) { parts.push(cur); cur = [...f]; } else cur = next;
      }
      if (cur.length) parts.push(cur);
      parts = parts.map(mk);
    }
    const tagsOnly = async () => sum(await Promise.all(parts.map((p) => ask([p]))));
    const whole = !edit ? await tagsOnly() : sum(await Promise.all((parts.length ? parts : [null]).map((p) => ask(p ? [edit, p] : [edit]))));
    const out = wouldShape(whole, byRef, self());
    // Saving is one poke for the fields and one for the tags. The one that opens fewer titles goes first,
    // so a title is not open in between, nor left open if the second poke is refused.
    if (edit && tag) out.order = gains(await tagsOnly()) < gains(await ask([edit])) ? ['tags', 'edit'] : ['edit', 'tags'];
    return out;
  };

  const r = (m, p, f) => [m, `/api/admin${p}`, 'owner', guard(f)];
  return [r('GET', '/items/:iid', getHeld), r('PUT', '/items/:iid', editItem), r('POST', '/items/:iid/release', release), r('POST', '/tags', tags), r('POST', '/would', wouldBoth)];
}

export default edit;
