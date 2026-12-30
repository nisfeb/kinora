// Keyframe times in milliseconds on the film's timeline (zero is info.start).
// MKV cues and MP4 sample tables are read with a few small reads. Anything
// odd falls back to ffprobe, which reads every packet.
import { open } from 'node:fs/promises';
import { exec, input } from './probe.js';
import { boxes } from './fmp4.js';

const MAX_TABLE = 64 << 20;
const FULL_READ = (Number(process.env.KINORA_FULL_READ_MB) || Infinity) * 1e6; // for media on a slow or shared network link
const MAX_SAMPLES = 5e6; // a film has well under a million frames

async function readAt(fh, pos, len) {
  const b = Buffer.alloc(len);
  const { bytesRead } = await fh.read(b, 0, len, pos);
  return b.subarray(0, bytesRead);
}

// ---- MP4 ----

async function findMoov(fh, size) {
  for (let pos = 0; pos + 8 <= size;) {
    const h = await readAt(fh, pos, 16);
    let len = h.readUInt32BE(0), head = 8;
    if (len === 1) { len = Number(h.readBigUInt64BE(8)); head = 16; } else if (len === 0) len = size - pos;
    if (len < head) throw new Error('bad box');
    if (h.toString('latin1', 4, 8) === 'moov') {
      if (len > MAX_TABLE) throw new Error('moov too big');
      return readAt(fh, pos, len);
    }
    pos += len;
  }
  throw new Error('no moov');
}

const find = (b, box, ...path) => {
  for (const t of path) {
    let hit = null;
    for (const c of boxes(b, box.body, box.end)) if (c.type === t) { hit = c; break; }
    if (!hit) return null;
    box = hit;
  }
  return box;
};

// runs of [count, value] read from a table starting at the entry count
function table(b, box, entry) {
  const n = b.readUInt32BE(box.body + 4);
  if (box.body + 8 + n * entry > box.end) throw new Error('bad table');
  return n;
}

export function mp4Times(moov, info) {
  const top = [...boxes(moov)].find((x) => x.type === 'moov');
  const trak = [...boxes(moov, top.body, top.end)].filter((x) => x.type === 'trak')[info.video.index];
  if (!trak) throw new Error('no track');
  const mdia = find(moov, trak, 'mdia');
  const hdlr = find(moov, mdia, 'hdlr');
  if (moov.toString('latin1', hdlr.body + 8, hdlr.body + 12) !== 'vide') throw new Error('not video');
  const mdhd = find(moov, mdia, 'mdhd');
  const scale = moov.readUInt32BE(mdhd.body + (moov[mdhd.body] === 1 ? 20 : 12));
  const stbl = find(moov, mdia, 'minf', 'stbl');
  const stts = find(moov, stbl, 'stts'), ctts = find(moov, stbl, 'ctts'), stss = find(moov, stbl, 'stss');
  if (!stts || !scale) throw new Error('no tables');

  // the first real edit decides where media time zero falls
  let mediaTime = 0, lead = 0;
  const elst = find(moov, trak, 'edts', 'elst');
  if (elst) {
    const v = moov[elst.body];
    const mvhd = find(moov, top, 'mvhd');
    const movieScale = moov.readUInt32BE(mvhd.body + (moov[mvhd.body] === 1 ? 20 : 12));
    const n = moov.readUInt32BE(elst.body + 4), sz = v === 1 ? 20 : 12;
    for (let i = 0, o = elst.body + 8; i < n && o + sz <= elst.end; i++, o += sz) {
      const dur = v === 1 ? Number(moov.readBigUInt64BE(o)) : moov.readUInt32BE(o);
      const mt = v === 1 ? Number(moov.readBigInt64BE(o + 8)) : moov.readInt32BE(o + 4);
      if (mt === -1) lead += dur / movieScale;
      else { mediaTime = mt; break; }
    }
  }

  const sync = [];
  if (stss) {
    const n = table(moov, stss, 4);
    if (n > MAX_SAMPLES) throw new Error('too many sync samples');
    for (let i = 0; i < n; i++) sync.push(moov.readUInt32BE(stss.body + 8 + i * 4));
  }
  const nsttsE = table(moov, stts, 8);
  const nctts = ctts ? table(moov, ctts, 8) : 0;
  // the counts come from the file: bound the walk before it starts
  let total = 0;
  for (let e = 0; e < nsttsE; e++) total += moov.readUInt32BE(stts.body + 8 + e * 8);
  if (total > MAX_SAMPLES) throw new Error('too many samples');

  // walk the time and offset runs together once, picking out the sync samples
  const out = [];
  let sample = 1, dts = 0, si = 0, ci = 0, cLeft = nctts ? moov.readUInt32BE(ctts.body + 8) : Infinity;
  const cOff = () => (nctts ? (moov[ctts.body] === 0 ? moov.readUInt32BE(ctts.body + 12 + ci * 8) : moov.readInt32BE(ctts.body + 12 + ci * 8)) : 0);
  for (let e = 0; e < nsttsE; e++) {
    const count = moov.readUInt32BE(stts.body + 8 + e * 8), delta = moov.readUInt32BE(stts.body + 12 + e * 8);
    for (let i = 0; i < count; i++, sample++, dts += delta) {
      while (cLeft === 0 && ci + 1 < nctts) { ci++; cLeft = moov.readUInt32BE(ctts.body + 8 + ci * 8); }
      if (cLeft !== Infinity) cLeft--;
      if (stss ? sync[si] === sample : true) {
        out.push(((dts + cOff() - mediaTime) / scale + lead) * 1000);
        si++;
      }
      if (stss && si >= sync.length) return out;
    }
  }
  return out;
}

