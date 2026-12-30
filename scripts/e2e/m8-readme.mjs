// M8 gate: the README, followed word for word on two fresh ships. The commands
// come from the README's own code blocks. Run `fleet reset kinora-pair` first,
// and deploy again afterwards: the last step removes Kinora.
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Gateway, MEDIA as FIXTURES, ROOT, browser, code, playing, report, shown, sleep, thread, until } from './lib.mjs'

const BASE = join(homedir(), '.cache/kinora-m8'), UNIT = 'kinora-m8-trial'
// The folder picker leaves out dot folders, and the fixtures are in one. The
// systemd unit has a /tmp of its own, so they cannot be there either.
const MEDIA = join(ROOT, 'm8-media')
const UNITS = join(process.env.XDG_RUNTIME_DIR, 'systemd/user')
const r = report(), must = (ok, what) => { if (!ok) throw new Error(what) }
const sc = (...a) => execFileSync('systemctl', ['--user', ...a], { stdio: ['ignore', 'pipe', 'pipe'] }).toString()
const files = dir => readdirSync(dir, { recursive: true }).sort().map(f => { const s = statSync(join(dir, f)); return `${f} ${s.size} ${s.mtimeMs}` }).join('\n')
const runs = ship => thread(ship, '=/  m  (strand ,vase)  ;<  =bowl  bind:m  get-bowl  ;<  r=?  bind:m  (scry ? /gu/kinora/$)  (pure:m !>(?:(r 1 0)))').includes('avow 0 %noun 1')

class Person {
  constructor(ship) {
    this.ship = ship; this.gw = new Gateway(ship); this.pier = join(homedir(), 'fleet/piers', ship)
    this.home = join(BASE, ship); this.dir = join(this.home, 'kinora')
    this.env = { ...process.env, HOME: this.home }; delete this.env.XDG_CONFIG_HOME; delete this.env.XDG_DATA_HOME
  }
  sh(line) { return execFileSync('bash', ['-ec', line.replaceAll('<pier>', this.pier)], { cwd: this.dir, env: this.env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 600000 }).toString() }
  async dojo(line) {
    execFileSync('tmux', ['send-keys', '-t', `fleet:${this.ship}`, '-l', line]); execFileSync('tmux', ['send-keys', '-t', `fleet:${this.ship}`, 'Enter'])
    await sleep(5000)
  }
  // "Wait until the folder is there and complete"
  async mounted() {
    let n = -1
    await until('the desk folder', () => { const m = existsSync(join(this.pier, 'kinora')) ? readdirSync(join(this.pier, 'kinora'), { recursive: true }).length : 0; const same = m > 0 && m === n; n = m; return same }, 60000, 2000)
  }
  start(line) {
    const log = openSync(join(this.home, 'log'), 'a')
    this.proc = spawn('bash', ['-c', `exec ${line}`], { cwd: this.dir, env: this.env, stdio: ['ignore', log, log] })
    return this.up()
  }
  up() { return until(`the gateway of ~${this.ship}`, async () => (await fetch(this.gw.url + '/api/me')).ok, 20000) }
  async stop() { if (this.proc?.exitCode === null && !this.proc.signalCode) { const gone = new Promise(f => this.proc.once('exit', f)); this.proc.kill(); await gone } }
}

