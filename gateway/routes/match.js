// Which TMDB entry a film or show is. The owner puts a wrong match right, or says "none of these".
// A choice is kept in titles with picked = 1, and the scan does not look the title up again.
import { core, fail, guard, obj, qs } from './browse.js';

const IID = /^[a-z0-9]{8,32}$/;
const PATH = /^\/[A-Za-z0-9_-]{1,80}\.jpg$/;

export default function match(ctx) {
  const { ix } = core(ctx);
  const t = () => ctx.tmdb;
  // The posters that TMDB named in the last answer for each title. Only those are fetched for the panel.
  const shown = new Map();

  async function mine(iid) {
    const n = IID.test(iid) ? (await ix()).byRef.get(`${ctx.ship.name}:${iid}`) : null;
    if (!n || (n.kind !== 'movie' && n.kind !== 'show')) throw fail(404, 'missing', 'No such film or show.');
    return n;
  }
  // TMDB's own words are safe to show. Anything else is rethrown.
  const ask = async (f) => {
    try {
      return await f();
    } catch (e) {
      if (e?.stop) throw fail(502, 'tmdb', e.message);
      throw e;
    }
  };

  const get = async ({ params, query }) => {
    const n = await mine(params.iid);
    const row = ctx.db.prepare('SELECT tmdb, picked FROM titles WHERE iid = ?').get(n.it.id);
    const current = row ? { id: row.tmdb, picked: row.picked === 1 } : null;
    if (!t()?.on) return { on: false, current, results: [] };
    const q = typeof query?.get === 'function' ? query.get('query') : query?.query;
    const typed = typeof q === 'string' && q.trim();
    const results = await ask(() => t().search(n.kind, typed || n.it.title, typed ? null : n.it.year));
    shown.delete(n.it.id);
    shown.set(n.it.id, new Set(results.map((h) => h.poster).filter(Boolean)));
    if (shown.size > 20) shown.delete(shown.keys().next().value); // ponytail: the oldest goes
    return { on: true, current, results };
  };

  const put = async ({ params, body }) => {
    const n = await mine(params.iid);
    const b = obj(body);
    const row = ctx.db.prepare('INSERT OR REPLACE INTO titles (iid, tmdb, picked) VALUES (?, ?, 1)');
    if (b.auto === true) ctx.db.prepare('DELETE FROM titles WHERE iid = ?').run(n.it.id); // back to what the scan finds
    else if (b.id === null) row.run(n.it.id, null);
    else if (Number.isInteger(b.id) && b.id > 0) {
      if (!t()?.on) throw fail(409, 'tmdb-off', 'The TMDB lookup is off.');
      // only an id that TMDB confirms for this kind, and kept now, so the page shows it at once
      if (!(await ask(() => t().pick(n.kind, b.id)))) throw fail(404, 'no-match', 'TMDB has no such entry.');
      row.run(n.it.id, b.id);
    } else throw fail(400, 'bad-request', 'id must be a TMDB id, or null for none of these.');
    ctx.db.prepare('DELETE FROM reports WHERE iid = ?').run(n.it.id); // a new choice answers a report
    ctx.titlesRev = (ctx.titlesRev ?? 0) + 1;
    // the summary and pictures come with the next scan, and that is started now. One that is looking up titles ends for it,
    // and a scan that waits is joined.
    Promise.resolve(ctx.scanner?.scan(n.it.lib)).catch(() => {});
    return { ok: true };
  };

  // A small picture of a result, by the path that TMDB gave. Any other path is refused, as for the picture picker.
  const poster = async ({ res, params, query }) => {
    const n = await mine(params.iid);
    const path = qs(query).path;
    if (typeof path !== 'string' || !PATH.test(path) || !shown.get(n.it.id)?.has(path)) throw fail(400, 'bad-request', 'That is not one of the pictures.');
    let bytes;
    try { bytes = await t().image(`tmdb:w185${path}`); } catch { throw fail(502, 'tmdb', 'TMDB cannot be asked right now.'); }
    res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': bytes.length, 'cache-control': 'private, max-age=3600' });
    res.end(bytes);
  };

  const r = (m, f) => [m, '/api/admin/items/:iid/match', 'owner', guard(f)];
  return [r('GET', get), r('PUT', put), ['GET', '/api/admin/items/:iid/match/poster', 'owner', guard(poster)]];
}
