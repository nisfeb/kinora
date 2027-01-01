import { sendFile } from '../http.js';
import { fail, int, obj, qs } from './browse.js';
import { guard } from './browse.js';

// Photo libraries. Every route for viewers goes through ctx.photos, which filters by what the profile may see, in the
// query. An id that is hidden answers as one that is not there.
const ID = /^[0-9a-f]{12}$/;
const PID = /^[0-9a-f]{16}$/;
const TAG = /^[0-9a-f]{12}$/;
const missing = () => fail(404, 'missing', 'That is not here.');

export default function photos(ctx) {
  const p = ctx.photos;
  if (!p) return [];

  const lib = (v) => (v === undefined ? undefined : ID.test(v) ? v : (() => { throw missing(); })());

  const list = ({ who, query }) => {
    const q = qs(query);
    const sort = q.sort ?? 'taken', dir = q.dir ?? 'desc';
    if (!['taken', 'random'].includes(sort) || !['asc', 'desc'].includes(dir)) throw fail(400, 'bad-request', 'sort is taken or random, dir is asc or desc.');
    return p.list(who, {
      lib: lib(q.lib), album: q.album, year: q.year === undefined ? undefined : int(q.year, 0, 1000, 3000),
      q: (q.q ?? '').trim().slice(0, 200), sort, dir, saver: q.saver === '1', best: q.best === undefined ? undefined : q.best === '1' ? 1 : q.best === '0' ? 0 : (() => { throw fail(400, 'bad-request', 'best is 1 or 0.'); })(), at: q.at === undefined ? undefined : PID.test(q.at) ? q.at : '',
      offset: int(q.offset, 0, 0, 1e7), limit: int(q.limit, 100, 1, 200),
    });
  };
  const albums = ({ who, query }) => {
    const l = lib(qs(query).lib);
    if (l === undefined) throw fail(400, 'bad-request', 'Send lib.');
    return p.albums(who, l);
  };
  const image = async ({ req, res, who, params }) => {
    if (!PID.test(params.id) || !TAG.test(params.tag) || !['thumb', 'view'].includes(params.size)) throw missing();
    const file = await p.file(who, params.id, params.tag, params.size);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    await (ctx.sendFile ?? sendFile)(req, res, file, 'image/jpeg');
  };

  const r = (m, path, need, f) => [m, path, need, guard(f)];
  const a = (m, path, f) => r(m, `/api/admin/photos${path}`, 'owner', f);
  const id = (params) => lib(params.id) ?? (() => { throw missing(); })();
  return [
    r('GET', '/api/photos/libraries', 'profile', ({ who }) => p.libraries(who)),
    r('GET', '/api/photos/albums', 'profile', albums),
    r('GET', '/api/photos', 'profile', list),
    r('GET', '/api/photos/:id/:tag/:size', 'profile', image),
    a('GET', '', () => p.status()),
    a('POST', '', ({ body }) => p.save(null, obj(body))),
    a('POST', '/scan', ({ body }) => p.scan(lib(obj(body).id))),
    a('PUT', '/:id', ({ params, body }) => p.save(id(params), obj(body))),
    a('PUT', '/:id/:photo', ({ params, body }) => (PID.test(params.photo) ? p.pick(id(params), params.photo, obj(body).pick) : (() => { throw missing(); })())),
    a('DELETE', '/:id', ({ params }) => p.remove(id(params))),
  ];
}
