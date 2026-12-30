// Reading the fragments that ffmpeg writes and building our own from the
// samples. ffmpeg cuts its fragments where it likes, which is no use for
// segments that must join up whichever run made them. So play.js takes the
// samples out and cuts them again at exact times.

const MAX_BOX = 1 << 30;

export function* boxes(b, o = 0, end = b.length) {
  while (o + 8 <= end) {
    let size = b.readUInt32BE(o), h = 8;
    if (size === 1) {
      if (o + 16 > end) throw new Error('bad box');
      size = Number(b.readBigUInt64BE(o + 8));
      h = 16;
    } else if (size === 0) size = end - o;
    if (size < h || o + size > end) throw new Error('bad box');
    yield { type: b.toString('latin1', o + 4, o + 8), start: o, body: o + h, end: o + size };
    o += size;
  }
}

const child = (b, box, type) => {
  for (const c of boxes(b, box.body, box.end)) if (c.type === type) return c;
  return null;
};

// ids and timescales of the tracks in an init segment: Map id -> {kind, scale}
export function tracks(init) {
  const out = new Map();
  for (const moov of boxes(init)) {
    if (moov.type !== 'moov') continue;
    for (const trak of boxes(init, moov.body, moov.end)) {
      if (trak.type !== 'trak') continue;
      const tkhd = child(init, trak, 'tkhd');
      const mdia = child(init, trak, 'mdia');
      const mdhd = mdia && child(init, mdia, 'mdhd');
      const hdlr = mdia && child(init, mdia, 'hdlr');
      if (!tkhd || !mdhd || !hdlr) throw new Error('bad init');
      const id = init.readUInt32BE(tkhd.body + (init[tkhd.body] === 1 ? 20 : 12));
      const scale = init.readUInt32BE(mdhd.body + (init[mdhd.body] === 1 ? 20 : 12));
      if (!scale) throw new Error('bad init');
      out.set(id, { kind: init.toString('latin1', hdlr.body + 8, hdlr.body + 12), scale });
    }
  }
  return out;
}

const S64 = (b, o) => Number(b.readBigInt64BE(o));

// buf is one moof followed by its mdat. Gives the samples in order, each
// {track, dts, dur, cts, flags, data}. dts is in the track's timescale.
export function samples(buf) {
  const out = [];
  let moof = null, mdat = null;
  for (const bx of boxes(buf)) {
    if (bx.type === 'moof') moof = bx;
    else if (bx.type === 'mdat') mdat = bx;
  }
  if (!moof || !mdat) throw new Error('bad fragment');
  for (const traf of boxes(buf, moof.body, moof.end)) {
    if (traf.type !== 'traf') continue;
    let track = 0, dd = 0, ds = 0, df = 0, dts = null;
    for (const bx of boxes(buf, traf.body, traf.end)) {
      const p = bx.body, fl = buf.readUIntBE(p + 1, 3);
      if (bx.type === 'tfhd') {
        // the data offsets are taken from the moof, so a base offset cannot be right
        if (fl & 1 || !(fl & 0x20000)) throw new Error('bad fragment');
        track = buf.readUInt32BE(p + 4);
        let q = p + 8;
        if (fl & 2) q += 4;
        if (fl & 8) { dd = buf.readUInt32BE(q); q += 4; }
        if (fl & 16) { ds = buf.readUInt32BE(q); q += 4; }
        if (fl & 32) df = buf.readUInt32BE(q);
      } else if (bx.type === 'tfdt') {
        dts = buf[p] === 1 ? S64(buf, p + 4) : buf.readUInt32BE(p + 4);
      } else if (bx.type === 'trun') {
        if (dts === null || !track) throw new Error('bad fragment');
        const n = buf.readUInt32BE(p + 4);
        let q = p + 8, at = moof.start;
        if (fl & 1) { at += buf.readInt32BE(q); q += 4; } else throw new Error('bad fragment');
        let first = null;
        if (fl & 4) { first = buf.readUInt32BE(q); q += 4; }
        for (let i = 0; i < n; i++) {
          let dur = dd, size = ds, flags = i === 0 && first !== null ? first : df, cts = 0;
          if (fl & 0x100) { dur = buf.readUInt32BE(q); q += 4; }
          if (fl & 0x200) { size = buf.readUInt32BE(q); q += 4; }
          if (fl & 0x400) { const f = buf.readUInt32BE(q); q += 4; if (!(i === 0 && first !== null)) flags = f; }
          if (fl & 0x800) { cts = buf[p] === 0 ? buf.readUInt32BE(q) : buf.readInt32BE(q); q += 4; }
          if (at < mdat.body || at + size > mdat.end) throw new Error('bad fragment');
          out.push({ track, dts, dur, cts, flags, data: buf.subarray(at, at + size) });
          dts += dur;
          at += size;
        }
      }
    }
  }
  return out;
}