const fed = new Person('fed'), pel = new Person('pel'), both = [fed, pel]
let b
try {
  for (const p of both) if (existsSync(join(p.pier, 'kinora')) || runs(p.ship)) throw new Error(`~${p.ship} is not fresh: run fleet reset kinora-pair`)
  if (existsSync(join(UNITS, `${UNIT}.service`))) throw new Error(`${UNIT} is there already`)
  rmSync(BASE, { recursive: true, force: true })
  for (const p of both) { mkdirSync(join(p.home, '.config'), { recursive: true }); execFileSync('git', ['clone', '-q', ROOT, p.dir]) }
  const md = readFileSync(join(fed.dir, 'README.md'), 'utf8').split('\n## Install\n')[1].split('\n## ')[0]
  const blocks = [...md.matchAll(/^ *```(\w*)\n([\s\S]*?)^ *```/gm)].map(m => ({ sh: m[1] === 'sh', lines: m[2].split('\n').map(l => l.trim()).filter(Boolean) }))
  const find = x => { const k = blocks.find(k => k.sh && k.lines.join().includes(x)); must(k, `the README has no "${x}"`); return k.lines.join('\n') }
  const check = find('gateway/check.js'), start = find('gateway/main.js'), config = find('config.example.json')
  rmSync(MEDIA, { recursive: true, force: true }); cpSync(FIXTURES, MEDIA, { recursive: true })
  const films = files(MEDIA)

  for (const p of both) await r.check(`~${p.ship}: install the desk, build, configure, check and start`, async () => {
    for (const k of blocks) {
      if (k.sh) { if (![check, start].includes(k.lines.join('\n'))) p.sh(k.lines.join('\n')) }
      else for (const l of k.lines) { await p.dojo(l); if (l.startsWith('|mount')) await p.mounted() }
      if (k.lines.join('\n') === config) {
        // two gateways on one machine need two ports, and a test stays off the network
        const f = join(p.home, '.config/kinora.json'), c = JSON.parse(readFileSync(f, 'utf8'))
        writeFileSync(f, JSON.stringify({ ...c, ship: `http://127.0.0.1:${p.gw.eyre}`, port: p.gw.port, host: '127.0.0.1' }))
        must((statSync(f).mode & 0o777) === 0o600, 'others can read the config')
      }
    }
    await until('the agent', () => runs(p.ship), 120000, 2000)
    const said = p.sh(check)
    must(!said.includes('MISSING') && said.includes('not signed in'), said)
    await p.start(start)
  })

  b = await browser()
  const open = async (p, viewport = { width: 1280, height: 720 }) => { const q = await (await b.newContext({ viewport })).newPage(); q.setDefaultTimeout(20000); await q.goto(p.gw.url); return q }
  const btn = (p, name) => p.getByRole('button', { name, exact: true }).click()
  const sw = (d, name) => d.getByRole('switch', { name, exact: true }).setChecked(true)
  const section = async (p, name) => { if (!await p.getByRole('navigation', { name: 'Owner sections' }).count()) { await btn(p, 'Profile'); await p.getByRole('menuitemradio', { name: /Owner/ }).click() } await p.getByRole('navigation', { name: 'Owner sections' }).getByRole('link', { name, exact: true }).click() }
  const play = async (p, title) => {
    await p.locator('.top nav a', { hasText: 'Movies' }).first().click()
    await p.locator('.grid .card', { hasText: title }).first().click(); await p.locator('.info h1', { hasText: title }).waitFor()
    await p.getByRole('link', { name: /^(Play|Resume)/ }).first().click(); await playing(p)
  }
  const page = {}
  for (const p of both) await r.check(`~${p.ship}: sign in, and the check now sees the agent and the wire`, async () => {
    const q = page[p.ship] = await open(p)
    await q.getByRole('tab', { name: 'I am the owner' }).click(); await q.getByLabel('Access code').fill(code(p.ship)); await btn(q, 'Sign in')
    await q.locator('.top nav').waitFor()
    const said = p.sh(check)
    for (const x of ['The %kinora agent runs.', 'can stream to and from other ships']) must(said.includes(x), `no "${x}" in: ${said}`)
    must(!said.includes('MISSING'), said)
    await section(q, 'Status'); await q.getByText('Films and music can go to and come from other ships.').waitFor()
  })
  for (const p of both) await page[p.ship]?.screenshot({ path: join(BASE, `${p.ship}.png`) })
  const F = page.fed, C = page.pel
  must(F && C, 'nobody is signed in')

  await r.check('add films and shows, and watch one', async () => {
    for (const [name, kind, dir] of [['Movies', 'Films', 'Movies'], ['TV', 'Shows', 'TV']]) {
      await section(F, 'Libraries'); await btn(F, 'Add a library')
      const d = F.getByRole('dialog', { name: 'Add a library' }), pick = F.getByRole('dialog', { name: 'Choose a folder' })
      await d.getByLabel('Name').fill(name); await d.getByRole('radio', { name: kind, exact: true }).click(); await btn(d, 'Add a folder')
      for (const x of join(MEDIA, dir).split('/').filter(Boolean)) await pick.getByRole('button', { name: x, exact: true }).click()
      await btn(pick, 'Use this folder'); await btn(d, 'Add library'); await d.waitFor({ state: 'hidden' })
      await until('the scan', () => F.getByRole('button', { name: `Scan ${name} now` }).isEnabled(), 90000)
    }
    await play(F, 'Harbor Lights'); await F.goBack()
  })
  await r.check('share with a friend, who accepts and watches', async () => {
    await section(F, 'Sharing'); await btn(F, 'Share with a ship')
    const d = F.getByRole('dialog', { name: 'Share with a ship' })
    await d.getByLabel('Ship name').fill('~pel'); await sw(d, 'Every library'); await btn(d, 'Save share'); await d.waitFor({ state: 'hidden' })
    await btn(F, 'Preview what ~pel sees'); const look = F.getByRole('dialog', { name: 'What ~pel sees' }); await look.getByText('Harbor Lights').waitFor(); await btn(look, 'Close')
    await section(C, 'Sharing'); await C.getByRole('button', { name: 'Accept the share from ~fed' }).click()
    await C.locator('.top nav a', { hasText: 'Movies' }).first().waitFor(); await play(C, 'Night Ferry')
  })
  await r.check('end the share, and what plays stops', async () => {
    await section(F, 'Sharing'); const t = Date.now()
    await btn(F, 'Revoke share with ~pel'); await F.getByRole('alertdialog').getByRole('button', { name: /Revoke/ }).click()
    let last = -1, still = 0
    await until('the picture stands still', async () => { const s = await shown(C); still = !s || s.time === last ? still + 1 : 0; last = s?.time; return still >= 4 }, 90000, 500)
    const s = Math.round((Date.now() - t) / 1000) - 2
    must(s <= 35, `it played on for ${s} s, and the README says half a minute`)
    return `after ${s} s`
  })
  await r.check('pair a child\'s tablet, which cannot open the owner area', async () => {
    await section(F, 'Profiles'); await btn(F, 'Add a profile')
    const d = F.getByRole('dialog', { name: 'Add a profile' })
    await d.getByLabel('Name').fill('Junior'); await sw(d, 'Every library'); await sw(d, 'Limit by age rating'); await d.getByLabel('Highest age that may be shown').fill('7')
    await btn(d, 'Save'); await d.waitFor({ state: 'hidden' })
    const T = await open(fed, { width: 1024, height: 768 })
    await T.getByRole('tab', { name: 'Pair this device' }).click(); await btn(T, 'Get a pairing code')
    const said = await T.locator('.paircode').innerText(); must(/^[A-Z0-9]{6}$/.test(said), 'the code is not six letters and digits')
    await section(F, 'Devices'); await btn(F, 'Pair a device')
    const q = F.getByRole('dialog', { name: 'Pair a device' })
    await q.getByLabel('Code on the device').fill(said); await q.getByLabel('Name for the device').fill('Tablet'); await sw(q, 'Junior'); await btn(q, 'Pair device'); await q.waitFor({ state: 'hidden' })
    await until('the tablet is in', async () => { const who = T.locator('button.profile'); if (await who.count()) await who.first().click(); return T.locator('.top nav').count() })
    await T.locator('.top nav a', { hasText: 'Movies' }).first().click(); await T.locator('.grid .card', { hasText: 'Paper Moons' }).waitFor()
    must(!await T.locator('.grid .card', { hasText: 'Quiet Storm' }).count(), 'it shows a film above the limit')
    await T.goto(fed.gw.url + '/#/owner'); await sleep(1000)
    must(!await T.getByRole('navigation', { name: 'Owner sections' }).count(), 'the owner area opens')
    must(await T.evaluate(async () => (await fetch('/api/admin/profiles')).status) === 403, 'the owner API answers')
    await T.context().close()
  })
  await r.check('the systemd unit runs it, and starts it again when it dies', async () => {
    await fed.stop()
    // the unit as it is, with the trial's home for %h
    const unit = readFileSync(join(fed.dir, 'install/kinora.service'), 'utf8').replaceAll('%h', fed.home).replace('[Service]', `[Service]\nEnvironment=HOME=${fed.home}`)
    mkdirSync(UNITS, { recursive: true }); writeFileSync(join(UNITS, `${UNIT}.service`), unit)
    sc('daemon-reload'); sc('start', UNIT); await fed.up()
    await F.goto(fed.gw.url); await play(F, 'Harbor Lights'); await F.goBack()
    const pid = () => +sc('show', '-p', 'MainPID', '--value', UNIT), was = pid()
    sc('kill', '-s', 'KILL', UNIT); await until('a new process', () => pid() && pid() !== was); await fed.up()
    await F.reload(); await F.locator('.top nav').waitFor()
  })
  await r.check('remove it: nothing runs, and the films are untouched', async () => {
    const line = readFileSync(join(fed.dir, 'README.md'), 'utf8').match(/`(\|uninstall [^`]+)`/)[1]
    sc('stop', UNIT); await pel.stop()
    for (const p of both) { await p.dojo(line); await until('the agent stops', () => !runs(p.ship), 30000, 1000); rmSync(join(p.home, '.local/share/kinora'), { recursive: true }) }
    must(files(MEDIA) === films, 'the film folders changed')
  })
} catch (e) { await r.check('the gate itself', () => { throw e }) } finally {
  await b?.close()
  rmSync(MEDIA, { recursive: true, force: true })
  for (const p of both) await p.stop()
  if (existsSync(join(UNITS, `${UNIT}.service`))) { try { sc('stop', UNIT) } catch { /* it may not run */ } rmSync(join(UNITS, `${UNIT}.service`)); sc('daemon-reload') }
}
process.exit(r.done())
