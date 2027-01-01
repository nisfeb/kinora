# Kinora contracts

Four parties talk to each other: the client, the gateway, the agent, and the agent of another ship. This file is the contract between them. `desk/sur/kinora.hoon` is the source of truth for the agent's types. Change a contract here first, in its own commit, and then change the code.

## 1. Common shapes

- **Ref**: `~ship:iid`, for example `~fed:k3m9x2ab`. It names an item everywhere outside its host. An item id (`iid`) matches `[a-z0-9]{8,32}`. The gateway derives it from the library id and the item's identity (film title and year, or show, season and episode), so a rescan gives the same id and two versions of a film share one. Without the gateway, the agent keeps the id of a film it has and gives a new one from the library id and the path.
- **Times** are integers in milliseconds. Dates are milliseconds since 1970, except `aired`, which is `YYYY-MM-DD` or empty.
- **Missing values** are `null` where the Hoon type is a unit. Sets and lists are arrays. Maps are objects. Every key is always present in what the agent and gateway send. A decoder ignores keys that it does not know.
- **Item**

```json
{"id":"k3m9x2ab","lib":"movies","kind":"movie","parent":null,"index":null,
 "title":"Harbor Lights","sort":"harbor lights","year":2001,"rating":"PG",
 "labels":[],"genres":["Drama"],"collections":[],
 "people":[{"name":"Ann Example","role":"Mara","job":"actor"}],
 "studio":"","tagline":"","summary":"...","aired":"","duration":90000,
 "height":1080,"added":1766966400000,"art":{"poster":"9f3c21aa"}}
```

`kind` is `movie`, `show`, `season`, `episode`, `artist`, `album` or `track`. Music is in `docs/MUSIC.md`. An `art` value is a short hash of the image, so a changed image gets a new URL. `added` is when the gateway first saw the file, in milliseconds. A show or season takes its newest child's date, and the first scan of a library uses file times. A child without a rating takes the nearest ancestor's rating. Labels add up from ancestors.

- **Library**: `{"name":"Movies","kind":"movie"}`, kind `movie`, `show` or `music`.
- **Limits**

```json
{"libs":["~fed:movies"],"items":["~fed:k3m9x2ab"],"age":13,"unrated":false,
 "allow":[],"block":["horror"],"downloads":false,"height":1080,"streams":2,
 "until":null,"folders":["p4x8d2m9q1zt"]}
```

`libs: null` means every library. `age: null` means no age limit. `height`, `streams` and `until` may be null. `folders` are the granted folders. A grant covers the folders inside, also those made later. It only opens the library check, so age, labels, downloads and the end date still apply. The agent reads a missing `folders` as empty. The gateway and `%kinora-web` put the stored ones in when a page leaves the key out.

- **Folder**: `{"name":"Kids","parent":null,"items":["~fed:k3m9x2ab"]}`. Its id (`fid`) is 12 random characters of `a-z0-9` and is never used again. `items` are films, shows, artists or albums, ours or a friend's. A title can be in several folders. At most 1,000 folders, 8 levels and 5,000 titles in one folder. A name has 1 to 100 characters.
- **Group**: a named set of people, with what it opens and what it limits. Its id (`gid`) is made like a `fid`.

```json
{"name":"Teens","pids":["kid"],"ships":["~pel"],
 "libs":["~fed:movies"],"folders":["p4x8d2m9q1zt"],
 "age":13,"unrated":false,"block":["horror"]}
```

At most 100 groups, and in one group 200 members, 200 folders and 100 blocked labels. A member is a profile that exists and is not an owner, or a ship that has a share.

**Limits that really apply.** A person's own limits and those of all their groups are combined. `libs` and `folders` add up, and own `libs: null` stays null. `age` is the lowest that anybody set. `unrated` is yes only if every source that sets an age says yes. `block` adds up. `items`, `allow`, `downloads`, `height`, `streams` and `until` are the person's own. Then the titles of the granted folders go into `items`.

- **Edit**: what the owner changed. It wins over every scan.

```json
{"title":null,"sort":null,"year":null,"rating":"PG","labels":["x"],
 "summary":null,"genres":null,"collections":null,
 "people":null,"studio":null,"tagline":null,"aired":null,
 "clear":["year"],"tags":["Heist"],"art":{"poster":"9f3c21aa07bd"}}
```

`null` is untouched. `clear` holds `year` or `rating`, and that field is then shown as empty. In a poke it is a list of the two names, which names both fields and replaces the whole list, or an object such as `{"year":true,"rating":false}` which changes only the fields that it names. The agent keeps the object form apart from the list by the keys `clear-year` and `clear-rating`. A cleared rating counts as no rating. `tags` are added to the labels, which are those of the edit or else those of the scan. `art` lies over the scanned `art`.

- **Reason**: the terms of `+$reason` as strings. A visibility reason (`library`, `rating`, `unrated`, `label`, `expired`) is only ever shown to the owner. Everyone else gets `missing`.

## 2. Gateway to agent

The gateway uses the owner's Eyre session: `POST /~/login`, `/~/channel/<uid>` for pokes and the subscription, and `/~/scry/kinora/<path>.json` for reads. All of it is refused unless the source is our own ship.

### Pokes, mark `kinora-action`

Each is an object with one key, the action's name.

