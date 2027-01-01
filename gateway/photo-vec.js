// The way to the AI of photo search: one python process (photo-ai.py) that is asked one thing at a time. It is started
// when it is needed and ended when it has been idle. One that dies, hangs or writes what is not its language fails what
// waited and is left alone for a while, so that a broken one is never started again and again.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const SCRIPT = new URL('./photo-ai.py', import.meta.url).pathname;
const FILES = ['vision_model.onnx', 'text_model_quantized.onnx', 'tokenizer.json', 'nudity_model.onnx'];
export const DIM = 768;

export class Vec {
  #dir; #cmd; #log; #o; #p = null; #cur = null; #queue = []; #n = 0; #idle = null; #until = 0; #buf = ''; #err = ''; #seen = new Set(); #closed = false;

  // dir: the data folder, with ai/venv and ai/model. cmd: the program to run instead, for tests.
  constructor({ dir, cmd, log = () => {}, idle = 300_000, rest = 60_000, wait = { image: 60_000, text: 20_000, load: 180_000 } }) {
    this.#dir = dir; this.#cmd = cmd; this.#log = log; this.#o = { idle, rest, wait };
  }

  #python() { return join(this.#dir, 'ai/venv/bin/python'); }
  present() { return Boolean(this.#cmd) || (existsSync(this.#python()) && FILES.every((f) => existsSync(join(this.#dir, 'ai/model', f)))); }
  // 'off' is not installed, 'failed' is resting after a fault, else 'on'
  state() { return !this.present() ? 'off' : Date.now() < this.#until ? 'failed' : 'on'; }

  // body is {image: path} or {text}. Gives the vector as a Buffer of 768 bytes, and for an image
  // {vec, lewd}, where lewd is the chance of nudity in 1000. An `error` of the AI for one picture
  // rejects only that one. Anything else that goes wrong rejects all that wait and starts the rest.
  ask(body) {
    if (this.#closed) return Promise.reject(new Error('stopped'));
    if (this.state() !== 'on') return Promise.reject(new Error(`the AI is ${this.state()}`));
    return new Promise((res, rej) => { this.#queue.push({ body, res, rej }); this.#pump(); });
  }

  #pump() {
    if (this.#cur || !this.#queue.length) return;
    clearTimeout(this.#idle);
    const job = this.#cur = this.#queue.shift();
    try { this.#start(); } catch (e) { return this.#die(e); }
    const kind = job.body.image ? 'image' : 'text';
    job.n = ++this.#n;
    job.kind = kind;
    job.timer = setTimeout(() => this.#die(new Error('the AI did not answer in time')), this.#seen.has(kind) ? this.#o.wait[kind] : this.#o.wait.load);
    this.#p.stdin.write(JSON.stringify({ n: job.n, ...job.body }) + '\n', () => {});
  }

  #start() {
    if (this.#p) return;
    const m = join(this.#dir, 'ai/model');
    const [cmd, ...args] = this.#cmd ?? ['nice', '-n', '19', this.#python(), '-I', SCRIPT, m];
    // no write of .pyc files: the data folder is the only place that the gateway may write, and it is not for code
    const p = this.#p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1' } });
    this.#buf = this.#err = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (s) => this.#read(p, s));
    p.stderr.on('data', (c) => { this.#err = (this.#err + c).slice(-300); });
    p.stdin.on('error', () => {}); // the exit says it
    p.on('error', (e) => p === this.#p && this.#die(e));
    p.on('close', (code) => {
      if (p !== this.#p) return;
      this.#p = null;
      if (this.#cur) this.#die(new Error(`the AI ended (${code})`));
    });
  }

  #read(p, s) {
    if (p !== this.#p) return;
    this.#buf += s;
    if (this.#buf.length > 1 << 16) return this.#die(new Error('the AI wrote too much'));
    let i;
    while ((i = this.#buf.indexOf('\n')) >= 0 && p === this.#p) {
      const line = this.#buf.slice(0, i);
      this.#buf = this.#buf.slice(i + 1);
      let r = null;
      try { r = JSON.parse(line); } catch { /* r stays null */ }
      const job = this.#cur;
      const v = typeof r?.v === 'string' ? Buffer.from(r.v, 'base64') : null;
      // anything that is not the answer to what was asked means that the process cannot be trusted
      if (!job || r?.n !== job.n || (v ? v.length !== DIM || v.toString('base64') !== r.v || (job.kind === 'image' && !(Number.isInteger(r.x) && r.x >= 0 && r.x <= 1000)) : typeof r.error !== 'string')) return this.#die(new Error('the AI gave an answer that is not its own'));
      clearTimeout(job.timer);
      this.#cur = null;
      this.#seen.add(job.kind);
      if (v) job.res(job.kind === 'image' ? { vec: v, lewd: r.x } : v); else job.rej(Object.assign(new Error(r.error), { picture: true }));
      if (this.#queue.length) this.#pump();
      else this.#idle = setTimeout(() => this.#end(), this.#o.idle).unref();
    }
  }

  #kill() {
    const p = this.#p;
    this.#p = null;
    if (!p) return;
    p.kill('SIGKILL');
  }
  #end() { this.#kill(); this.#seen.clear(); }

  #die(e) {
    this.#log(`the AI failed: ${e.message}${this.#err ? ` (${this.#err.trim().slice(-120)})` : ''}`);
    this.#kill();
    this.#seen.clear();
    this.#until = Date.now() + this.#o.rest;
    const all = [this.#cur, ...this.#queue].filter(Boolean);
    this.#cur = null;
    this.#queue = [];
    for (const j of all) { clearTimeout(j.timer); j.rej(e); }
  }

  stop() {
    this.#closed = true;
    clearTimeout(this.#idle);
    const all = [this.#cur, ...this.#queue].filter(Boolean);
    this.#cur = null;
    this.#queue = [];
    for (const j of all) { clearTimeout(j.timer); j.rej(new Error('stopped')); }
    this.#kill();
  }
}
