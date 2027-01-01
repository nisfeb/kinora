// A stand-in for photo-ai.py in tests: node photo-ai-stub.js <mode> [file]. The vector of a text is the unit vector of
// place `spot(text)`, and that of a picture is one of the place of the size of its file.
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const spot = (t) => [...t.toLowerCase()].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 768, 7);
const vec = (k) => { const b = Buffer.alloc(768); b.writeInt8(127, k); return b.toString('base64'); };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, file] = process.argv.slice(2);
  if (file && mode !== 'crash-once') appendFileSync(file, `${process.pid}\n`);
  const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  createInterface({ input: process.stdin }).on('line', (line) => {
    const r = JSON.parse(line);
    if (mode === 'crash') process.exit(3);
    if (mode === 'crash-once' && !existsSync(file)) { writeFileSync(file, 'x'); process.exit(3); }
    if (mode === 'hang') return;
    if (mode === 'garbage') return void process.stdout.write('hello there\n');
    if (mode === 'wrong-n') return say({ n: r.n + 1, v: vec(1) });
    if (mode === 'short') return say({ n: r.n, v: Buffer.alloc(5).toString('base64') });
    if (mode === 'error' && r.image) return say({ n: r.n, error: 'cannot read' });
    say({ n: r.n, x: +(process.env.X ?? 0), v: vec(r.text !== undefined ? spot(r.text) : statSync(r.image).size % 768) });
  });
}