| JSON | Meaning |
|---|---|
| `{"library":{"lid":"movies","library":{...}}}` | add or rename a library |
| `{"drop-library":{"lid":"movies"}}` | remove it and its items |
| `{"items":{"set":[item...],"del":["iid"...]}}` | scan results, at most 200 a poke, parents before children |
| `{"edit":{"iid":"..","edit":edit}}` | change an item's edits, see the rule below |
| `{"tag":{"iids":["iid"..],"add":["Heist"],"del":[]}}` | tags of at most 200 titles. At most 50 for a title, of 1 to 100 characters |
| `{"art":{"iid":"..","kind":"poster","tag":"9f3c21aa07bd"}}` | the owner's picture. `kind` is `poster`, `backdrop` or `thumb`. `tag` matches `[a-z0-9]{1,64}`, and null brings the found one back |
| `{"moved":{"from":"iid","to":"iid"}}` | a renamed file gave a title a new id. Sent before the new item, and it does nothing when `to` is in the catalog already. It copies the edit, the folder places and the single title grants, each unless `to` has its own, and it moves history, watchlist and playlists |
| `{"folder":{"fid":"..","name":"Kids","parent":null}}` | make, rename or move a folder. The parent must exist and must not be the folder itself or one inside it |
| `{"folder-items":{"fid":"..","add":["ref"..],"del":["ref"..]}}` | put titles in and take titles out, at most 200 in all. A title to add must exist |
| `{"drop-folder":{"fid":".."}}` | its titles stay in their libraries, its folders move up to its parent, and its grants go |
| `{"group":{"gid":"..","group":group}}` | add or replace a group |
| `{"drop-group":{"gid":".."}}` | its grants and its limits go |
| `{"profile":{"pid":"kid","profile":{"name":"Kid","color":"#aabbcc","owner":false,"limits":{...}}}}` | add or change |
| `{"drop-profile":{"pid":"kid"}}` | the profile `owner` cannot be dropped |
| `{"share":{"ship":"~pel","limits":{...},"comet":false}}` | share, or change a share |
| `{"unshare":{"ship":"~pel"}}` | |
| `{"accept":{"ship":"~fed"}}`, `{"leave":{"ship":"~fed"}}` | shares that we receive |
| `{"progress":{"pid":"owner","ref":"~fed:..","pos":61000,"duration":90000}}` | past 92 percent counts as watched and clears the position |
| `{"watched":{"pid":"owner","refs":["~fed:.."],"done":true}}` | |
| `{"later":{"pid":"owner","ref":"~fed:..","on":true}}` | the watchlist |
| `{"playlist":{"pid":"owner","id":"p1","playlist":{"name":"Friday","items":["~fed:.."],"at":0}}}` | replace a playlist |
| `{"drop-playlist":{"pid":"owner","id":"p1"}}` | |
| `{"ask":{"id":"<random>","pid":"owner","ship":"~fed","op":{...}}}` | ask another ship, section 4 |
| `{"serve":{"id":"..","ship":"~pel","result":{"ok":true,"body":"<json text>"}}}` | answer a friend. Or `{"ok":false,"reason":"busy"}` |
| `{"stop":{"ship":"~pel","sid":".."}}` | end a friend's stream |
| `{"room":{..}}`, `{"room-end":{..}}`, `{"room-hide":{..}}`, `{"beat":{..}}` | watching together, see [TOGETHER.md](TOGETHER.md) |

**Missing keys in `edit`.** A missing key keeps what is stored, and null undoes the change to that field. So a save sends only what it changes, two saves at once keep both changes, and an older page cannot bring a cleared rating back. A gateway from before this rule sends the first eight keys every time and leaves the others out. A null `year` or `rating` does not touch `clear`, so a cleared rating stays cleared until `clear` says otherwise or a rating is set. `tags` and `art` in this poke are ignored, because they have pokes of their own. A year or rating with a value drops its own `clear`, a `clear` drops the stored value, and a poke that sets and clears the same field is refused. So are an empty title, more than 100 people, a name, role, studio or tagline of more than 300 characters, and a `job` other than `actor`, `director`, `writer` or `artist`. An edit, tag or picture that makes an item larger than 16,384 jammed bytes is refused, unless it was as large before, because a friend's ship drops such an item.

Limits or a group with more than 200 `folders`, with more than 100 labels in `allow` or `block`, or with a label that is empty or longer than 100 characters are refused.

A profile in a group cannot become an owner. Limits that name a folder which does not exist lose that name when they are stored. A group loses such folders too, and those of our libraries that do not exist.

An `op` is one of `{"open":{"sid","iid","what":"play"|"load","want"}}`, `{"more":{"sid","want"}}`, `{"close":{"sid"}}`, `{"art":{"iids":[..],"want"}}`. `want` and `body` are JSON text inside a string.

### Scries

| Path | Result |
|---|---|
| `/state` | `{"ship":"~fed","version":6,"rev":12}` |
| `/catalog` | `{"rev":12,"libs":{"movies":library},"items":[item...],"edits":{"iid":edit}}`, items with edits applied |
| `/shelves` | `{"~fed":{"state":"live","libs":{..},"items":[..],"downloads":false,"height":null,"since":0,"rev":3}}`, state `invited`, `live` or `gone`. `rev` counts the facts the shelf has taken |
| `/profiles` | `{"owner":profile,"kid":profile}` |
| `/shares` | `{"~pel":{"limits":{..},"accepted":true,"comet":false,"since":0,"cut":0}}`. `cut` is how many items that ship may see and its shelf cannot hold (more than 50,000). It is 0 for a shelf that fits |
| `/streams` | `[{"ship":"~pel","sid":"..","iid":"..","what":"play","since":0,"last":0}]` |
| `/visible/<pid>` | `{"rev":12,"refs":["~fed:.."..]}`, every item, ours and shared, that the profile may see |
| `/may/<pid>/<ship>/<iid>/<what>` | `{"ok":true,"height":null}` or `{"ok":false,"reason":"rating"}`, `what` is `play` or `load` |
| `/visible-to/<ship>` | the same as visible, for a friend's share, so the owner can preview it |
| `/watch/<pid>` | `[{"ref":"..","pos":0,"duration":0,"done":true,"plays":1,"at":0}]` |
| `/lists/<pid>` | `{"later":["ref"..],"playlists":{"p1":playlist}}` |
| `/access` | `{"folders":{fid:folder},"groups":{gid:group},"profiles":{pid:limits},"ships":{"~pel":limits}}`. The last two are the limits that really apply, with `folders` empty because their titles are in `items` |
| `/folders-for/<pid>` | `[{"fid","name","parent","refs":["ref"..]}]`, what this profile may know of the folders. A profile that is not an owner gets a granted folder when it, or a folder inside it, holds a title that the profile may see. A parent that it may not see is null. `refs` are only titles that it may see, and not those of the folders inside. An owner gets every folder |
| `/would/<hex>` | Who would see more after a list of actions, for the folders, groups, profiles and shares as well as `edit` and `tag`. The path holds a JSON array of actions, written as the hex digits of its bytes in reverse order (the first character last), because a knot cannot hold `{` or a quote. The agent runs the real pokes one after the other on one copy of its state and compares once what each profile that is not an owner, and each friend with a share, may see, over our own titles. So changes that open a title only together are seen as that. When every action is an `edit` or a `tag` only the changed titles and those below them are judged, and for any other action every title. The answer is `{"profiles":{pid:{"gain":{"count","refs":[ref..20]},"lose":{..}}},"ships":{..}}` with only those that change, or `{"error":"refused"}` when one poke would crash. Nothing is stored and no card is sent. Eyre limits the length of a path. A path that does not decode is a 404 |
| `/item/<iid>` | `{"scanned":item,"edit":edit}`, the item without the edit. For an item of ours only |
| `/rooms/<pid>` | the rooms of ours and the invitations that the profile may see, see [TOGETHER.md](TOGETHER.md) |

