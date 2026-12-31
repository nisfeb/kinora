// The owner's own posters and backdrops (docs/FEATURES.md section 7). The agent keeps which tag an item
// has, as `edit.art`. This file makes the picture and says the tag in a poke.
import { Custom, KINDS } from '../custom.js';
import { fail, guard, obj, poke, qs } from './browse.js';

const IID = /^[a-z0-9]{8,32}$/;
const PATH = /^\/[A-Za-z0-9_-]{1,80}\.jpg$/;
const SIZE = { poster: 'w780', backdrop: 'w1280', thumb: 'w300' };
const SMALL = { poster: 'w185', backdrop: 'w300', thumb: 'w185' };
const HOUR = 3_600_000;

export default function artwork(ctx) {
  const custom = ctx.custom = new Custom({
    dataDir: ctx.config.data, scry: (p) => ctx.ship.scry(p), ffmpeg: ctx.config.ffmpeg, after: () => ctx.art.prune(),
  });
  const log = (m, e) => ctx.log?.(m, e);

  // Our own item, as the agent has it: {scanned, edit}.
  const own = async (iid, kind) => {
    if (!IID.test(iid ?? '')) throw fail(404, 'missing', 'No such item.');
    if (!KINDS.includes(kind)) throw fail(404, 'missing', 'No such kind of picture.');
    const r = await ctx.ship.scry(`/item/${iid}`).catch((e) => { if (e?.status === 404) return null; throw e; });
    if (!r?.scanned) throw fail(404, 'missing', 'No such item.');
    return r;
  };

  // The poke returns when the agent has it. The gateway's copy of the catalog follows a moment later, and until it does
  // the picture's address is refused, so wait for it. The page then never asks for a picture that is not there yet.
  const set = async (iid, kind, tag) => {
    const ref = `${ctx.ship.name}:${iid}`;
    const before = ctx.mirror.item?.(ref)?.art?.[kind];
    try {
      await poke(ctx, { art: { iid, kind, tag } });
    } catch (e) {
      if (e?.status !== 409) throw e;
      // The ship may have taken the change and the answer been lost, so look at what it has before saying anything.
      const now = await ctx.ship.scry(`/item/${iid}`).then((r) => r?.edit?.art?.[kind] ?? null, () => undefined);
      if (now !== tag) throw fail(409, 'unclear', now === undefined ? 'The ship did not say whether it took the picture. Look at the item again.' : 'The ship did not confirm the change. Look at the item to see which picture it has.');
    }
    await custom.note(iid, kind).catch(() => {}); // the owner has chosen again: the notice about the old choice goes
    for (let i = 0; i < 30 && ctx.mirror.item && ctx.mirror.item(ref)?.art?.[kind] === before && tag !== before; i++) await new Promise((r) => setTimeout(r, 100));
  };

  const put = async ({ req, params }) => {
    const { iid, kind } = params;
    await own(iid, kind);
    const tag = await custom.put(req, kind, (t) => set(iid, kind, t));
    return { tag };
  };

  const del = async ({ params }) => {
    const { iid, kind } = params;
    await own(iid, kind);
    await set(iid, kind, null);
    await custom.sweep().catch((e) => log('old pictures were not cleared', e));
    return { ok: true };
  };

  const state = async ({ params }) => {
    const r = await own(params.iid, 'poster');
    return Object.fromEntries(KINDS.map((k) => [k, { found: r.scanned.art?.[k] ?? null, yours: r.edit?.art?.[k] ?? null }]));
  };

  // ---- TMDB's pictures

  const tmdbId = (s) => {
    let row;
    try { row = ctx.db.prepare('SELECT tmdb FROM titles WHERE iid = ?').get(s.id); } catch { /* no such table in an old test database */ }
    if (row) return row.tmdb ?? null;
    return ctx.art.tmdb.title(s.kind, s.title, s.year)?.id ?? null;
  };

  // [{path, w, h, lang}] for the kind, or null when the lookup is off. Only these paths may be chosen.
  const offered = async (s, kind) => {
    const t = ctx.art.tmdb;
    if (!t?.on || typeof t.images !== 'function' || (s.kind !== 'movie' && s.kind !== 'show') || kind === 'thumb') return null;
    const id = tmdbId(s);
    if (!Number.isInteger(id)) return [];
    let d;
    try { d = await t.images(s.kind, id, 'en'); } catch (e) { throw fail(502, 'tmdb', e.message || 'TMDB cannot be asked right now.'); }
    return d ? (kind === 'poster' ? d.posters : d.backdrops) : null;
  };

  const choices = async ({ params }) => {
    const r = await own(params.iid, params.kind);
    const list = await offered(r.scanned, params.kind);
    return { on: list !== null, choices: list ?? [] };
  };

  const chosen = async (s, kind, path) => {
    if (typeof path !== 'string' || !PATH.test(path)) throw fail(400, 'bad-request', 'That is not one of the pictures.');
    const hit = (await offered(s, kind))?.find((p) => p.path === path);
    if (!hit) throw fail(400, 'bad-request', 'That is not one of the pictures.');
    return hit.path;
  };

  const preview = async ({ res, params, query }) => {
    const r = await own(params.iid, params.kind);
    const path = await chosen(r.scanned, params.kind, qs(query).path);
    let bytes;
    try { bytes = await ctx.art.tmdb.image(`tmdb:${SMALL[params.kind]}${path}`); } catch { throw fail(502, 'tmdb', 'TMDB cannot be asked right now.'); }
    res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': bytes.length, 'cache-control': 'private, max-age=3600' });
    res.end(bytes);
  };

  const pick = async ({ params, body }) => {
    const { iid, kind } = params;
    const r = await own(iid, kind);
    const path = await chosen(r.scanned, kind, obj(body).path);
    const art = ctx.art.tmdb.art(path, SIZE[kind], Date.now());
    // the picture must be there before the item is told about it
    try { await ctx.art.tmdb.image(art.path); } catch { throw fail(502, 'tmdb', 'TMDB cannot be asked right now.'); }
    await custom.putTmdb(art.path, art.tag, (t) => set(iid, kind, t), { kind: r.scanned.kind, id: tmdbId(r.scanned) });
    return { tag: art.tag };
  };

  // ---- upkeep: pictures of items that are gone, a TMDB choice that is old, and files that went missing

  let last = 0;
  const upkeep = async (force) => {
    if (!force && Date.now() - last < HOUR) return;
    last = Date.now();
    try {
      const t = ctx.art.tmdb;
      const todo = await custom.refresh(
        // the title that the picture came from, as it was chosen. null when TMDB cannot say
        async (_s, _kind, pick) => {
          if (!t?.on || !Number.isInteger(pick.id) || (pick.kind !== 'movie' && pick.kind !== 'show')) return null;
          const d = await t.images(pick.kind, pick.id, 'en');
          return d ? (_kind === 'poster' ? d.posters : d.backdrops) : null;
        },
        (p, size, at) => t.art(p, size, at), (path) => t.image(path), (tag) => ctx.art.forget(tag));
      for (const a of todo) {
        // the owner may have chosen again while this ran: an old answer does not undo a newer choice
        const now = await ctx.ship.scry(`/item/${a.iid}`).then((r) => r?.edit?.art?.[a.kind] ?? null, () => undefined);
        if (now !== a.from) continue;
        await poke(ctx, { art: { iid: a.iid, kind: a.kind, tag: a.tag } });
        if (!a.tag) await custom.note(a.iid, a.kind, a);
      }
      await custom.sweep();
      const gone = await custom.missing();
      ctx.artMissing = gone;
      ctx.artEnded = await custom.ended();
      if (gone.length) log(`${gone.length} of the owner's pictures are missing from custom/art`);
    } catch (e) {
      log('picture upkeep failed', e);
    }
  };
  ctx.artUpkeep = upkeep;
  // until a sweep has seen a whole catalog, every scan and every five minutes tries again, so a picture that is wrongly in the trash comes back at once
  ctx.scanner?.on?.('scan', ({ running }) => { if (!running) upkeep(!custom.swept); });
  setInterval(() => { if (!custom.swept) upkeep(true); }, 300_000).unref();
  setTimeout(() => upkeep(true), 20_000).unref();
  setInterval(() => upkeep(true), 24 * HOUR).unref();

  // The found picture, for an item whose chosen picture cannot be had right now (TMDB does not answer, or the file is gone).
  const found = new Map();
  ctx.artFallback = async (iid, kind, tag, w) => {
    if (!IID.test(iid ?? '')) return null;
    const key = `${iid}/${kind}`;
    let hit = found.get(key);
    if (!hit || hit.at < Date.now() - 60_000) {
      const r = await ctx.ship.scry(`/item/${iid}`).catch(() => null);
      hit = { at: Date.now(), edit: r?.edit?.art?.[kind], tag: r?.scanned?.art?.[kind] ?? null };
      if (found.size > 500) found.clear();
      found.set(key, hit);
    }
    return hit.edit === tag && hit.tag && hit.tag !== tag ? (w ? ctx.art.scaled(hit.tag, w) : ctx.art.file(hit.tag)) : null;
  };

  const problems = async () => ({ missing: await custom.missing(), ended: await custom.ended() });

  const r = (m, p, f, raw) => [m, `/api/admin/items/:iid/art${p}`, 'owner', guard(f), raw];
  return [
    ['GET', '/api/admin/art/problems', 'owner', guard(problems)],
    r('GET', '', state),
    r('PUT', '/:kind', put, true),
    r('DELETE', '/:kind', del),
    r('GET', '/:kind/choices', choices),
    r('GET', '/:kind/choices/preview', preview),
    r('POST', '/:kind/pick', pick),
  ];
}
