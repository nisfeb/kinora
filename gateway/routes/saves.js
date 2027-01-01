// Titles of friends that are being saved into our own libraries. For the owner only.
import { fail, guard, obj } from './browse.js';

const REF = /^~[a-z-]{3,60}:[a-z0-9]{8,32}$/, LID = /^[a-z0-9-]{1,32}$/, ID = /^[0-9a-f]{16}$/;
const gone = () => fail(404, 'missing', 'That is not in the list.');

export default function saves(ctx) {
  const r = (m, p, f) => [m, `/api/admin/saves${p}`, 'owner', guard(f)];
  return [
    r('GET', '', () => ({ folder: ctx.saves.folder, saves: ctx.saves.list() })),
    r('POST', '', ({ body, who }) => {
      const { ref, lid } = obj(body);
      if (typeof ref !== 'string' || !REF.test(ref) || (lid !== undefined && (typeof lid !== 'string' || !LID.test(lid)))) throw fail(400, 'bad-request', 'Send a title and a library.');
      return ctx.saves.add({ ref, lid, pid: who.pid });
    }),
    r('POST', '/:id/again', ({ params }) => { if (!ID.test(params.id) || !ctx.saves.again(params.id)) throw gone(); return { ok: true }; }),
    r('DELETE', '', async () => { await ctx.saves.clear(); return { ok: true }; }),
    r('DELETE', '/:id', async ({ params }) => { if (!ID.test(params.id) || !(await ctx.saves.remove(params.id))) throw gone(); return { ok: true }; }),
  ];
}
