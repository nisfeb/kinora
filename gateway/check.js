// node gateway/check.js <config.json>: says what is missing before Kinora can
// run, and what to do about it. It changes nothing. Exits 1 if something that
// Kinora cannot do without is missing.
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, statSync, statfsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { parseConfig } from './main.js';

const run = promisify(execFile);
const GIB = 2 ** 30;

// Gives [{level: 'ok' | 'warn' | 'bad', text}]. No code, cookie or key is in it.
export async function check(file, { path = process.env.PATH, dist = new URL('../client/dist/index.html', import.meta.url).pathname, statfs = statfsSync } = {}) {
  const out = [];
  const say = (level, text) => out.push({ level, text });
  const [major] = process.versions.node.split('.').map(Number);
  say(major >= 26 ? 'ok' : 'bad', major >= 26 ? `Node ${process.versions.node}` : `Node ${process.versions.node} is too old. Install version 26 or newer.`);

  const has = async (cmd, args) => run(cmd, args, { env: { PATH: path }, maxBuffer: 16 * 2 ** 20 }).then((r) => r.stdout, () => null);
  if ((await has('ffprobe', ['-version'])) === null) say('bad', 'ffprobe was not found. Install ffmpeg.');
  const enc = await has('ffmpeg', ['-hide_banner', '-encoders']);
  if (enc === null) say('bad', 'ffmpeg was not found. Install it.');
  else {
    const miss = ['libx264', 'aac'].filter((e) => !enc.includes(` ${e} `));
    say(miss.length ? 'bad' : 'ok', miss.length ? `This ffmpeg cannot make ${miss.join(' or ')}. Install a full build.` : 'ffmpeg');
    if (!(await has('ffmpeg', ['-hide_banner', '-filters']))?.includes(' zscale ')) say('warn', 'This ffmpeg has no zscale filter, so HDR films cannot be converted for ordinary screens.');
  }
  if (existsSync(dist)) say('ok', 'The client is built.');
  else say('bad', 'The client is not built. Run: cd client && npm ci && npm run build');

  let c;
  try {
    c = parseConfig(JSON.parse(readFileSync(file, 'utf8')));
    say('ok', `The config ${file}`);
  } catch (e) {
    // a parse error quotes the file, and the file may hold a key
    say('bad', `The config ${file} cannot be used: ${e.code === 'ENOENT' ? 'there is no such file. Copy install/config.example.json there.' : e instanceof SyntaxError ? 'it is not valid JSON.' : e.message}`);
    return out;
  }
  if (c.tmdbKey && statSync(file).mode & 0o077) say('warn', `Other users of this machine can read your TMDB key. Run: chmod 600 ${file}`);

  let dir = c.data;
  while (!existsSync(dir)) dir = dirname(dir);
  try {
    accessSync(dir, constants.W_OK);
    const s = statfs(dir), free = (s.bavail * s.bsize) / GIB;
    say(free < 30 ? 'warn' : 'ok', `The data folder ${c.data}, with ${Math.floor(free)} GiB free${free < 30 ? '. Prepared video may use 20 GiB, unless you lower that in the settings.' : ''}`);
  } catch { say('bad', `The data folder ${c.data} cannot be written.`); }

  const get = (p, cookie) => fetch(c.ship + p, { redirect: 'manual', signal: AbortSignal.timeout(5000), headers: cookie ? { cookie } : {} });
  let name = '';
  try { name = (await (await get('/~/host')).text()).trim(); } catch { /* below */ }
  if (!/^~[a-z-]+$/.test(name)) {
    say('bad', `No ship answers at ${c.ship}. Start it, and check "ship" in the config.`);
    return out;
  }
  say('ok', `The ship ${name}`);

  let cookie = null;
  const dbFile = join(c.data, 'kinora.db');
  if (existsSync(dbFile)) {
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try { cookie = db.prepare("SELECT value FROM settings WHERE key = 'ship.cookie'").get()?.value ?? null; } catch { /* a new file */ } finally { db.close(); }
  }
  const agent = cookie ? await get('/~/scry/kinora/profiles.json', cookie).catch(() => null) : null;
  agent?.body?.cancel();
  if (!agent || agent.status === 403 || (agent.status >= 300 && agent.status < 400)) {
    say('warn', `Kinora is not signed in to ${name} yet. Start the gateway, open http://localhost:${c.port} and sign in with the +code, then run this again to check the rest.`);
    return out;
  }
  say(agent.ok ? 'ok' : 'bad', agent.ok ? 'The %kinora agent runs.' : `The %kinora agent does not run on ${name}. Install the desk.`);
  const wire = await get('/~_~/blob/transfers', cookie).catch(() => null);
  wire?.body?.cancel();
  if (wire?.status === 200) say('ok', 'The ship can stream to and from other ships.');
  else if (wire?.status === 503) say('warn', 'The ship runs without --blob-wire. You can watch your own films, and nothing goes to or comes from other ships.');
  else say('warn', 'The ship does not run the blob Vere. You can watch your own films, and nothing goes to or comes from other ships.');
  return out;
}

if (import.meta.main) {
  if (!process.argv[2]) { console.error('usage: node gateway/check.js <config.json>'); process.exit(2); }
  const out = await check(process.argv[2]);
  for (const { level, text } of out) console.log(`${{ ok: 'ok     ', warn: 'note   ', bad: 'MISSING' }[level]} ${text}`);
  process.exit(out.some((x) => x.level === 'bad') ? 1 : 0);
}
