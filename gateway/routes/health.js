// Reports of a wrong match from any profile, and the owner's page of what needs a look in the library.
// Kinora only says what it sees here. It never deletes or renames a media file.
import { core, fail, guard, obj } from './browse.js';

const REF = /^~[a-z-]+:[a-z0-9]{8,32}$/;
const KEPT = 200; // reports kept
const RATE = 6; // reports from one device in a minute
const CUT = 100; // rows of each list that the page gets, with the count of all
const APART = 3 * 60_000; // copies whose running times differ by more than this
const SHORT = 0.6; // a file shorter than this part of TMDB's running time is damaged or cut
const DAY = 86_400_000;

// [1, 2, 3, 5] to "1 to 3, 5"
export function ranges(ns) {
  const out = [];
  for (let i = 0; i < ns.length;) {
    let j = i;
    while (ns[j + 1] === ns[j] + 1) j++;
    out.push(j > i + 1 ? `${ns[i]} to ${ns[j]}` : ns.slice(i, j + 1).join(', '));
    i = j + 1;
  }
  return out.join(', ');
}

export default function health(ctx) {
  const { ix } = core(ctx);
  const turn = () => new Promise((r) => setImmediate(r));
  const sent = new Map(); // device: the times of its last reports

  // ---- reports

  const report = async ({ who, body }) => {
    const b = obj(body);
    // too many from one device, whatever they name
    const now = Date.now(), key = who.device?.id ?? who.pid, mine = (sent.get(key) ?? []).filter((t) => now - t < 60_000);
    if (mine.length >= RATE) throw fail(429, 'slow', 'Too many reports in a minute. Try again soon.');
    mine.push(now);
    sent.set(key, mine);
    if (sent.size > 100) for (const [k, v] of sent) if (!v.some((t) => now - t < 60_000)) sent.delete(k);
    // the same answer for a title that is not there, one that is a friend's, and one that this profile may not see
    const ref = b.ref;
    const missing = () => fail(404, 'missing', 'That item is not here.');
    if (typeof ref !== 'string' || !REF.test(ref) || !ref.startsWith(`${ctx.ship.name}:`)) throw missing();
    const [x, vis] = await Promise.all([ix(), ctx.mirror.visible(who.pid)]);
    const n = x.byRef.get(ref);
    if (!n || (n.kind !== 'movie' && n.kind !== 'show') || !vis.has(ref)) throw missing();
    const iid = n.it.id;
    if (!ctx.db.prepare('SELECT 1 FROM reports WHERE iid = ?').get(iid)) {
      for (const r of ctx.db.prepare('SELECT iid FROM reports').all()) if (!x.byRef.has(`${ctx.ship.name}:${r.iid}`)) ctx.db.prepare('DELETE FROM reports WHERE iid = ?').run(r.iid);
      if (ctx.db.prepare('SELECT COUNT(*) n FROM reports').get().n >= KEPT) throw fail(409, 'full', 'Many reports are waiting already. The owner will look at them.');
      const name = (await ctx.mirror.profiles())?.[who.pid]?.name;
      ctx.db.prepare('INSERT INTO reports (iid, who, at) VALUES (?, ?, ?)').run(iid, typeof name === 'string' ? name.slice(0, 60) : '', now);
    }
    return { ok: true }; // the same answer for a title that was reported already
  };

  const count = async () => ({ count: ctx.db.prepare('SELECT COUNT(*) n FROM reports').get().n });

  const close = async ({ params }) => {
    ctx.db.prepare('DELETE FROM reports WHERE iid = ?').run(params.iid);
    return { ok: true };
  };

  // ---- the page

  const entry = (n) => ({ ref: n.ref, id: n.it.id, kind: n.kind, title: n.it.title, year: n.it.year ?? null, lib: n.it.lib });
  const cut = (all) => ({ count: all.length, items: all.slice(0, CUT) });
  const byTitle = (a, b) => a.title.localeCompare(b.title) || (a.year ?? 0) - (b.year ?? 0);

  const get = async () => {
    const x = await ix();
    const tmdb = ctx.tmdb?.on === true;
    const self = ctx.ship.name;
    let t0 = performance.now();
    const rest = async () => { if (performance.now() - t0 > 8) { await turn(); t0 = performance.now(); } };
    const own = [...x.byRef.values()].filter((n) => !n.from && (n.kind === 'movie' || n.kind === 'show'));
    await turn();
    const titles = new Map(ctx.db.prepare('SELECT iid, tmdb FROM titles').all().map((r) => [r.iid, r.tmdb]));
    const libs = new Map((await ctx.mirror.libs()).filter((l) => l.ship === self).map((l) => [l.lid, l.name]));
    const lib = (n) => libs.get(n.it.lib) ?? n.it.lib;

    // 1. reported as wrong. A report of a title that is gone goes with it.
    const reported = [];
    for (const r of ctx.db.prepare('SELECT iid, who, at FROM reports ORDER BY at').all()) {
      const n = x.byRef.get(`${self}:${r.iid}`);
      if (n) reported.push({ ...entry(n), library: lib(n), who: r.who, at: r.at });
      else ctx.db.prepare('DELETE FROM reports WHERE iid = ?').run(r.iid);
    }

    // 2. no match. Only when the lookup is on: with it off nothing is matched, and that is no news. A "none of these" has a row.
    const nomatch = [];
    if (tmdb) for (const n of own) if (!titles.has(n.it.id)) nomatch.push({ ...entry(n), library: lib(n) });
    await turn();

    // 3 and 4. the files of each film: copies, and files that are short
    const film = ctx.db.prepare(`SELECT f.path, f.size, json_extract(f.info, '$.duration') ms, json_extract(f.info, '$.video.height') h, json_extract(f.info, '$.video.width') w
      FROM file_items fi JOIN files f ON f.id = fi.file WHERE fi.iid = ? AND f.error IS NULL ORDER BY f.path`);
    const paths = ctx.db.prepare('SELECT f.path FROM file_items fi JOIN files f ON f.id = fi.file WHERE fi.iid = ?');
    const groups = new Map(), short = [];
    for (const n of own) {
      if (n.kind !== 'movie') continue;
      await rest();
      const files = film.all(n.it.id).map((f) => ({ path: f.path, size: f.size ?? 0, ms: Math.round(Number(f.ms) || 0), height: f.h ?? null, width: f.w ?? null }));
      if (!files.length) continue;
      const id = titles.get(n.it.id);
      // a film that TMDB knows is one with any other of its library that TMDB gives the same id. Versions of one film share an item.
      const key = `${n.it.lib}|${Number.isInteger(id) ? 't' + id : n.it.id}`;
      const g = groups.get(key) ?? groups.set(key, { ...entry(n), library: lib(n), files: [] }).get(key);
      g.files.push(...files);
      const run = Number.isInteger(id) && tmdb ? ctx.tmdb.byId('movie', id)?.runtime : null;
      const top = Math.max(...files.map((f) => f.ms));
      if (run >= 20 && top < run * 60_000 * SHORT) short.push({ ...entry(n), library: lib(n), path: files.find((f) => f.ms === top).path, ms: top, runtime: run * 60_000 });
    }
    const copies = [...groups.values()].filter((g) => g.files.length > 1).map((g) => {
      const ms = g.files.map((f) => f.ms);
      return { ...g, differ: Math.max(...ms) - Math.min(...ms) > APART };
    }).sort(byTitle);
    await turn();

    // 4. files that the scan could not read
    const badN = ctx.db.prepare('SELECT COUNT(*) n FROM files WHERE error IS NOT NULL').get().n;
    const bad = ctx.db.prepare('SELECT lid, path, error, size FROM files WHERE error IS NOT NULL ORDER BY path LIMIT ?').all(CUT)
      .map((f) => ({ path: f.path, error: String(f.error).slice(0, 200), size: f.size ?? 0, library: libs.get(f.lid) ?? f.lid }));
    await turn();

    // 5. missing episodes, from the seasons that TMDB gave and that are kept
    const missing = [], misfit = [];
    const today = new Date(Date.now() + DAY).toISOString().slice(0, 10); // a day of room for the time zones
    if (tmdb) {
      for (const n of own) {
        if (n.kind !== 'show' || !Number.isInteger(titles.get(n.it.id))) continue;
        await rest();
        const id = titles.get(n.it.id);
        const have = new Map(); // season: number: the episode that has it
        const eps = x.eps.get(n.ref) ?? [];
        for (const e of eps) {
          const k = e.it.index;
          if (!e.season || !Number.isInteger(k)) continue; // specials are left out, and so is what has no number
          const at = have.get(e.season) ?? have.set(e.season, new Map()).get(e.season);
          at.set(k, e);
          // one file for two numbers: a scan that gives it the first one may call it "Episodes 3-4"
          const two = /^Episodes (\d+)-(\d+)$/.exec(e.it.title ?? '');
          if (two && +two[1] === k) for (let i = k + 1; i <= Math.min(+two[2], k + 7); i++) at.set(i, e);
        }
        const rows = new Map();
        for (const s of have.keys()) {
          await rest();
          const row = ctx.tmdb.season(id, s);
          if (row?.eps) rows.set(s, row);
        }
        if (!eps.length || (have.size && !rows.size)) continue; // TMDB has not been asked about its seasons yet
        let numbered = 0, fit = 0;
        for (const [s, at] of have) for (const k of at.keys()) { numbered++; if (rows.get(s)?.eps[k]) fit++; }
        // a show numbered by date, or by one count through all its seasons, does not fit TMDB
        if (!numbered || fit * 2 < numbered) { misfit.push({ ...entry(n), library: lib(n) }); continue; }
        // the file of the episode before may hold this number too: "S01E03E04"
        const inside = (s, k) => {
          const e = have.get(s).get(k - 1);
          const re = new RegExp(`e0*${k - 1}[ ._-]?e?0*${k}(?!\\d)`, 'i');
          return !!e && paths.all(e.it.id).some((f) => re.test(f.path.slice(f.path.lastIndexOf('/') + 1)));
        };
        const lines = [];
        let total = 0;
        for (const [s, row] of [...rows].sort((a, b) => a[0] - b[0])) {
          const gone = Object.entries(row.eps).filter(([k, e]) => e.aired && e.aired < today && !have.get(s).has(+k) && !inside(s, +k)).map(([k]) => +k).sort((a, b) => a - b);
          if (gone.length) { lines.push(`Season ${s}: ${ranges(gone)}`); total += gone.length; }
        }
        // seasons that TMDB lists and that are not there at all, as one line
        const none = (ctx.tmdb.byId('show', id)?.seasons ?? []).filter((s) => s.eps > 0 && s.aired && s.aired < today && !have.has(s.n));
        if (none.length) {
          lines.push(`${none.length > 1 ? 'Seasons' : 'Season'} ${ranges(none.map((s) => s.n).sort((a, b) => a - b))}: not there at all`);
          total += none.reduce((a, s) => a + s.eps, 0);
        }
        if (lines.length) missing.push({ ...entry(n), library: lib(n), total, lines: lines.slice(0, 30) });
      }
    }
    missing.sort(byTitle);
    misfit.sort(byTitle);

    return {
      tmdb,
      reported: cut(reported),
      nomatch: cut(nomatch.sort(byTitle)),
      copies: cut(copies),
      damaged: { files: { count: badN, items: bad }, short: cut(short.sort(byTitle)) },
      missing: { ...cut(missing), misfit: cut(misfit) },
    };
  };

  const r = (m, p, f, need = 'owner') => [m, p, need, guard(f)];
  return [
    r('POST', '/api/report', report, 'profile'),
    r('GET', '/api/admin/reports', count),
    r('DELETE', '/api/admin/reports/:iid', close),
    r('GET', '/api/admin/health', get),
  ];
}