### Facts on `/gateway`, mark `kinora-update`

One key each: `{"catalog":{"rev","libs","set","del"}}` (libs is the whole map), `{"shelf":{"ship","shelf":shelf|null}}` (the whole shelf), `{"shelf-part":{"ship","rev","libs","set","del"}}` (what one `part` changed: libs is the whole map of the shelf), `{"profiles":{"rev"}}`, `{"access":{"rev"}}` (folders or groups changed, so read them again. A `profiles` always comes with it), `{"shares":null}`, `{"watch":{"pid","ref","watch":{..}|null}}`, `{"lists":{"pid"}}`, `{"serve":{"id","ship","op","limits"}}` (the limits have an empty `items`, because the ship has judged already and a folder can hold thousands), `{"answer":{"id","result"}}`, `{"revoke":{"ship","mine"}}` (mine: our share to that ship is over, else theirs to us), `{"stop":{"ship","sid","why"}}`, `{"room":{..}}`, `{"room-over":{"host","id"}}` (the last two are in TOGETHER.md).

The gateway keeps a mirror of the catalog and shelves. A fact of more than 16 MB is acked and skipped, and the mirror reads everything again. It reads everything once after it subscribes, then follows facts. A new subscription means a full new read. A `shelf-part` applies only when its `rev` is the shelf's rev plus one. An older one is already in the read and is ignored, and a gap means a fact was lost, so the mirror reads everything again.

**Who decides.** The gateway filters browsing, search and artwork by `/visible/<pid>`, which it caches until a `catalog`, `shelf`, `profiles` or `access` fact arrives, or for 60 seconds. Folders come from `/folders-for/<pid>` and are cached the same way. The gateway never works out a grant or a group itself. It asks `/may` when playback starts and every 30 seconds while it runs. If the agent cannot be reached or the subscription is down, the cache is void and the gateway answers 503. It never decides alone.

## 3. Agent to agent

Mark `kinora-peer` for pokes and `kinora-shelf` for facts, both nouns with a version number at the head. The rules:

1. `share` stores the share and pokes `invite`. If the friend already accepted, their shelf is sent again in full.
2. `invite` makes a shelf in state `invited`. Nothing else happens until the owner accepts. An invite costs the receiver almost nothing. At most 200 pending ones are kept from planets and up, 20 from comets and 5 from the moons of one planet, so strangers cannot crowd out a friend. Over the limit the invite is nacked.
3. `accept` pokes the host and subscribes to `/shelf/~pel`. The host checks that `src.bowl` is the ship in the path and has a share, then sends `full`.
4. A catalog, edit or limits change sends `part` with only what changed for that ship, or `full` when that is simpler. A friend who may see more than 50,000 items gets `full` for every change, because the shelf is cut and a `part` could orphan or bring back a cut item. A `part` is `{libs, set, del}`: `libs` are the libraries of the items in `set`, and the items below a changed item are judged again and sent or deleted with it. An item that stops being visible is a `del`. The host cuts a shelf of more than 50,000 items so that films, shows, artists come first, then seasons and albums, then episodes, then tracks. A kept item always has the parent that the whole shelf had. A viewer keeps at most 50,000 items and about 32 MB (jammed) of a shelf, and skips what does not fit. It also skips an item with a duration, height, year or index of 2^64 or more, and takes from `del` only ids that it has.
5. `unshare`, or a passed `until`, sends `revoke`, kicks the subscription, forgets the ship's streams and tells our gateway `revoke`. The friend marks a live shelf `gone` and empties it. A shelf that was only invited is deleted. A share with `until` has a timer. Every check also compares the time itself.
6. A viewer that is kicked without a revoke subscribes again. A refused watch means `gone`.
7. `ask` runs the viewer's own profile limits first, then travels. The host judges it with the share's limits, records or refreshes the stream, and passes it to the gateway as `serve`. When the gateway answers, the host judges again before it pokes `answer`. With no gateway subscribed, the answer is `offline` at once.
8. A stream slot is freed by `close`, `stop`, or two minutes without an ask. `more` needs an open stream of that ship and that sid.
9. A body over 256 KB, an unknown version, more than 100 iids in an `art` ask, or an ask from a ship with no share is refused.
10. An answer is only accepted from the ship that we asked, once.
11. The messages `room`, `room-over`, `beat` and `place` are for watching together and are described in TOGETHER.md. A ship that does not know them nacks them, which does no harm.
12. Folders and groups never cross. A friend gets the titles of a granted folder on the shelf like any other title, and never the name of a folder or a group. A folder that holds another friend's title does not pass it on. Tags cross, because they are labels. A change to folders or groups sends something only to the ships whose limits it changed: a `part` with what appeared, changed or went, or `full` when a whole library went, because a `part` cannot take back the name of a library.

## 4. Gateway to gateway

These are the `want` and `body` texts. The host treats `want` as hostile input. Bodies carry no file paths and no reasons beyond section 1. Folder and group names are never in one.

A **lot** is one blob to pull: `{"root":"<64 hex>","len":123,"grant":"<32 hex>","ticket":"..","ttl":120}`. The grant is locked to the asking ship, or is an open ticket when that ship is a comet.

| Op | want | body |
|---|---|---|
| `open`, play | `{"caps":caps,"height":720\|null,"audio":0,"sub":null,"version":null,"at":61000}` | `{"play":play,"init":lot,"segs":[[n,lot]...]}` |
| `open`, load | the same as play. A download is the same stream opened with `load`, and the viewer writes init and then every segment in order as one fragmented mp4 | the same as play. The host checks `load` in the agent, and answers `downloads` when it is not allowed |
| `more` | `{"segs":[n...]}` up to 12, or `{"sub":2}`, or `{"thumb":n}`, or `{"keep":true}`, or `{"open":{..}}` to switch quality, audio or version | `{"segs":[[n,lot]..]}`, or `{"sub":lot}`, or `{"thumb":lot}` (a jpeg of at most 1 MiB), or `{}`, or as for open |
| `close` | | `{}` |
| `art` | `{"kind":"poster","w":300}` | `{"pack":lot,"index":[["iid",offset,length]..]}` |

`{"keep":true}` only counts as a sign of life. A viewer sends it about every 30 seconds for a download, so that the idle limits do not end a slow one. `{"thumb":n}` is checked like any other `more`, so a thumbnail needs a stream that is still allowed. Its lot has no stream id, so closing the stream does not take it back. It lives for its ttl and only the asking ship can pull it.

`play` is the common description of a playback:

```json
{"mode":"remux","duration":90000,
 "segs":[6000,6000,4200],
 "video":{"codec":"avc1.640028","width":1920,"height":1080},
 "audio":[{"n":0,"lang":"eng","title":"Stereo","codec":"aac","channels":2}],
 "subs":[{"n":2,"lang":"eng","title":"","forced":false,"kind":"text"}],
 "versions":[{"n":0,"height":1080,"codec":"h264","size":1}],
 "chapters":[{"at":0,"title":"Intro"}],
 "heights":[1080,720,480]}
```

`chapters` are the ones of the file. Where a file has no chapter that the player takes for an intro, a title sequence that the gateway found by comparing the sound of the episodes of a season is added: `Intro` at its start and `Episode` at its end (a chapter of the file at its end is kept, and `Cold open` is added at 0 when it starts after 5 s). A file whose own chapters fall inside it gets none. The gateway looks only when nothing plays and no scan runs, and never sends anything out. `segs` are the segment lengths. Segment n covers the source time from the sum of the lengths before it, and its media timestamps are on that same timeline. `kind` is `text` (WebVTT) or `image` (burned in, so choosing it needs a transcode). A track that was fetched from the internet (see `/api/subs`) also has `file`, its file number, so a page can find it again when the numbers move. These tracks come last, oldest first.

`caps` is what the browser can play: `{"h264":5.1,"hevc":false,"av1":true,"vp9":true,"aac":true,"opus":true,"flac":true,"ac3":false,"maxHeight":2160}`. `flac` is for music, and `mp3` and wav are always taken as playable. `maxHeight` is the height of the screen. It sets the size of a picture that is converted anyway. It never makes the gateway convert a film that it could copy.

## 5. Client to gateway

A route or a field marked "Not built yet" is agreed, but no code of the gateway serves it. The lane in the mark adds it and takes the mark away. The lanes are in section 12 of `docs/FEATURES.md`.

JSON over HTTP on the gateway's own port. The session is an `HttpOnly; SameSite=Strict` cookie named `kinora`. Every request other than GET needs the header `X-Kinora: 1`. Errors are `{"error":"<reason>","message":"<plain words>"}` with 400, 401, 403, 404, 409, 429 or 503. An item that the profile may not see is always 404 `missing`, the same as one that does not exist.

### Signing in

| Request | Result |
|---|---|
| `GET /api/me` | `{"ship","state":"ok"\|"login"\|"ship-down"\|"no-blob"\|"no-agent","owner":bool,"device":{"id","name"}\|null,"profile":pid\|null,"profiles":[{"id","name","color","pin":bool,"owner":bool}]}`. Without a cookie, only `ship` and `state`. |
| `POST /api/login` `{"code","name"}` | signs this device in as the owner's. Checked against the ship. Attempts are limited. |
| `POST /api/logout` | |
| `POST /api/pair` `{"name"}` | `{"code":"K7Q2MX","poll":"<secret>"}`, good for 10 minutes |
| `GET /api/pair/<secret>` | `{"state":"waiting"\|"ok"\|"gone"}`, and sets the cookie on `ok`. A repeat poll in the next minute gives `ok` and the same cookie |
| `POST /api/profile` `{"id","pin"?}` | switch. A managed device can only use the profiles that it was given, and never an owner profile. |

Owner powers need both an owner's device and an owner profile. A managed profile on the owner's own device therefore cannot administer, and a PIN on the owner profile keeps a child from switching back.

### Browsing