async function mp4(path, info) {
  const fh = await open(path);
  try {
    const { size } = await fh.stat();
    return mp4Times(await findMoov(fh, size), info);
  } finally {
    await fh.close();
  }
}

// ---- MKV ----

const SEGMENT = 0x18538067, SEEKHEAD = 0x114d9b74, INFO = 0x1549a966, TRACKS = 0x1654ae6b, CUES = 0x1c53bb6b, CLUSTER = 0x1f43b675;

// An element at o: its id, where the body starts, and its size (-1 if unknown).
function element(b, o) {
  if (o >= b.length) return null;
  const il = Math.clz32(b[o]) - 24 + 1;
  if (il > 4 || o + il >= b.length) return null;
  const id = b.readUIntBE(o, il);
  const sl = Math.clz32(b[o + il]) - 24 + 1;
  if (sl > 8 || o + il + sl > b.length) return null;
  let size = b[o + il] & (0xff >> sl);
  let unknown = size === 0xff >> sl;
  for (let i = 1; i < sl; i++) {
    const v = b[o + il + i];
    size = size * 256 + v;
    if (v !== 0xff) unknown = false;
  }
  return { id, body: o + il + sl, size: unknown ? -1 : size };
}

const uint = (b, o, n) => (n === 0 ? 0 : n <= 6 ? b.readUIntBE(o, n) : Number(b.readBigUInt64BE(o + n - 8)));

function* kids(b, o, end) {
  while (o < end) {
    const e = element(b, o);
    if (!e || e.size < 0 || e.body + e.size > end) throw new Error('bad element');
    yield { ...e, end: e.body + e.size };
    o = e.body + e.size;
  }
}