export const isSync = (s) => !(s.flags & 0x10000);

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

// One media segment: a moof and an mdat holding every part's samples.
// parts: [{track, samples}], each with its dts already on the film's timeline.
export function segment(seq, parts) {
  parts = parts.filter((p) => p.samples.length);
  const trafSize = (p) => 8 + 16 + 20 + 20 + 16 * p.samples.length;
  const moofSize = 8 + 16 + parts.reduce((a, p) => a + trafSize(p), 0);
  const total = parts.reduce((a, p) => a + p.samples.reduce((x, s) => x + s.data.length, 0), 0);
  const head = Buffer.alloc(moofSize + 8);
  let o = 0;
  const box = (size, type) => { head.writeUInt32BE(size, o); head.write(type, o + 4, 'latin1'); o += 8; };
  box(moofSize, 'moof');
  box(16, 'mfhd'); o += 4; head.writeUInt32BE(seq, o); o += 4;
  let data = moofSize + 8;
  for (const p of parts) {
    box(trafSize(p), 'traf');
    box(16, 'tfhd'); head.writeUInt32BE(0x20000, o); o += 4; head.writeUInt32BE(p.track, o); o += 4;
    box(20, 'tfdt'); head.writeUInt32BE(0x01000000, o); o += 4; head.writeBigUInt64BE(BigInt(p.samples[0].dts), o); o += 8;
    box(20 + 16 * p.samples.length, 'trun');
    head.writeUInt32BE(0x01000f01, o); o += 4;
    head.writeUInt32BE(p.samples.length, o); o += 4;
    head.writeInt32BE(data, o); o += 4;
    for (const s of p.samples) {
      head.writeUInt32BE(s.dur, o); head.writeUInt32BE(s.data.length, o + 4);
      head.writeUInt32BE(s.flags, o + 8); head.writeInt32BE(s.cts, o + 12);
      o += 16;
      data += s.data.length;
    }
  }
  head.writeUInt32BE(8 + total, o); head.write('mdat', o + 4, 'latin1');
  return Buffer.concat([head, ...parts.flatMap((p) => p.samples.map((s) => s.data))]);
}

// Splits a byte stream into top-level boxes. push(chunk) gives the finished ones.
export class BoxReader {
  chunks = [];
  len = 0;

  push(chunk) {
    this.chunks.push(chunk);
    this.len += chunk.length;
    const out = [];
    for (;;) {
      if (this.len < 8) return out;
      this.merge(16);
      const head = this.chunks[0];
      let size = head.readUInt32BE(0);
      if (size === 1) {
        if (head.length < 16) return out;
        size = Number(head.readBigUInt64BE(8));
      }
      if (size < 8 || size > MAX_BOX) throw new Error('bad box');
      if (this.len < size) return out;
      this.merge(size);
      const all = this.chunks[0];
      out.push({ type: all.toString('latin1', 4, 8), buf: all.subarray(0, size) });
      this.len -= size;
      this.chunks = size === all.length ? [] : [all.subarray(size)];
    }
  }

  // make the first chunk at least k bytes, or everything there is
  merge(k) {
    k = Math.min(k, this.len);
    if (this.chunks[0].length >= k) return;
    let n = 0, i = 0;
    while (n < k) n += this.chunks[i++].length;
    this.chunks.splice(0, i, Buffer.concat(this.chunks.slice(0, i)));
  }
}