`Card` is an item with `ref`, `ship` and `from` (null for local, else the ship), plus `watch: {pos,duration,done}|null`, `later`, and `unwatched` (episodes left) for shows and seasons. An episode also has `show` (the show's title) and `season` (its number, 0 for specials), both null when the profile may not see the show. Specials come after the numbered seasons. An art value is a complete URL.

| Request | Result |
|---|---|
| `GET /api/home` | `{"rows":[{"id","title","kind":"continue"\|"next"\|"played"\|"recent"\|"friend"\|"later","items":[Card]}]}`. `played`, "Recently played", has films and shows newest first, without those in the two rows above it. Each library of this ship has its own row `recent-<lid>`, "Recently added in <name>". The page of a ship with no gateway (`%kinora-web`) has neither: it has one row `recent`. The row `recent-music`, "Recently added music", has albums, and a friend's albums go into that friend's row |
| `GET /api/libraries` | `[{"ref":"~fed:movies","name","kind","from","count"}]`. `count` of a music library counts its artists |
| `GET /api/items?lib=&kind=&genre=&label=&collection=&year=&unwatched=1&sort=title\|added\|year\|rating\|duration&dir=&offset=&limit=` | `{"total","items":[Card],"genres":[..],"years":[..],"collections":[..],"labels":[..]}`. `sort=random` gives a new order on each call and only the first `limit` titles (`offset` is ignored), which is how Surprise me draws. `maxDuration=<minutes>` keeps titles that run at most so long and have a known length. Both use the same visibility as every other list. Without `lib` or `kind` it lists films and shows only. With a music `lib` it lists artists. `kind` is one of `movie`, `show`, `artist`, `album` or `track`. Albums sort by year and then title by default. `folder=<fid>` lists every title of a folder that may be filed (films, shows, artists and albums) and those of the folders inside, so that `total` is the `count` of `/api/folders`. `deep=0` leaves the folders inside out. `sort=year` orders by release day and then by year. `label` can be given several times and all must match. `labels` in the answer has only labels of visible titles. Films of this ship with the same TMDB film in the same library are one card, here and in every other list. The card is of the copy watched last, else of the best one, and `copies` has the refs of the others. Each copy stays a title of its own, with its own rating, labels and watch state |
| `GET /api/items/<ref>` | Card, plus `parents` (the show or artist first), `children` (an album's tracks in order), `next` (for an episode the one after it, for a show or a season the one to play, which is the first when all are watched), `related`, and for a movie, episode or track `download`, true when the agent allows a load. When the viewer may see two or more copies of a film, `versions` is `[{"ref","height","duration","size","edition"}]`, best first, with this one among them. A film may also have `series`, `{"name","items":[Card]}`, the other films of its first collection that this profile may see in release order (at most 60, left out when there are none), and those are not in `related`. A film or show may have `trailer`, a YouTube key of 11 characters, only for a profile that has no age limit, its own or a group's, and only while TMDB is on |
| `GET /api/search?q=` | `{"items":[Card],"people":[{"name","items":[Card]}]}`. Of equal hits artists come first, then albums, then tracks. The people of tracks are not in `people` |
| `GET /api/person?name=` | `{"name","items":[Card],"bio","born","died","place","photo"}`. The last five are null when unknown |
| `GET /api/person/photo/<tag>?w=` | A photo, only of a person in a title that the profile may see |
| `GET /api/folders?ref=` | `[{"fid","name","parent","count","art":[..]}]`, the folders that the profile may see, in name order, with up to four posters. `count` has only visible titles, also those of the folders inside. With `ref`, each row has `has`, true when that title is in the folder and the profile may see the title |
| `POST /api/folders` `{"name","parent"}`, `PUT\|DELETE /api/folders/<fid>` | Owner only. `POST` answers `{"fid","name","parent"}`. `PUT` keeps what it is not sent. A folder cannot go inside itself, and the tree has at most 8 levels and 1,000 folders. An unknown folder is 404 `missing` |
| `POST /api/folders/<fid>/items` `{"add","del"}` | Owner only. Cut into pokes of 200. Titles to add must be films, shows, artists or albums that the owner may see, or the whole request is refused with 404 `missing` and nothing is sent. The answer lists them in `refs`, so the rest can be sent again. Any title may be taken out. If a later poke fails the answer is 409 `partial` and says how many went in, which titles are done and which are not, and sending the same request again is safe. A poke that may have gone in without an answer is 409 `unknown`, in a partial answer as "not known" |
| `GET /api/subs/<ref>?lang=en&version=0` | Owner only, for a movie or episode of our own ship that the profile can see. Others get 403 `forbidden` before anything is looked at. `{"on","key","lang","have":[{"lang","file"}],"results":[{"file","lang","release","hi","downloads","have"}],"left","daily","problem"?}`. `key` is whether the config has a key, `daily` is `{"until"}` or null. A provider problem is in `problem` and not an error status. With no key or the switch off, `results` is empty |
| `POST /api/subs/<ref>` `{"lang","file","version"?}` | Downloads one, and answers `{"ok":true,"have":[..],"left"}`. Errors: `no-key`, `subs-off`, `refused`, `busy`, `daily`, `bad-file`, `too-big`, `provider`, `changed` (the file is not the one that was scanned), `missing` |
| `DELETE /api/subs/<ref>?lang=&file=&version=` | Removes one kept track. `{"ok":true,"have":[..]}` |
| `GET /api/art/<ref>/<kind>/<tag>?w=` | the image |
| `POST /api/watched` `{"refs","done"}`, `POST /api/later` `{"ref","on"}` | |
| `POST /api/report` `{"ref"}` | Tells the owner that the match of a film or show looks wrong. The title must be of this ship and visible to the profile, otherwise 404 `missing` (the same answer for a hidden title and a missing one). One open report per title (a second one answers `{"ok":true}` and changes nothing), at most 200 are kept (409 `full`), and a device may send 6 a minute (429 `slow`). The report keeps the profile name and the time, in the `reports` table (`iid`, `who`, `at`). It changes nothing about the title |
| `GET /api/lists`, `PUT /api/lists/<id>`, `DELETE /api/lists/<id>` | playlists with Cards. Items that the profile may not see are left out. |
| `GET /api/history` | `[{"at","done","item":Card}]` |
| `GET /api/events` | server-sent events: `library`, `lists`, `watch`, `profiles`, `shares`, `scan`, `photos`, `stop`. `library` also comes, with `{"lib"}`, when a photo library that the profile may see changes. For a profile that sees only the good photos of it, only when the good ones change. It comes at most once in 5 seconds for a library, and once in 30 while a scan only adds. `photos` is the photo scan and goes to owners only. A device keeps at most 6 streams, and opening another closes its oldest |

### Playing

| Request | Result |
|---|---|
| `POST /api/play` `{"ref","caps","height":null,"audio":null,"sub":null,"version":null,"at":null}` | `{"id","mode":"direct"\|"remux"\|"transcode","url","play":play,"at":61000,"audio":0,"sub":null,"next":Card\|null,"prev":Card\|null}` |
| `GET /api/play/<id>/file` | direct play, with ranges |
| `GET /api/play/<id>/index.m3u8`, `/init.mp4`, `/<n>.m4s` | HLS |
| `GET /api/play/<id>/sub/<n>.vtt` | |
| `GET /api/play/<id>/thumbs.json` | `{"interval":10000}`, the milliseconds between pictures. It is longer for a long film, so there are at most 400 |
| `GET /api/play/<id>/thumbs/<n>.jpg` | picture n, about 240 px wide, made when it is first asked for and kept. One at a time, so they never slow the playback. They need the stream and are refused as the stream is |
| `POST /api/play/<id>/progress` `{"pos","state":"playing"\|"paused"\|"ended"}` | `{"ok":true}`, or 403 with the reason when playback must stop |
| `GET /api/download/<ref>?height=&audio=&version=` | the film as one attachment, with a file name made from the title and year. A local mp4 or m4v that needs no change is sent as it is, with ranges. Anything else is one fragmented mp4 with no length, and video and audio are copied when a normal player can use them. Only `height` or the share's height limit makes it transcode. It has a slot of its own, 2 per device apart from the 3 plays, and a third gets 429 `streams`. The refusals are those of a play. If it fails after it has begun, the connection is cut, so the file is never one that looks whole. `HEAD` checks without taking a slot |
| `GET /api/admin/saves` | Owner only, as the next three. `{"folder","saves":[{"id","ref","title","lid","state","why"?,"part","bytes"}]}`, the titles of friends that are being saved into our own libraries. `state` is `queued`, `active`, `waiting` (it goes on by itself, `why` says what it waits for), `failed` or `done`, and `part` goes from 0 to 1 |
| `POST /api/admin/saves` `{"ref","lid"?}` | puts a friend's film or episode in the list, or every episode of a show or season that the profile may see and that is not in the library yet. `{"queued","had","library"}`. Without `lid` the only library of that kind is taken. 403 `downloads` when the share does not allow it, 409 `no-library`, 409 `which` with more than one library |
| `POST /api/admin/saves/<id>/again` | a failed or waiting one is tried at once |
| `DELETE /api/admin/saves/<id>`, `DELETE /api/admin/saves` | stops one or all, and takes them off the list. A file that was saved stays |
| `DELETE /api/play/<id>` | also accepts `POST /api/play/<id>/stop`, for `sendBeacon` |

A track is played with the same calls. `play.video` is `null`, `play.heights` and `play.subs` are empty, and `height` has no meaning. The mode is `direct` when the browser plays the file as it is (the type is sent from what the probe found, never from the name), `remux` when the sound is copied (AAC, Opus) and `transcode` when it is encoded to AAC. A track on another ship is never `direct`. Sound is always one ffmpeg run from the start of the track, because two AAC runs do not join cleanly, so a seek past what is made waits for that run. The segments are a 6 second grid. `next` and `prev` are the tracks of the same album by their sort field. `thumbs.json` is `{"interval":0}`, there are no pictures, and `thumbs/<n>.jpg` is 404. Progress of a track is not a watch, so only `ended` is poked. A run of sound takes a copy slot, never a transcode slot, and a download at home is the file as it is, with its own type and extension. From a friend it is one fragmented `.m4a` (`audio/mp4`).

Changing quality, audio, version or a burned-in subtitle is a new `POST /api/play` with `at`. Text subtitles are switched in the player. A device has at most 3 plays, and one more ends its oldest. When a friend's stream limit is reached, the new play takes over a slot that this device already holds there. The play that lost its place answers 403 `streams`.

### Photos

Photo libraries are kept by the gateway alone (`docs/PHOTOS.md` has the design). Every route asks what the profile may see in the query itself, so a library, a picture or a count that is hidden is as good as missing.

| Request | Result |
|---|---|
| `GET /api/photos/libraries` | `[{"id","name","count","cover"}]`. An owner also gets empty libraries |
| `GET /api/photos?lib=&album=&year=&q=&sort=taken\|random&dir=desc\|asc&saver=1&best=1\|0&at=&offset=&limit=` | `{"total","items":[Photo],"years","months":[["2024-05",312]],"at","ai"}`. `best=0` is for an owner only, and is 403 `forbidden` for anybody else. The order is `taken`, then `id`. `months` is there only with `sort=taken`, `offset=0` and no `q`. `at` is the place of the photo `at` in the whole list, or null when it is not there or not for this profile. With `q` there are at most 200 results |
| `GET /api/photos/albums?lib=` | `[{"album","name","count","cover","from","to"}]`. 400 without `lib` |
| `GET /api/photos/<id>/<tag>/<thumb\|view>` | the JPEG, made on the first ask, with a year of caching for a tag |

A `Photo` is `{"id","lib","album","name","taken","w","h","thumb","view"}`, and for an owner also `best` and `pick`. A profile is let into a library for `all` or for the `best` pictures only, and with `best` every list, count, cover, year, search and file is of the good ones alone. The owner's routes are in the next section.

### Owner only, under `/api/admin`

| Request | |
|---|---|
| `GET /libraries`, `POST /libraries` `{"name","kind","paths"}`, `PUT\|DELETE /libraries/<lid>` | |
| `GET /folders?path=` | picker for folders on disk, directories only. The folders of section 1 are at `/api/folders`. `"more"` is true when the folder has more entries than were read |
| `POST /scan` `{"lid"?}`, `GET /scan` | `{"running","lid","seen","total","errors":[..],"phase"?}`. `phase` is `"tmdb"` while titles are looked up, and `seen` and `total` then count titles |
| `GET /items/<iid>`, `PUT /items/<iid>` | `GET` gives `{"scanned":item,"edit":edit,"held":[..]}` for an item of ours, and 404 for any other. `PUT` takes an edit by the rule of section 2: `title`, `sort`, `year`, `rating`, `labels`, `summary`, `genres`, `collections`, `people`, `studio`, `tagline`, `aired` and `clear`. It sends only the keys that it has, null undoes one field, and `tags` and `art` are ignored. A new title moves the item's `sort` with it, unless the place was chosen by hand. A year or rating that is both set and cleared is 400. `clear` is an object such as `{"year":true}` that names only the fields to change, and the gateway turns the older list into both fields. A text with a NUL or a lone surrogate, a label that is only blanks, and an `aired` that is not a string are 400 `held` is for the owner alone and no other route says it. It lists each source of the limits that the title holds from other copies or titles once, as `[{"kind":"copy"\|"title","rating":string\|null,"labels":[..],"gone":bool,"ref":ref\|null,"title":string\|null}]`. A copy that is gone has `gone` true and no ref. Of a copy that is there only the labels that the title has since then are told. |
| `POST /items/<iid>/release` `{"rating"?, "labels"?}` | Lets go for good of a limit that the title holds from a copy that is gone, so a scan does not bring it back, and starts a scan so that the item is sent anew. The body names the limit as a line of `held` shows it. 404 when the title holds no such limit and 409 `still-there` when the limit follows a title that is still there. That title is the one to edit. Only the limit that was named goes, and nothing else is opened. A page asks `POST /would` with `{release:{iid,rating,labels}}` first and confirms the same way as for every change that lets people see more. The answer is for the item as it is without that limit, and `{"profiles":{},"ships":{}}` when the owner's own edit decides its labels and rating anyway |
| `GET /items/<iid>/art` | `{"poster":{"found":tag\|null,"yours":tag\|null},"backdrop":{..},"thumb":{..}}`. What the scan found and what the owner chose |
| `PUT /items/<iid>/art/<kind>` | `kind` is `poster`, `backdrop` or `thumb`. The owner's picture. The body is the raw picture and not JSON, JPEG, PNG or WebP of at most 20 MB (413 `too-big`). The type is decided by the bytes, never by the name or the `Content-Type`. A side over 12000 pixels or more than 50 million in all, a picture that cannot be read, or anything else (SVG, HTML) is 400 `bad-picture`. It is always made into a new JPEG without metadata, at most 2000 x 3000 (3840 x 2160 for a backdrop or thumb). The size in the header is checked, and the decoder is held to the same limit, because a header can lie. Up to four bodies can arrive at once (a fifth is 429 `busy`), and the pictures are made one at a time. `{"tag"}`. A failed upload leaves the old picture. When the ship's answer to the change is lost, the route looks at what the ship has: if it has the picture the answer is 200, and if not it is 409 `unclear` (the picture file is kept in both cases). A picture that no edit names any more goes to `custom/trash` and is deleted after 30 days there, and comes back when an edit names it again. Nothing is moved when the agent has no items at all. An upload may take up to 10 minutes, and ends when nothing arrives for 30 seconds. Every other body must arrive within 30 seconds |
| `DELETE /items/<iid>/art/<kind>` | back to the found picture |
| `GET /items/<iid>/art/<kind>/choices` | `{"on":bool,"choices":[{"path","w","h","lang"}]}`. TMDB's pictures for a movie or show. `on` is false and `choices` empty without a TMDB key or when the lookup is off, and the picker then offers only the upload. A thumb has none. 502 `tmdb` when TMDB cannot be asked |
| `GET /items/<iid>/art/<kind>/choices/preview?path=` | the small picture, through the gateway, for the picker. `path` must be one of `choices`, or 400 |
| `POST /items/<iid>/art/<kind>/pick` `{"path"}` | choose one of `choices`. It is kept as a path, with the TMDB title it came from, and fetched through the refreshed TMDB copy. It is asked for again every three months. The choice is never dropped for lack of an answer: when TMDB does not answer or the lookup is off, only the bytes go (after 150 days), the found picture shows meanwhile, and the chosen one comes back when TMDB answers. A choice ends only when TMDB answers and says the picture is gone. It is then listed in `art/problems` until the owner chooses another. `{"tag"}` |
| `GET /art/problems` | `{"missing":[{iid,kind,tag,title}],"ended":[{iid,kind,title,at}]}`. Chosen pictures whose files are gone, and TMDB choices that TMDB ended. The Libraries page lists them |
| `GET\|PUT /items/<iid>/match` | `GET ?query=` gives `{"on","current":{"id","picked"}\|null,"results":[{"id","title","year","summary","poster"}]}`, at most 10 results, searched by the title and year of the item when no query is given. `PUT {"id":<TMDB id>}` is accepted only for an id that TMDB confirms for the kind of the item (404 `no-match` otherwise, 409 `tmdb-off` when the lookup is off), and it is fetched and kept at once. `{"id":null}` says none of these. `{"auto":true}` gives the choice back to the scan. A choice is kept, goes with a moved film, and the scan does not look the title up again. A scan always starts after the change, also while one runs, and it ends a running lookup so new files do not wait. Any choice closes an open report of the title |
| `GET /items/<iid>/match/poster?path=` | The small poster of a result, as a JPEG through the gateway and never straight from TMDB. `path` must be a `poster` of the last results that this gateway gave for the item (400 `bad-request` otherwise, 502 when TMDB does not answer). The gateway keeps the paths of its last 20 searches |
| `GET /reports` | `{"count"}` of open reports. It is cheap, and the header reads it for the number by Owner area |
| `DELETE /reports/<iid>` | Closes a report ("It is right"). Always `{"ok":true}` |
| `GET /health` | What needs a look, every list cut to the first 100 with its `count`: `{"tmdb","reported":{count,items:[Item+who,at]},"nomatch","copies":{items:[Item+files:[{path,size,ms,height,width}],differ]},"damaged":{"files":{items:[{path,error,size,library}]},"short":{items:[Item+path,ms,runtime]}},"missing":{items:[Item+total,lines],"misfit":{items}}}`. An Item is `{ref,id,kind,title,year,lib,library}`. `nomatch` lists films and shows with no TMDB entry, and stays empty when the lookup is off or a choice was "none of these". `copies` are films of one library with one TMDB id, and `differ` is set when their running times are more than 3 minutes apart. `short` is a film whose longest file is under 60% of TMDB's running time. `missing` is computed only from the kept TMDB seasons, with no new requests, and leaves out specials and episodes not aired yet. A show whose numbering does not fit TMDB goes to `misfit` in one entry. Paths are given here only, and nothing is ever deleted or renamed |
| `POST /tags` `{"refs","add","del"}` | Tag several titles of ours, at most 5000, in pokes of 200. `add` and `del` hold at most 50 tags of 1 to 100 characters each, and `add` never replaces the tags that a title has. Bad input, or a title that is missing or not ours, is 400 or 404 and changes nothing. A title of ours that is no longer in the catalog is not an error and is listed in `missing`. Otherwise the answer is 200 `{"changed":[ref..],"unchanged":[ref..],"unknown":[ref..],"missing":[ref..],"error":null}`. A poke that the agent refuses is halved until the title that it refuses is alone, so that one title does not block the others, and it goes to `unchanged`. A poke whose outcome is not known (the ship died or the channel broke before the answer) goes to `unknown`, the later ones are not tried and their titles are in `unchanged`. `error` says why. A ship that is away answers 503 for the whole request |
| `POST /would` with `{iid?, edit?, tags?}` | Who would see more or fewer of our titles after this save, as the agent says. `edit` is the body of `PUT /items/<iid>` for `iid`, and `tags` is the body of `POST /tags`. The two parts go to the agent as one question, in the order of the save, because together they can open a title that neither opens alone. Both are checked by the same parsers as the writes. Tags only: the titles are asked in parts that never split a title from the selected titles above or below it, so no answers are added up that depend on each other. A family that does not fit in a path, or more than 400 titles, is 400 `too-big`. With `{release}` alone it asks about letting go of a held limit, see `POST /items/<iid>/release`. With `{actions}` alone it asks about folders, groups, profiles and shares. `actions` is a list of at most 20 changes in the order they would be made, each one of `{folder:{fid,name?,parent?}}`, `{drop-folder:{fid}}`, `{folder-items:{fid,add?,del?}}`, `{group:{gid,group}}`, `{drop-group:{gid}}`, `{profile:{pid,profile:{limits}}}` (a profile that exists, with the limits that change), `{share:{ship,limits,comet?}}` and `{unshare:{ship}}`. Each is checked by the code of the route that really does it, against the state the ones before it leave. So a folder that is made in the list can be filed into and given by a group later in the same list, and a grant that comes before the folder is 400. The caller chooses the id of a new folder or group (12 characters of `a-z0-9`), and the real route makes its own. A single `folder-items` change that only adds titles, and does not fit in a path, is asked in parts that never split a show from its seasons and episodes, because then what one title gains does not depend on the others and the counts add up. A friend's titles are asked in the parts too, since a profile can gain one. There are at most 80 parts, three are asked at a time, and a part that fails fails the whole answer. Any other list that does not fit in a path is 400 `too-big`. The answer is the same shape `{"profiles":{pid:{"gain":side,"lose":side}},"ships":{"~pel":..},"order"?:[..]}` with `side` as `{"count":3,"titles":[{"ref","title"}..]}` of at most 20 titles, and only for those that change. For a profile the agent also judges the titles of friends, with the same judge as the view of that profile, and names such a title with the friend as `Title (from ~pel)`. A friend (a share) is judged on our titles only, so a friend never gains a title of another friend. An edit or a tag cannot change a friend's title, so those questions leave the shelves of friends out. With both parts `order` is `["edit","tags"]` or `["tags","edit"]`, the part that opens fewer titles on its own first, and a page saves in that order so that a title is not open between two pokes, nor left open when the second is refused. 502 `cannot-tell` when the agent has no answer, 409 `refused` when it would refuse the change, 503 when the ship is away. A page must read each of these as "cannot tell who this changes" and never as "nothing changes", and ask before it saves |
| `GET\|POST /groups`, `PUT\|DELETE /groups/<gid>` | `GET` is `[{"gid", ..group}]`. `POST` and `PUT` take the fields of a group, and `PUT` keeps what it is not sent. A profile must exist and not be an owner, a ship must have a share, and folders and our libraries must exist, or the answer is 400 |
| `GET /access` | Owner only. The folders and groups as the ship keeps them, `{"folders":{fid:{name,parent,items}},"groups":{gid:group}}`. A page that must read the whole state of both in one request uses it. The question of who gains is `POST /would`, and no page works that out itself |
| `GET\|POST /profiles`, `PUT\|DELETE /profiles/<pid>` | body has `pin`: a string sets it, null clears it, absent leaves it |
| `GET /shares`, `PUT\|DELETE /shares/<ship>`, `GET /shares/<ship>/preview` | shares that we give. `PUT` with `create: true` is a new share, and it is 409 `exists` when a share with that ship is there already, so a form made from an old list cannot replace the limits of a share made since. Profiles, groups and folders get their ids from the route, so a create cannot replace one. Without the gateway the page reads the list again just before and a small gap stays. The preview lists a season or an episode only when its show is not visible |
| `GET /friends`, `POST /friends/<ship>` `{"accept":bool}` | shares that we get |
| `GET /devices`, `POST /pair` `{"code","name","profiles":[pid]}`, `DELETE /devices/<id>` | |
| `GET /streams`, `DELETE /streams/<id>` | local and friends' streams |
| `GET\|PUT /settings` | cache size, encoder, TMDB on or off, and `subs` for subtitles from the internet (never the keys, only `subsKey`, whether one is set). Changing that starts a scan. `intros` (default true) switches the background look for title sequences, see `chapters` of a play. `introProgress` is `{looked, total}`, the episodes that were looked at and all that can be, or null without a gateway. Switching `intros` off keeps what was found and still serves it |
| `GET\|POST /photos`, `PUT\|DELETE /photos/<id>`, `PUT /photos/<id>/<photo>` `{"pick"}`, `POST /photos/scan` `{"id"?}` | Photo libraries. `GET` is `{"vips","ai","libs":[{"id","name","paths","profiles":{pid:"all"\|"best"},"saver":"best"\|"all"\|"off","count","best","failed"}],"scan":{..}}`. `failed` is the number of pictures that could not be made, and folders that could not be read are named in `scan.errors`. `pick` is true, false or null (back to the guess) |
| `GET /status` | ship, agent, `wire` (`ok`, `no-wire`, `no-blob` or null), ffmpeg, encoder, disk and cache use, and `art`, with `missing` and `ended` as in `GET /art/problems` |

## 6. The gateway's files

`gateway/` runs as `node gateway/main.js <config.json>`. The config has `{"ship":"http://127.0.0.1:8080","port":8480,"host":"0.0.0.0","data":"~/.local/share/kinora","tmdbKey":""}`. Optional: `"openSubtitlesKey"`, `"openSubtitlesUser"` and `"openSubtitlesPassword"`, empty by default, are for subtitles from the internet, `"hosts":["films.example.com"]` lists the public names that Kinora answers to, `"trustProxy":true` (default false) takes the client address for the login and pairing limits from the right-most `X-Forwarded-For` entry, so set it only behind a proxy that adds that header, `"scanMinutes":15` is the time between automatic scans, 0 turns them off, and `"saveDir"` is where titles of friends are saved, `saved` inside `data` when it is empty. Everything else is set in the client. `data` is mode 700 and holds `kinora.db` (libraries and paths, files and their probes, devices, PIN hashes, settings, the ship's session cookie), `cache/` (segments and scaled images, limited in size), `art/` and `custom/`. `custom/art` has the pictures that the owner uploaded or chose, and `custom/subs` the downloaded subtitles. A picture there is removed only when no edit names it any more, because its item went or its choice was undone, and never when the ship cannot be asked. A new database finds everything in it again, and it is the folder to back up.

Any request that reaches a file goes from an id to a path through the database. No path ever comes from a request, except in the owner's folder picker.

## 7. Without the gateway

`%kinora-web` answers the client at `/apps/kinora/api`, with the shapes of section 5. A route that is not in this list gives 501 with the error `gateway`.

`GET /me /home /libraries /items /items/<ref> /search /lists /history /rooms` (`/rooms` is always an empty list), `GET /play/<id>/thumbs` (`{"interval":0}`, there are no pictures), `PUT|DELETE /lists/<id>`, `POST /profile /watched /later`, `POST /play`, `POST /play/<id>/progress`, `POST /play/<id>/stop`, `DELETE /play/<id>`, and under `/admin`: `GET /folders`, `GET|POST /libraries`, `PUT|DELETE /libraries/<lid>`, `GET|POST /scan`, `GET /shares`, `PUT|DELETE /shares/<ship>`, `GET /friends`, `POST /friends/<ship>`.

Everything that lives in the agent can work here too, by the same pokes: folders, folder grants and groups for friends' ships, tags, and editing of text. Those routes are `/folders`, `/items?folder=&deep=&label=`, and under `/admin` `/groups`, `/tags` and `/items/<iid>`. Each gives 501 until `%kinora-web` has it. The routes for artwork, TMDB, subtitles and profiles stay 501.

Only the owner of the ship gets an answer. Others get 401, and 303 to the login page for a page. Every request that changes something needs the header `X-Kinora: 1`, except the stop of one player.

**To the media driver.** `POST http://media.vere.internal/<op>` with a JSON body, over Iris. An error is `{"error"}` with a status. Without `--media-dir` that is 503.

| Op | Body | Answer |
|---|---|---|
| `list` | `{"path"}`, empty for the media folders | `{"path","entries":[{"dir","size","name"}],"more","skipped"?}` |
| `link` | `{"path"}` | `{"root","len"}` |
| `probe` | `{"root"}` | what ffprobe says |
| `open` | `{"root","type","ttl"}` or `{"xfer","type","ttl"}` as it is, `{"root","ms","start","height","audio","ttl"}` converted | `{"token","url","ttl"}` |
| `grant` | `{"root","peer","rift","ttl"}` | `{"grant_id","ticket","root","len","expires_ms"}` |
| `pull` | `{"peer","root","grant_id","ticket","len"}` | `{"id"}` |
| `close`, `drop`, `cancel`, `revoke` | `{"token"}`, `{"root"}`, `{"id"}`, `{"grant_id"}` | `{}` |

Iris drops a second request on a wire that still waits, so each request has a wire of its own. A root is hex text in all of this. Never put one in a `[%blob ...]` cell, because the event log would pin it.

**Between ships.** `want` in `%open` is `{"whole":true}`. The plan in the answer is `{"probe":<what is in the file>,"whole":{"root","len","grant","ticket"}}`, or `{"why":"height"}` when the share limits the picture below the file's own height.