async function mkv(path, info) {
  const fh = await open(path);
  try {
    const head = await readAt(fh, 0, 1 << 17);
    const ebml = element(head, 0);
    if (!ebml || ebml.id !== 0x1a45dfa3) throw new Error('not mkv');
    const seg = element(head, ebml.body + ebml.size);
    if (!seg || seg.id !== SEGMENT) throw new Error('no segment');
    let scale = 1e6, cuesAt = null, video = null, trackNo = 0;
    let o = seg.body;
    for (;;) {
      const e = element(head, o);
      if (!e || e.size < 0 || e.id === CLUSTER) break;
      const end = e.body + e.size;
      if (end > head.length && e.id !== CUES) break; // not all read: the cues are found through the seek head
      if (e.id === SEEKHEAD) {
        for (const s of kids(head, e.body, end)) {
          if (s.id !== 0x4dbb) continue;
          let id = 0, pos = 0;
          for (const f of kids(head, s.body, s.end)) {
            if (f.id === 0x53ab) id = uint(head, f.body, f.size);
            if (f.id === 0x53ac) pos = uint(head, f.body, f.size);
          }
          if (id === CUES) cuesAt = seg.body + pos;
        }
      } else if (e.id === INFO) {
        for (const f of kids(head, e.body, end)) if (f.id === 0x2ad7b1) scale = uint(head, f.body, f.size);
      } else if (e.id === TRACKS) {
        let i = 0;
        for (const t of kids(head, e.body, end)) {
          if (t.id !== 0xae) continue;
          let no = 0, type = 0;
          for (const f of kids(head, t.body, t.end)) {
            if (f.id === 0xd7) no = uint(head, f.body, f.size);
            if (f.id === 0x83) type = uint(head, f.body, f.size);
          }
          if (i++ === info.video.index && type === 1) video = no;
        }
        trackNo = video ?? 0;
      } else if (e.id === CUES) cuesAt ??= o;
      o = end;
    }
    if (!trackNo || cuesAt === null) throw new Error('no cues');
    const ch = await readAt(fh, cuesAt, 16);
    const c = element(ch, 0);
    if (!c || c.id !== CUES || c.size < 0 || c.size > MAX_TABLE) throw new Error('bad cues');
    const body = await readAt(fh, cuesAt + c.body, c.size);
    if (body.length !== c.size) throw new Error('short cues');
    const out = [];
    for (const p of kids(body, 0, body.length)) {
      if (p.id !== 0xbb) continue;
      let time = null, on = false;
      for (const f of kids(body, p.body, p.end)) {
        if (f.id === 0xb3) time = uint(body, f.body, f.size);
        if (f.id === 0xb7) for (const g of kids(body, f.body, f.end)) if (g.id === 0xf7 && uint(body, g.body, g.size) === trackNo) on = true;
      }
      if (on && time !== null) out.push((time * scale) / 1e6);
    }
    return out;
  } finally {
    await fh.close();
  }
}

// ---- the slow way ----

async function packets(path, info, signal) {
  const out = await exec('ffprobe', ['-v', 'error', '-select_streams', String(info.video.index), '-show_entries', 'packet=pts_time,flags',
    '-of', 'csv=p=0', ...input(path)], { timeout: 30 * 60000, signal });
  const t = [];
  for (const line of out.split('\n')) {
    const [pts, flags] = line.split(',');
    if (flags?.startsWith('K') && pts !== 'N/A' && pts !== '') t.push(Number(pts) * 1000);
  }
  return t;
}

const clean = (t, info) => {
  const r = [...new Set(t.map((x) => Math.round(x - info.start)))].sort((a, b) => a - b);
  return r;
};

// Believable keyframes: some, the first near the start, all before the end.
const ok = (k, info) => k.length > 0 && k[0] <= 10000 && k[k.length - 1] <= info.video.duration + 1000;

export async function keyframes(path, info, signal) {
  if (!info.video) throw new Error('no video');
  const fast = info.container === 'mp4' || info.container === 'mov' ? mp4 : info.container === 'mkv' || info.container === 'webm' ? mkv : null;
  if (fast) {
    try {
      const k = clean(await fast(path, info), info);
      if (ok(k, info)) return k;
    } catch { // a file the fast reader does not understand goes to ffprobe
    }
  }
  // Without its keyframes a film still plays. It is transcoded where it could have been copied.
  if (info.size > FULL_READ) throw new Error('too big to read whole');
  return clean(await packets(path, info, signal), info);
}

// for the tests: both ways, so they can be compared
export const slow = async (path, info) => clean(await packets(path, info), info);
