#!/usr/bin/env python3
"""Write a small valid PGS .sup: three cues, each a framed bar with stripes.
usage: pgs.py OUT.sup WIDTH HEIGHT"""
import struct, sys

out, W, H = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
OW, OH = 400, 80
X, Y = (W - OW) // 2, H - OH - 40
CUES = [(5, 10), (20, 25), (40, 45)]  # seconds shown

def seg(kind, pts, body):
    return b"PG" + struct.pack(">IIBH", pts, 0, kind, len(body)) + body

def run(c, n):  # one RLE run of colour c, length n (n < 16384)
    if c == 0:
        return bytes([0, n]) if n < 64 else bytes([0, 0x40 | n >> 8, n & 255])
    if n == 1:
        return bytes([c])
    return bytes([0, 0x80 | n]) + bytes([c]) if n < 64 else bytes([0, 0xC0 | n >> 8, n & 255, c])

def row(y):
    # colour 1 white, 2 dark; white border and white stripes inside
    if y < 4 or y >= OH - 4:
        return [(1, OW)]
    r, x = [(1, 4)], 4
    while x < OW - 4:
        n = min(10, OW - 4 - x)
        r.append((1 if (x // 10) % 3 == 0 and 20 <= y < 60 else 2, n))
        x += n
    r.append((1, 4))
    return r

rle = b"".join(b"".join(run(c, n) for c, n in row(y)) + b"\0\0" for y in range(OH))
pds = bytes([0, 0]) + b"".join(bytes([i, *p]) for i, p in
      enumerate([(16, 128, 128, 0), (235, 128, 128, 255), (16, 128, 128, 200)]))
ods = struct.pack(">HBB", 0, 0, 0xC0) + (len(rle) + 4).to_bytes(3, "big") + struct.pack(">HH", OW, OH) + rle
wds = bytes([1, 0]) + struct.pack(">HHHH", X, Y, OW, OH)
end = lambda t: seg(0x80, t, b"")

def pcs(n, state, objs):
    b = struct.pack(">HHBHBBBB", W, H, 0x10, n, state, 0, 0, len(objs))
    for _ in objs:
        b += struct.pack(">HBBHH", 0, 0, 0, X, Y)
    return b

# empty set at t=0 so the demuxer does not shift every cue back by the first pts
data, n = seg(0x16, 0, pcs(0, 0x00, [])) + seg(0x17, 0, wds) + end(0), 1
for a, z in CUES:
    t = a * 90000
    data += seg(0x16, t, pcs(n, 0x80, [1])) + seg(0x17, t, wds) + seg(0x14, t, pds) + seg(0x15, t, ods) + end(t)
    t = z * 90000
    data += seg(0x16, t, pcs(n + 1, 0x00, [])) + seg(0x17, t, wds) + end(t)
    n += 2
open(out, "wb").write(data)
