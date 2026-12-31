import { fail, obj } from './routes/browse.js';
import { profileOf, shareOf, shipOf } from './routes/admin.js';
import { filing, folderAction } from './routes/folders.js';
import { groupId, known, newGroup, shape } from './routes/groups.js';

const bad = (m) => fail(400, 'bad-request', m);
const MAX_ACTIONS = 20;
const own = (o, k) => Object.hasOwn(o, k);
const missing = (what) => fail(404, 'missing', `No such ${what}.`);

// The pokes for a list of changes to folders, groups, profiles and shares, to be asked of the agent and
// never sent. Each is checked by the code of the route that really does it, against the state as the
// ones before it leave it, so a folder made in the list can be filled and given in the same list.
// The caller chooses the id of anything new. Nothing here is the client's JSON as it came.
export async function planActions(ctx, who, list, ix) {
  if (!Array.isArray(list) || !list.length || list.length > MAX_ACTIONS) throw bad(`actions must be a list of 1 to ${MAX_ACTIONS} changes.`);
  const { acc, have } = await known(ctx);
  const fs = structuredClone(have.folders), gs = structuredClone(acc.groups ?? {});
  have.folders = fs;
  have.profiles = structuredClone(have.profiles);
  have.shares = structuredClone(have.shares);
  const vis = await ctx.mirror.visible(who.pid);
  const out = [];
  for (const a of list) {
    const keys = Object.keys(obj(a));
    if (keys.length !== 1) throw bad('Each change is one thing.');
    const k = keys[0], v = obj(a[k]);
    if (k === 'folder') {
      const act = folderAction(fs, typeof v.fid === 'string' ? v.fid : '', v);
      const f = act.folder;
      fs[f.fid] = { name: f.name, parent: f.parent, items: fs[f.fid]?.items ?? [] };
      out.push(act);
    } else if (k === 'drop-folder') {
      if (typeof v.fid !== 'string' || !own(fs, v.fid)) throw missing('folder');
      delete fs[v.fid];
      out.push({ 'drop-folder': { fid: v.fid } });
    } else if (k === 'folder-items') {
      if (typeof v.fid !== 'string' || !own(fs, v.fid)) throw missing('folder');
      const { add, del } = await filing(v, fs, v.fid, vis, ix);
      fs[v.fid].items = [...fs[v.fid].items.filter((r) => !del.includes(r) || add.includes(r)), ...add.filter((r) => !fs[v.fid].items.includes(r))];
      out.push({ 'folder-items': { fid: v.fid, add, del } });
    } else if (k === 'group') {
      const gid = typeof v.gid === 'string' ? v.gid : '';
      const b = obj(v.group);
      const old = own(gs, gid) ? gs[gid] : null;
      if (!old) groupId(gid);
      const g = old ? shape(b, old, have) : newGroup({ groups: gs }, b, have);
      if (!old && !g.name) throw bad('A group needs a name.');
      gs[gid] = g;
      out.push({ group: { gid, group: g } });
    } else if (k === 'drop-group') {
      if (typeof v.gid !== 'string' || !own(gs, v.gid)) throw missing('group');
      delete gs[v.gid];
      out.push({ 'drop-group': { gid: v.gid } });
    } else if (k === 'profile') {
      if (typeof v.pid !== 'string' || !own(have.profiles, v.pid)) throw missing('profile');
      const p = profileOf(v.pid, obj(v.profile), have.profiles[v.pid]);
      have.profiles[v.pid] = p;
      out.push({ profile: { pid: v.pid, profile: p } });
    } else if (k === 'share') {
      const ship = shipOf(v.ship);
      const s = shareOf(ship, v, own(have.shares, ship) ? have.shares[ship] : undefined, ctx.ship.name);
      have.shares[ship] = s;
      out.push({ share: s });
    } else if (k === 'unshare') {
      const ship = shipOf(v.ship);
      if (!own(have.shares, ship)) throw missing('share');
      delete have.shares[ship];
      out.push({ unshare: { ship } });
    } else throw bad('That change is not known.');
  }
  return out;
}
