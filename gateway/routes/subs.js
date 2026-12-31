// Subtitles from the internet, for the owner and for titles of our own ship (docs/FEATURES.md section 8).
// Who may ask is decided by the router (need 'owner'), so nobody else learns that this exists or whether a key is set.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { filesOf } from '../media/open.js';
import { OpenSubtitles, SubsError } from '../opensubtitles.js';
import { drop, fileOf, hashOf, langOf, listed, put, textOf } from '../substore.js';
import { core, fail, guard, int, obj, qs } from './browse.js';

const REF = /^(~[a-z-]+):([a-z0-9]{8,32})$/;

export default function subs(ctx) {
  const { ix } = core(ctx);
  const c = ctx.config ?? {};
  const api = ctx.subs ??= new OpenSubtitles({ key: c.openSubtitlesKey, user: c.openSubtitlesUser, password: c.openSubtitlesPassword });
  const root = join(c.data, 'custom', 'subs');
  const flight = new Map();
  const on = () => api.hasKey && ctx.db.prepare("SELECT value FROM settings WHERE key = 'subs'").get()?.value === 'true';

  // A title of our own ship that the owner's profile may see, and the file that `version` names.
  async function mine(ref, version, who) {
    const m = REF.exec(ref ?? '');
    const n = m && m[1] === ctx.ship.name ? (await ix()).byRef.get(ref) : null;
    if (!n || (n.kind !== 'movie' && n.kind !== 'episode') || !(await ctx.mirror.visible(who.pid)).has(ref)) throw fail(404, 'missing', 'No such film or episode.');
    const f = filesOf(ctx.db, m[2])[version];
    if (!f?.info.video) throw fail(404, 'missing', 'That version is not here.');
    const st = await stat(f.r.path).catch(() => null);
    if (!st?.isFile() || st.size !== f.r.size || Math.floor(st.mtimeMs) !== f.r.mtime) throw fail(409, 'changed', 'The file changed. A rescan will fix it.');
    return { n, hash: await hashOf(f.r.path, f.r.size, f.r.mtime).catch(() => { throw fail(409, 'changed', 'The file cannot be read.'); }) };
  }

  const kept = async (hash) => (await listed(root, hash)).map(({ lang, file }) => ({ lang, file }));

  // Our own words for the provider's trouble, and nothing else, so that no key, address or link gets out.
  const ask = async (f) => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof SubsError) throw fail(e.status, e.code, e.message);
      if (e?.status) throw e;
      ctx.log?.('a subtitle could not be fetched or saved', typeof e?.code === 'string' ? { message: e.code } : undefined);
      throw fail(500, 'failed', 'The subtitle could not be fetched or saved.');
    }
  };
  const lang = (v) => langOf(v) ?? (() => { throw fail(400, 'bad-request', 'lang is a language code such as en or pt-BR.'); })();
  const file = (v) => fileOf(v) ?? (() => { throw fail(400, 'bad-request', 'file is the number of a subtitle file.'); })();
  const version = (v) => int(v, 0, 0, 99);

  const search = async ({ params, query, who }) => {
    const q = qs(query);
    const l = lang(q.lang ?? 'en');
    const { n, hash } = await mine(params.ref, version(q.version), who);
    const have = await kept(hash);
    const out = { on: on(), key: api.hasKey, lang: l, have, results: [], left: api.left, daily: api.daily };
    if (!out.on) return out;
    const show = n.kind === 'episode' && n.show ? (await ix()).byRef.get(n.show) : null;
    const ep = n.kind === 'episode';
    try {
      const hits = await api.search({
        query: show ? show.it.title : n.it.title, year: ep ? null : n.it.year, type: ep ? 'episode' : 'movie',
        season: show ? n.season : null, episode: show ? n.it.index : null, lang: l,
      });
      out.results = hits.map((h) => ({ ...h, have: have.some((x) => x.lang === h.lang && x.file === h.file) }));
    } catch (e) {
      if (!(e instanceof SubsError)) await ask(() => { throw e; });
      out.problem = { error: e.code, message: e.message }; // the list of what is kept is still good
      Object.assign(out, { left: api.left, daily: api.daily });
    }
    return out;
  };

  const download = async ({ params, body, who }) => {
    const b = obj(body);
    const [l, id, v] = [lang(b.lang), file(b.file), version(b.version)];
    if (!api.hasKey) throw fail(409, 'no-key', 'No OpenSubtitles key is set in the config file.');
    if (!on()) throw fail(409, 'subs-off', 'Subtitles from the internet are switched off.');
    const { hash } = await mine(params.ref, v, who);
    const k = `${hash}.${l}.${id}`;
    // a double tap costs one download, and a file that is here is not fetched again
    const here = (await listed(root, hash)).some((x) => x.lang === l && x.file === id);
    // nothing between the look at flight and its set may wait, or two taps at once make two downloads
    if (!here && !flight.has(k)) {
      const p = ask(async () => {
        const { link } = await api.download(id);
        const text = textOf(await api.file(link), l);
        if (text === null) throw new SubsError('bad-file', 'What OpenSubtitles sent is not a subtitle that can be used.');
        await put(root, hash, l, id, text);
      }).finally(() => flight.delete(k));
      flight.set(k, p);
    }
    await flight.get(k);
    return { ok: true, have: await kept(hash), left: api.left };
  };

  const remove = async ({ params, query, who }) => {
    const q = qs(query);
    const [l, id, v] = [lang(q.lang), file(q.file), version(q.version)];
    const { hash } = await mine(params.ref, v, who);
    if (!(await ask(() => drop(root, hash, l, id)))) throw fail(404, 'missing', 'That subtitle is not here.');
    return { ok: true, have: await kept(hash) };
  };

  const r = (m, f) => [m, '/api/subs/:ref', 'owner', guard(f)];
  return [r('GET', search), r('POST', download), r('DELETE', remove)];
}
