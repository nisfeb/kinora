# Inside the agent and the gateway

The interfaces between modules, so that parts can be written apart. `docs/API.md` covers everything that crosses a process.

## Hoon

`desk/lib/kinora-policy.hoon` is pure and is the only place that decides who may have what. Item maps passed to it already have edits applied.

```hoon
++  age-of     |=(rating=@t ^-((unit @ud) ..))          ::  'PG-13' -> 13, unknown -> ~
++  effective  |=([=item edit=(unit edit)] ^-(item ..))
++  chain      |=([=iid items=(map iid item)] ^-((list item) ..))  ::  self first, then ancestors. ~ when any is missing or a loop
++  rating-in  |=((list item) ^-((unit @t) ..))         ::  nearest
++  labels-in  |=((list item) ^-((set @t) ..))          ::  union
++  judge      |=([=limits host=ship =iid items=(map iid item) now=@da what=?(%play %load)] ^-((unit reason) ..))  ::  ~ is yes
++  visible    |=([=limits host=ship items=(map iid item) now=@da] ^-((set iid) ..))   ::  judge with %play
++  public     |=(reason ^-(reason ..))                 ::  what others may be told
++  for-shelf  |=([=limits host=ship items=(map iid item) now=@da] ^-((map iid item) ..))
++  no-limits  ^-(limits ..)
++  nothing    ^-(limits ..)                            ::  the bunt of a new managed profile: no libraries
```

`judge` checks in this order: item exists, `until`, library or item list, blocked and allowed labels, rating, downloads. `for-shelf` returns the visible items, ready to send. An item whose parent is not visible loses its parent, and takes the inherited rating and labels, so that the friend's own limits still work.

`desk/lib/kinora-json.hoon` has `++enjs` (with `item`, `library`, `limits`, `profile`, `share`, `shelf`, `watch`, `playlist`, `stream`, `op`, `result`, `update`, `ref`, `reason`) and `++dejs` (with `action` and what it needs). `dejs` crashes on bad input, and the agent never sees it. Marks `kinora-action` (json and noun), `kinora-update` (json and noun), `kinora-peer` and `kinora-shelf` (noun only).

## Gateway

Node 26, ES modules, standard library only, no build step. Tests are `node --test gateway/`. A test never needs a ship, except the ones in `scripts/`.

| File | Exports |
|---|---|
| `main.js` | reads the config, builds `ctx`, starts the server, stops cleanly on SIGTERM |
| `db.js` | `openDb(dir)` gives a `DatabaseSync` with the schema below, upgraded by `user_version` |
| `ship.js` | `class Ship extends EventEmitter`: `new Ship({url, db})`, `start()`, `stop()`, `up`, `name`, `login(code)`, `scry(path)`, `poke(action)` (rejects on a nack), `http(method, path, {headers, body, signal})` for blob routes. Emits `up`, `down`, `fact`. |
| `mirror.js` | `class Mirror extends EventEmitter`: `new Mirror(ship)`, `ready`, `item(ref)`, `children(ref)`, `all()`, `libs()`, `profiles()`, `visible(pid)` (a Promise of a Set), `may(pid, ref, what)`, `watch(pid)` (a Promise of a Map), `lists(pid)`. Emits `changed`, `watch`, `lists`, `profiles`, `shares`, `serve`, `answer`, `revoke`, `stop`. Throws `Unavailable` when it cannot be sure. |
| `auth.js` | devices, pairing, PINs, `who(req)` gives `{device, owner, pid}` or null |
| `http.js` | `serve(ctx, routes)`, the router, JSON bodies up to 1 MB, errors, static files with a strict CSP, ranges through `sendFile(req, res, path, type)` |
| `routes/*.js` | each exports `(ctx) => [[method, '/api/items/:ref', need, handler]]`, `need` is `none`, `device`, `profile` or `owner`. The handler gets `{req, res, params, query, body, who}` and returns JSON or handles `res` itself. |
| `routes/session.js` | signing in (core) |
| `routes/browse.js`, `routes/admin.js` | browsing and owner tools |
| `routes/play.js` | playing |
| `scan.js` | `class Scanner extends EventEmitter`: `new Scanner({db, dataDir, push})`, `scan(lid)`, `status()`, `stop()`. `push({set, del})` sends to the agent. |
| `saves.js` | `class Saves`: a friend's films and episodes into our own libraries. `add({ref, pid, lid})`, `list()`, `remove(id)`, `clear()`, `again(id)`, `yield(ship)` |
| `names.js`, `nfo.js`, `art.js` | `parseName(relPath, kind)`, `parseNfo(text)`, `Art` (`file(tag)`, `scaled(tag, width)`) |
| `media/probe.js` | `probe(path)` gives `Info` |
| `media/keyframes.js` | `keyframes(path, info)` gives sorted milliseconds. Reads the MKV cues or the MP4 sample tables, and only falls back to reading every packet. |
| `media/decide.js` | `decide(info, caps, {height, maxHeight, audio, sub, remote})` gives `{mode, video, audio, height, burn}` |
| `media/play.js` | `openPlay({path, info, keyframes, decision, dir, encoder})` gives `{play, init(), seg(n, signal), sub(n), close()}`. `init`, `seg` and `sub` give a Promise of a file path. |
| `wire.js`, `remote.js` | milestone 2 |

`ctx` is `{config, db, ship, mirror, auth, scanner, art, plays, log}`. `log` never prints a cookie, code, ticket, PIN or token.

`Info` is `{container, duration, size, bitrate, video: {index, codec, profile, level, pixFmt, width, height, fps, hdr, codecs}, audio: [{index, lang, title, codec, channels, default}], subs: [{index | path, lang, title, codec, forced, default, kind}], chapters: [{at, title}]}`. `codecs` is the RFC 6381 string. `index` is ffmpeg's stream index.

```sql
libraries (lid TEXT PRIMARY KEY, name TEXT, kind TEXT)
paths     (lid TEXT, path TEXT, PRIMARY KEY (lid, path))
files     (id INTEGER PRIMARY KEY, lid TEXT, path TEXT UNIQUE, size INTEGER, mtime INTEGER,
           info TEXT, keyframes TEXT, subs TEXT, error TEXT)       -- JSON in TEXT. A double episode has two rows in file_items
file_items(file INTEGER, iid TEXT, PRIMARY KEY (file, iid))        -- the way from an item to its versions
pushed    (iid TEXT PRIMARY KEY, lid TEXT, hash TEXT)              -- what the agent has, so a rescan sends only changes
art       (iid TEXT, kind TEXT, tag TEXT, path TEXT, PRIMARY KEY (iid, kind))
devices   (id TEXT PRIMARY KEY, token TEXT UNIQUE, name TEXT, owner INTEGER, profiles TEXT, profile TEXT, created INTEGER, seen INTEGER)
pins      (pid TEXT PRIMARY KEY, hash TEXT, tries INTEGER, until INTEGER)
settings  (key TEXT PRIMARY KEY, value TEXT)
```

Tokens are stored as SHA-256 hashes. Watch state lives in the agent.
