# Folders, groups, tags, editing, artwork, subtitles and people

This is the design for the next set of features. It fixes the contracts that several lanes share, so that they can be built at the same time. Nothing in it is built yet. `docs/API.md` and `desk/sur/kinora.hoon` stay the source of truth, and the first lane in section 12 moves the contracts from here into them.

## 1. The short version

| Feature | Where the truth lives | New in the agent | New in the gateway | Works without the gateway |
|---|---|---|---|---|
| Folders | agent | `folders` in the state, `folders` in `limits` | routes only | yes |
| Groups | agent | `groups` in the state | routes only | for friends' ships, since that mode serves only the owner |
| Tags | agent, as labels | `tags` in `edit` | a facet and bulk editing | yes |
| Editing | agent | more fields in `edit`, and `clear` | validation, a better form | yes |
| Posters and backdrops | the choice in the agent, the picture in the gateway | `art` in `edit` | `<data>/custom/art` | no |
| Online subtitles | gateway | nothing | `<data>/custom/subs` | no |
| Related titles, actor pages | gateway | nothing | more TMDB data, one table | only what it has today |

Five rules hold for all of it.

1. **No change to what crosses ships.** `item`, `library`, `shelf-fact` and `peer` stay as they are. An old friend sees no difference.
2. **What the owner decided lives in the agent** or in a file that a new database finds again. Losing `kinora.db` loses no owner's work except a corrected TMDB match (section 7).
3. **The agent alone decides who sees what.** The gateway never works out a folder grant or a group by itself.
4. **A grant can only open the library check.** Age, labels, downloads and an end date still apply to everything.
5. **Nothing leaves the machine without a key and a switch**, both set by the owner.

## 2. Can labels or collections be folders?

They were tested first, because reuse would be cheaper. Neither is enough.

| Need | Labels | Collections |
|---|---|---|
| Hold titles of any library | yes | yes |
| Nested | only by a naming trick | only by a naming trick |
| Empty folder, rename in one step | no, each title must be edited | no, each title must be edited |
| Open a title whose library is not granted | no, `allow` only narrows | no, the policy does not read them |
| Safe from what a file says | no, an NFO `<tag>` becomes a label, so a downloaded file could put itself into a granted folder | no, an NFO `<set>` does the same |
| Private | no, labels go to friends on the shelf | no, they go too |
| Cheap | no, each title is an `%edit` of its own, so 500 titles means 500 pokes and 500 facts for each friend | the same |

The fifth row decides it. A grant must hang on something that only the owner can write. So folders are a new map in the agent. Tags do reuse labels (section 5).

## 3. Folders

### Shape

```hoon
+$  fid     @t                                   ::  12 random of a-z0-9, never used again
+$  folder  [name=@t parent=(unit fid) items=(set ref)]
```

- `items` holds a film, show, artist or album. A show brings its seasons and episodes, as in `limits.items` today. A `ref` can also be a friend's title, so the owner can file it for the people at home. It is never passed on to another friend, because a share is only judged against our own items.
- A title may be in any number of folders. Being in one changes nothing about its library.
- Bounds checked by the agent: 1,000 folders, 8 levels, 5,000 titles in one folder, 200 titles in one poke, names of 1 to 100 characters. A parent must exist and must not make a loop.
- A title that vanishes keeps its place, as its edit does, so a disk that comes back finds everything in order. `drop-library` removes the places of the titles it deletes, as it removes their edits.

### Grants

`limits` gets one field, `folders=(set fid)`. It is there for a profile and for a share alike.

Before any rule runs, the agent expands it: every title in a granted folder, and in every folder below it, is added to `limits.items`. The existing `cover` rule then does the rest. `+verdict` itself does not change. A place in the code that forgets to expand shows too little and never too much.

| Question | Answer |
|---|---|
| Does a grant cover the folders inside? | Yes, also those made later. |
| Two folders hold a title and one is granted | It is open. One grant is enough. |
| The grant is taken back, but the title's library is granted | It stays visible. A folder opens, it never hides. |
| How do I give a child only one folder? | Switch all libraries off and grant the folder. |
| The title is above the age limit, or has a blocked label | Hidden. The grant does not help. |
| `allow` is set and the title has none of those labels | Hidden. |
| A folder is moved into a granted one | Everybody with that grant gains its titles. The form must name them before it saves. |
| A title is added to a granted folder | The same, and the same warning. |
| A folder is deleted | Its titles stay in the library. Its subfolders move up to its parent. Its `fid` leaves every profile, share and group. Nobody gains by this. |
| The parent is missing or there is a loop | The walk stops there and grants nothing more. |

### What a viewer may learn

- A profile that is not an owner sees a folder only when it is granted, directly or from above or through a group, **and** it, or a folder inside it, holds at least one title that the profile may see. Counting the folders inside keeps a tree whole when its titles are only in the leaves, and every folder that shows this way is granted too.
- This also holds for a profile with every library. A folder's name can say more than its titles do ("Too scary for Tim"), so the owner grants the folder to show it.
- A granted folder whose parent is not granted appears at the top. The parent is neither named nor hinted at.
- Counts include only visible titles. An unknown `fid` and a hidden one give the same `missing`.
- A title's page lists only the folders that this profile may see.
- An owner profile sees all folders, also the empty ones.

### Friends' ships

A folder can be granted to a friend's ship today's way: the titles arrive on the shelf as single titles do. **The friend does not see the folder or its name.** Showing it would need a new message between ships. It can be added later as a `peer` message of its own, which an old ship refuses without harm. That is decision 2 in section 13.

A friend does learn the name of each library that a shared title is in. This is so today for single titles, and the share form should say it.

### Pokes and scries

| JSON | Meaning |
|---|---|
| `{"folder":{"fid","name","parent":null}}` | make, rename or move |
| `{"folder-items":{"fid","add":[ref],"del":[ref]}}` | at most 200 in all. It is a change and not a replacement, so two devices do not undo each other |
| `{"drop-folder":{"fid"}}` | |

| Scry | Result |
|---|---|
| `/access` | `{"folders":{fid:{"name","parent","items"}},"groups":{gid:group},"profiles":{pid:limits},"ships":{"~pel":limits}}`. The last two are the limits that really apply, after groups and folders |
| `/folders-for/<pid>` | `[{"fid","name","parent","refs"}]`, already filtered by the rules above. The gateway shows this and adds nothing |

The new fact `{"access":{"rev"}}` says "read them again". The agent sends `profiles` with it, so the gateway also drops what it cached about who sees what.

A shelf is sent again only to a ship whose effective limits changed. Filing 200 titles in a private folder then costs friends nothing.

## 4. Groups

A group is a named set of people, such as Kids or Teens. The age limit of each profile stays as it is and works without groups.

### Shape

```hoon
+$  gid    @t                                    ::  12 random of a-z0-9
+$  group
  $:  name=@t
      pids=(set pid)                             ::  profiles in it
      ships=(set ship)                           ::  friends in it
      libs=(set lref)                            ::  what it opens
      folders=(set fid)
      age=(unit @ud)                             ::  what it limits
      unrated=?
      block=(set @t)
  ==
```

A group has no single titles (make a folder), no picture height, stream count or end date (they belong to one share), and no download switch (that stays personal and is off by default).

It also has no `allow` list, for a reason of safety. Two such lists cannot be merged into one. If one says "needs A" and the other "needs B", the common part is empty, and an empty `allow` means "no restriction". The personal `allow` still applies to all that a group opens.

`libs` is a plain set. A group can never mean "every library, also future ones".

### How limits combine

What opens is added up. What restricts takes the strictest.

| Field | Result for a profile or a ship |
|---|---|
| `libs` | the personal ones and those of every group. If the personal one is "every library", it stays that |
| `folders` | all of them together, then expanded into `items` |
| `items`, `allow`, `downloads`, `height`, `streams`, `until` | personal only |
| `age` | the lowest age that anybody set, personal or group. None if nobody set one |
| `unrated` | yes only if every source **that sets an age** says yes. A source with no age has no say, because there the switch means nothing |
| `block` | all of them together |

- Someone in Kids (10) and Teens (15) gets the folders of both, up to age 10. The form says which group set the limit.
- A group can therefore take something away: joining Kids puts an age limit on titles from the person's own libraries too. This is the safe direction. The other one, where each grant keeps its own age limit, would let a group open what a parent closed for that child.
- Leaving a group removes its grants and also its limits. The form must say so when the group is the only source of an age limit or a blocked label.
- An owner profile has no limits and cannot be put into a group. A profile in a group cannot become an owner before it leaves the group. Otherwise it would come back from being an owner without the group's limits.
- A member must exist when it is added: a profile, or a ship with a share. Otherwise a later one with the same id would start with grants. For the same reason, limits and groups lose the ids of folders that do not exist when they are stored, and a group loses those of our libraries that do not exist. An old form could bring such an id back.
- Deleting a profile, or ending a share, takes it out of every group. A new profile with the same id starts with nothing. Deleting a group removes its grants and limits from everybody in it, with the same warning.
- `drop-library` takes the library out of the `libs` of every group too, as it does for profiles and shares today. Otherwise a new library with the same id would be open to the group.
- Bounds: 100 groups, 200 members and 200 folders in a group, 100 blocked labels.

### May a friend's ship be in a group?

Yes. A share must exist, since the share holds the acceptance, the comet consent, the end date, the height and the stream count. A ship in a group without a share gets nothing. The group's age limit and blocked labels then apply to the whole ship. The friend's own profiles still apply theirs on top. The name of the group never leaves our ship, and no profile that is not an owner is told about groups.

Pokes: `{"group":{"gid","group":{..}}}` and `{"drop-group":{"gid"}}`.

### Where it goes in the policy

Two pure arms in `lib/kinora-policy.hoon`:

```hoon
++  combine  |=([own=limits gs=(list group)] ^-(limits ..))              ::  the table above
++  expand   |=([l=limits folders=(map fid folder)] ^-(limits ..))      ::  folders into items, then ~
```

The agent gets one arm for a profile and one for a ship, and **every** use of raw limits goes through them: `+lim-of`, the `/visible-to` scry, `+fact-full`, `+cut-of`, `+near-cap`, `+part-all`, `+ask-in` (also the limits it hands to the gateway in `%serve`) and `+recheck`. One that is missed ignores the limits of a group, and that is the dangerous direction. So these arms take the ship and not the share, and a test puts a ship with a wide share into a strict group and tries each path: shelf, part, art, open, more.

`+expand` runs for every question about a single title too. A union with 5,000 titles must be measured on a real ship before this is called done. If it is slow, a single title can look for itself in the granted folders instead.

## 5. Tags

**A tag is a label.** Labels already filter, inherit from a show to its episodes and work in the policy. So a theme such as "Heist" or "Christmas" and a general tag such as "Favourites of Ann" are one kind of thing, and the client calls both "Tags". There is no separate type for a theme.

One thing must change. Today an edit replaces the whole list of labels. Tagging a film freezes the labels that its NFO had, and a label that a later NFO adds is ignored. If a child's profile blocks that label, the film is then shown. So `edit` gets `tags=(set @t)`, which is added on top:

`labels = (labels of the edit, else those of the scan) + tags`

Adding a tag never hides what a scan finds. Removing a label that came from a file still uses `labels`, as today.

- Poke: `{"tag":{"iids":[..],"add":[..],"del":[..]}}`, at most 200 titles. One poke gives one shelf update, so tagging a whole selection is cheap.
- `GET /api/items` gets a `labels` facet and accepts several `label` values, all of which must match. Only labels of visible titles are listed.
- Tags travel to friends as all labels do. They have to, because a friend's child profile may block one. The form says "Friends you share this with can see its tags."
- Limits: 50 tags for a title, 100 characters each.

## 6. Editing that sticks

The agent already keeps edits apart from what was scanned, so no scan and no TMDB refresh can overwrite one. Four things are missing: fields, clearing a value, going back, and surviving a renamed file.

### Shape

`edit` keeps its fields and gets these at the end:

```hoon
      people=(unit (list person))
      studio=(unit @t)
      tagline=(unit @t)
      aired=(unit @t)                            ::  'YYYY-MM-DD' or ''
      clear=(set ?(%year %rating))               ::  shown as empty
      tags=(set @t)                              ::  added to the labels, section 5
      art=(map @t @t)                            ::  the owner's picture for a kind, section 7
```

- **Clearing.** Text clears to `''` and a list to `~`. Only the year and the rating need `clear`, because `~` already means "untouched" there. A poke that sets and clears the same field is refused. A cleared rating counts as unrated, so an age limit hides the title. An episode then takes its show's rating, as one without a rating does today. The title cannot be empty.
- **Going back.** `null` for one field gives the scanned value again.
- **Two pokes do not fight.** `%edit` never changes `tags` and `art`. Those two have their own pokes.
- **An older page must not undo a new field.** A missing key keeps what is stored, and only `null` resets it. That holds for every field. Otherwise an older page would bring a cleared rating back and could show a title to a child, and two saves at once could lose a rating or a label. The gateway of today sends its eight keys every time, so nothing changes for it. The decoder therefore hands the agent the names of the keys that were there, and the agent applies the rule, so it holds for every gateway and for `%kinora-web`. A year or rating that is set to a value drops its own `clear`.
- **Size.** A friend's ship drops an item of more than 16,384 bytes. The agent refuses an edit, a tag or a picture that makes an item larger than that, unless the item was as large before. Otherwise a long cast list would make a film vanish for friends and nobody would know why.
- **Bounds:** 100 people, names and roles of 300 characters, `job` one of `actor`, `director`, `writer` or `artist`, studio and tagline 300.

### The form

Today the form sends every field that it shows, so saving one change freezes all of them. It must send only what the owner changed. For that it needs both versions, and `/catalog` has only the result.

`GET /api/admin/items/<iid>` gives `{"scanned":item,"edit":edit}` from a new scry `/item/<iid>`. The form marks each field as "Yours" or "Found", and each of yours has a button "Use the found one". `PUT /api/admin/items/<iid>` keeps its meaning and takes the new fields. **Never build a scanned item from the mirror**: it has the edits applied, and pushing it back would turn them into scan results for good.

### A renamed file

An item's id comes from its title and year. When a file is renamed on disk, the title gets a new id, and its edit, folders, tags and watch history stay behind with the old one. This is so today. It is also a hole: a film that the owner labelled `horror` loses the label and a child may see it.

The scanner can see it. If exactly one file went and exactly one came in the same scan, with the same size and the same time of change, it is the same file. It then pokes `{"moved":{"from":iid,"to":iid}}` **before** the new item, so the new one is never visible without its edit. The agent copies the edit, the folder places and the single title grants, each unless the new id has its own, and moves history, watchlist and playlists. When the new id is in the catalog already, it does nothing: that title has a life of its own, and the grants of the old one would open it to more people. It does the same for a show only when all of its files moved to one other show. With any doubt it does nothing.

## 7. Posters and backdrops of your own

### The choice

`edit.art` maps `poster`, `backdrop` or `thumb` to a picture tag. It lies over the scanned `art`, so a custom picture wins over a file beside the film, over one inside it, over TMDB and over a video frame. A scan never touches it. Removing it brings the found picture back. Friends get it without any change, because `item.art` always carried a tag and the host's gateway looks the tag up.

Poke: `{"art":{"iid","kind","tag":null}}`. A tag must match `[a-z0-9]{1,64}`.

### The picture

`<data>/custom/art/<tag>.jpg`, where the tag is the first 12 hex digits of the SHA-256 of the file. The name follows from the content and the tag is in the agent, so no table is needed and a new database finds everything again. The folder is outside `<data>/art` and `<data>/cache`, so neither `prune()` nor the cache limit touches it. Nothing is written into the media folders. README must name `<data>/custom` as the folder to back up.

`Art.file(tag)` looks there when the `art` table has no such tag. A picture that is missing on disk must not leave a title without a poster. The gateway checks at start that each custom tag has its file, and lists those that do not in the owner's status page.

**Upload.** `PUT /api/admin/items/<iid>/art/<kind>` with the raw picture as the body. The JSON limit of 1 MB does not fit, so this route reads its body itself, to a temporary file, up to 20 MB. The first bytes must be JPEG, PNG or WebP. ffprobe must say one picture of at most 12,000 on a side and 50 million pixels before anything decodes it. ffmpeg then writes a new JPEG of at most 2,000 x 3,000 (a backdrop 3,840 x 2,160) without metadata, so a phone's location is not kept or shared. There is no upload by web address, because that would let a page make the gateway fetch things inside the home network.

**Picking one of TMDB's.** `GET /api/admin/items/<iid>/art/<kind>/choices` asks TMDB for `/images` when the picker opens, not at each scan. It sends `include_image_language` with the language and `null`, as TMDB advises. The choice is stored as `<tag>.tmdb`, a small file with the path and the date, and not as a picture. TMDB allows its data to be kept for at most six months. So the bytes come through the same refreshed copy as other TMDB pictures, and the path is asked for again every three months. The gateway then gives the item a new tag. If TMDB no longer has the picture, or the lookup is switched off, the choice is dropped and the found picture returns. The picker says so: "To keep a picture for good, upload it."

### Fixing a wrong match

A wrong poster often means that TMDB took another film of the same name. The owner can then search TMDB and choose the right one, or "none of these". This is stored in the new table `titles` (section 10), and all data for the title follows from it. It is the one owner's choice that a lost database forgets, and the automatic match takes its place.

## 8. Subtitles from the internet

The provider is OpenSubtitles.com, with the REST API at `api.opensubtitles.com`.

### What its own pages say

| Fact | Source |
|---|---|
| Every request needs an API key, made in the "API Consumers" part of an account | [help centre, Getting started](https://opensubtitles.tawk.help/article/getting-started) |
| The `User-Agent` must hold the name and version of the app, and redirects must be followed | the same |
| Searching has no limit. Downloads without a login: 5 in 24 hours for an IP address | the same |
| Downloads with a free account: 20 a day on [one page](https://opensubtitles.tawk.help/article/about-the-api), and "from 10 for regular users to 1000 for VIP users" on [the other](https://opensubtitles.tawk.help/article/getting-started) | the two disagree |
| 5 requests a second for an IP address. More gives 429 | [API best practices](https://opensubtitles.stoplight.io/docs/opensubtitles-api/6ef2e232095c7-best-practices), read only as a search engine's excerpt |
| Login: 1 a second, 10 a minute, 30 an hour. Stop after credentials are refused | the same, and [Login](https://opensubtitles.stoplight.io/docs/opensubtitles-api/73acf79accc0a-login) |
| Searching works by title, IMDb id or a hash of the file | [About the API](https://opensubtitles.tawk.help/article/about-the-api) |

**Not read:** the terms of use. The site refuses automated readers. The API reference itself only opens in a browser with JavaScript, so exact field names are not in this design. The subtitle lane starts with a person reading both, and must not ship before that. Two questions matter: may a downloaded file be kept, and may it be shown to a friend on another ship. SubDL is a possible second provider. Its documentation refused automated readers too, so nothing is claimed about it here.

A quick look at the current library found thousands of files without subtitles. With 5 to 20 downloads a day, fetching for the whole library is impossible. **So it is always one title, when somebody asks.** Nothing is fetched by a scan.

### How it works

1. The player's subtitle menu and the title's page have "Find subtitles online". It stands out when the title has none in the wanted language.
2. `GET /api/subs/<ref>?lang=en&version=0` searches. It sends the IMDb id when known, else title and year, with the season and episode number, and the language. It never sends a path, a file name, a profile or the ship.
3. The list shows the language and the release name. If the API gives them, it also shows whether it is for the hard of hearing and how often it was downloaded.
4. `POST /api/subs/<ref>` `{"lang","file","version"}` downloads one, stores it and answers with the downloads left today, if the API gives that number. `DELETE` removes one.
5. The new track appears at the end of the list, so the numbers of running tracks do not move. A player that is open starts the stream again at its place.

Who may do this: owner profiles, on titles of our own ship. A friend sees what is already here, as an ordinary track.

### Storing it

`<data>/custom/subs/<hash>/<lang>.<file id>.srt`. The hash is the common 64-bit one: the file's size plus its first and last 64 KB. It is worked out here and is not sent anywhere (decision 5). Subtitles fit one cut of a film and not a title, so they belong to the file. This key survives a rename, a move, a lost database and a library that is removed and added again. A downloaded file is never downloaded twice.

`media/open.js` adds these files to `info.subs` with an absolute path, and the existing conversion to WebVTT does the rest. The names must also go into the key of a shared play, or a second viewer would get the old list.

### Safety

- The key, user name and password are in the config file, as `openSubtitlesKey`, `openSubtitlesUser` and `openSubtitlesPassword`, empty by default. A switch in the settings turns it on. The client is told only whether they are set.
- The link in an answer must be `https` and its host must be `opensubtitles.com` or below it. The same is checked for each redirect, at most three.
- At most 2 MB, and plain text with at least one cue. An archive is refused. Only the numeric file id and a checked language code go into the file name.
- After refused credentials it stops until the config changes. On 429 it waits as told. When the day's downloads are used up, it says so, with the time they return if the API gives it.

### What was built, and what is only assumed

The gateway side is `gateway/opensubtitles.js` (the only file that knows the provider), `gateway/substore.js` (file names, size and text checks, the friend condition), `gateway/routes/subs.js` and a few lines in `gateway/media/open.js` and `gateway/media/play.js`. The page is `client/src/owner/subs.tsx`, used by the title page and the player's subtitle menu, and a switch in the owner settings. Every test uses a local stand-in. Nothing has ever asked the real provider, so these assumptions are unchecked and are listed at the top of `gateway/opensubtitles.js`:

- A1: the base address is `https://api.opensubtitles.com/api/v1`, and every address it or a file link names is https on `opensubtitles.com` or below it.
- A2: the headers are `Api-Key`, `User-Agent: Kinora v1` and `Authorization: Bearer <token>` after a login.
- A3: `POST /login` with `{username, password}` gives `{token}`, valid for at least 20 hours. A 401 or 403 means refused.
- A4: `GET /subtitles` takes `episode_number`, `languages`, `query`, `season_number`, `type` and `year`, and answers `{data:[{attributes:{language, release, hearing_impaired, download_count, files:[{file_id}]}}]}`.
- A5: `POST /download` with `{file_id, sub_format:"srt"}` gives `{link, remaining, reset_time_utc}`. A 406 means the day's downloads are used up. The same call without a login works with fewer a day.
- A6: a 429 means wait for `Retry-After`. A 401 on any call, or a 403 on the login, means the key or login is refused, and nothing more is asked until Kinora restarts. A 403 on another call counts as the provider being down for five minutes.
- A7: `link` is a plain file, or a redirect to one, reached without credentials.

**A friend on another ship.** Whether a downloaded file may be shown to a friend is not answered. Until it is, only profiles of our own ship get downloaded tracks. The one condition is `SUBS_TO_FRIENDS` in `gateway/substore.js`, and it has a test.

Where this differs from the plan above:

- The track list of a play puts downloaded tracks last, oldest first, and they are marked as SubRip so ffmpeg does not guess the format from the content.
- The language in a file name is the provider's own code, and the track is titled "Online".
- `DELETE` takes `lang`, `file` and `version` in the query.
- A problem of the provider comes in the `GET` answer as `problem`, because the HTTP layer only sends the error text.
- Subtitles that are already stored are still offered when the switch is off. Nothing new can be searched.
- The owner profile must also be able to see the title.
- The hash is never sent. The title page button does not change its look when a language is missing.
- In the player the entry "Find online…" is in the subtitle menu even with no tracks. Remove has no confirmation.
- Text that is not UTF-8 is read with the code page of the track's language. A language with no known page is refused unless windows-1252 covers it.
- A failed answer, a bad answer or a failed file fetch pauses everything for 30 seconds, and the answer says when to try again.
- A removal while a download of the same file runs in another tab can be undone by that download. This is known and not fixed.
- Tracks from the internet carry their `file` in the play, and the player menu names them `EN · file 12`, as the panel does.

## 9. Related titles and actor pages

### Related titles

Today's score needs genres or people, and an install without a TMDB key and without NFO files has neither. Then the row is empty. New score:

| Shared | Points | Needs |
|---|---|---|
| collection | 5 | NFO, an edit, or TMDB's `belongs_to_collection`, which is new |
| TMDB recommends one for the other | 4 | TMDB, a title of ours |
| a folder that **this viewer** may see | 3 | nothing |
| tag, genre | 2 each | |
| person | 1 each, at most 3 | |

- Only visible titles are listed, as today. A folder that the viewer may not see gives no points, or the order would give it away.
- TMDB's `recommendations` come with the request that is already made (`append_to_response=credits,recommendations`), so there are no extra calls. `similar` is left out. TMDB says itself that it only compares genres and keywords, which we do here.
- Recommended titles that are not in the library are not shown.

### Actor pages

`GET /api/person?name=` keeps its form and gets `"bio"`, `"born"`, `"died"`, `"place"` and `"photo"`, all null when unknown. The titles are only those that the viewer may see, and there is no count of the others.

- The TMDB id and photo path of each person are kept in the `tmdb` rows and not in `person`, because `person` crosses ships. People stay keyed by name. Two actors with the same name still share a page. The page takes the id from the titles that this viewer sees, and shows no biography when those titles name two different ids.
- The biography is fetched when a page is opened for the first time and kept for three months like all TMDB data.
- `GET /api/person/photo/<tag>?w=` serves a photo only when the person is in a title that the viewer may see.
- A name that the owner typed gets a biography only when TMDB lists the same name in one of these titles. No name is ever searched for at TMDB.
- Cast photos on a title's page load only when they scroll into view.

### Series and trailers

- **The name.** `belongs_to_collection` gives a name as well as an id. The film's `by|movie|<id>` row keeps it as `collection`, without a trailing "Collection" ("James Bond Collection" is "James Bond"). TMDB is asked for English names, so only that word is cut. A name that is only "Collection" stays whole.
- **Into `item.collections`.** The scan puts it in as the lowest layer: an NFO or an edit of the owner wins. It is put in only when two or more films of the library share the TMDB collection, since a series of one says nothing. One film leaving takes the name from the other. The name comes from a kept row, so it does not change between scans until TMDB itself changes it. The first scan after this change alters about as many items as have a collection, once.
- **Rows that are kept already.** The version `v` of a row is now 3. A row of version 2 is asked for again by its id at the next scan, one request for each title and not a new search, at the usual pace of 10 a second. That fills the series and the trailer together, and a whole library takes minutes. A kept match is never lost by this.
- **Order.** By release day, or by the year when there is no day. `sort=year` does this, and the library page sorts a collection so (oldest first) unless the viewer chose another order. Browsing series is the existing "Collection" menu of the library page, which has no new tool on the bar, so the tools of a TV stay on one line.
- **"More from <series>".** A film's page has the films of its first collection that the viewer may see, in order, before "More like this". Those films are not repeated in "More like this". Only visible titles, and no count of the others.
- **Trailer.** `append_to_response` has `videos`. The best one is kept as a plain YouTube key of 11 characters: an official trailer first, then any trailer, on YouTube only. Nothing else about the video is kept. The detail answer has `trailer` for a film or show.
- **Who may see it.** A trailer plays from YouTube, which learns of the viewer. So the gateway sends `trailer` only to a profile with no age limit, its own or one from a group, as the agent's `/access` says (asked for once a minute). If the agent cannot be asked there is none. The owner sees it unless the owner profile has a limit.
- **Privacy.** The frame is built only when the viewer presses "Trailer". Before that nothing is sent to YouTube. The frame is `youtube-nocookie.com`. From that moment Google learns of the viewer, and of the gateway's address as the referrer (origin only, no path).
- **The frame.** The content security policy adds `frame-src https://www.youtube-nocookie.com` and nothing else. The frame has `sandbox="allow-scripts allow-same-origin allow-presentation"`, `allow="autoplay; encrypted-media; picture-in-picture"` and its own `referrerpolicy="strict-origin-when-cross-origin"`, because the gateway sends `no-referrer` and YouTube answers a frame with no referrer with error 153. It is the only frame that has a referrer.
- **Keys on a TV.** Keys inside a frame of another site do not reach the page. So the frame never takes the focus or the pointer (`tabindex=-1`, `pointer-events: none`), YouTube's own controls are off, and the dialog has its own Pause and Close buttons. The player is driven with `postMessage` (`playVideo`, `pauseVideo`, `stopVideo`) and it reports its state the same way, and the dialog closes at the end. OK presses the focused button, Back and Escape close, and so do the media keys (play and pause, stop).

### TMDB's terms

[The terms](https://www.themoviedb.org/api-terms-of-use) ask for three things that touch this design. Data is kept for at most six months. The logo must be shown, less prominent than ours, and [the FAQ](https://developer.themoviedb.org/docs/faq) puts it in an "About" or "Credits" part. Only the text is there now. And TMDB content must not be used "in connection with" a machine learning or AI application, see section 11. [TMDB's rate limit](https://developer.themoviedb.org/docs/rate-limiting) is about 40 requests a second, and a 429 must be respected, as the code does.

## 10. Changes, file by file

### `docs/API.md`

| Section | Change |
|---|---|
| 1 Shapes | `folder`, `group`, `folders` in `limits`, the new fields of `edit` |
| 2 Gateway and agent | the eight new pokes, the scries `/access`, `/folders-for/<pid>` and `/item/<iid>`, the fact `access`, the rule for missing keys in `edit` |
| 3 Agent to agent, 4 gateway to gateway | no change. Say that folder and group names never cross |
| 5 Client and gateway | the routes below, `folder`, `deep` and `label` for `GET /api/items`, the new fields of `GET /api/person`, the raw body of an upload |
| 6 Files | `<data>/custom/art`, `<data>/custom/subs`, the three `openSubtitles` fields of the config |
| 7 Without the gateway | which of the new routes `%kinora-web` answers and which stay 501 |

### `desk/sur/kinora.hoon`

- New: `fid`, `folder`, `gid`, `group`. `limits` gets `folders` and `edit` gets the seven fields of section 6, all at the end.
- State-6 is state-5 plus `folders=(map fid folder)` and `groups=(map gid group)`.
- **`limits` is inside `profile` and `share`, and `edit` is in the state itself. All of states 1 to 5 use them.** The old shapes must be kept as `limits-5`, `profile-5`, `share-5` and `edit-5`, and states 1 to 5 must point to those. Changing the live types without this makes an old state unreadable.
- `+up6` gives every old limit an empty `folders`, every old edit empty new fields, and two empty maps. Nobody's access changes in the upgrade.
- New actions: `%folder`, `%folder-items`, `%drop-folder`, `%group`, `%drop-group`, `%tag`, `%art`, `%moved`. New update: `%access`. `item`, `library`, `shelf-fact` and `peer` do not change.

### Tests that the agent needs

- Load a state-5 with a profile, a share, an edit and a room. Load states 1 to 4 through the same chain. Add this version to `scripts/e2e/m7-upgrade.mjs`.
- `+combine`: each row of the table in section 4, and two groups at once. Test `unrated` with a source that has no age.
- `+expand`: nested, a loop, a missing parent, a title in two folders, a grant of a deleted folder.
- For every pair of folder grant and refusal (age, unrated, blocked label, `allow`, expired), the answer is no.
- `/folders-for` never names a folder that is not granted, also for a profile with every library.
- A ship in a strict group is held to it on each path of section 4.
- `drop-folder`, `drop-group`, `drop-profile`, `unshare` and `drop-library` leave no old id behind.
- A shelf that goes to a friend is the same noun shape as before.

### `desk/lib/kinora-json.hoon`

Encodes and reads the new fields. When `folders` is missing it is read as empty, so a poke without it can only take grants away. The gateway and `%kinora-web` put the stored ones in when a page leaves the key out. A field that is missing in `edit` keeps the stored value, by the rule in section 6, so `%edit` carries the names of the keys that were present.

### `gateway/db.js`

One new step, version 8. Everything else is in the agent or in files.

```sql
CREATE TABLE titles (iid TEXT PRIMARY KEY, tmdb INTEGER, picked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX titles_tmdb ON titles (tmdb);
```

It says which TMDB entry an item is. `picked` is 1 when the owner chose it, and `tmdb` is then null for "none of these". Rows that were not picked are deleted when the lookup is switched off. Data in the `tmdb` table from before has no person ids. It counts as old and is asked for again.

### Routes of the gateway

`/api/admin/folders` is taken by the picker for directories on disk. The new folders are at `/api/folders`.

| Request | Who | |
|---|---|---|
| `GET /api/folders` | profile | `[{"fid","name","parent","count","art":[..]}]`, up to four posters |
| `GET /api/items?folder=<fid>&deep=1` | profile | the existing list with its sorting and filters. `deep` includes the folders inside |
| `POST /api/folders`, `PUT\|DELETE /api/folders/<fid>` | owner | `{"name","parent"}` |
| `POST /api/folders/<fid>/items` | owner | `{"add","del"}`, cut into pokes of 200 |
| `GET\|POST /api/admin/groups`, `PUT\|DELETE /api/admin/groups/<gid>` | owner | |
| `POST /api/admin/tags` | owner | `{"refs","add","del"}` |
| `GET /api/admin/items/<iid>` | owner | scanned item and edit |
| `PUT\|DELETE /api/admin/items/<iid>/art/<kind>`, `GET ../choices`, `POST ../pick` | owner | |
| `GET\|PUT /api/admin/items/<iid>/match` | owner | search TMDB, choose |
| `GET\|POST\|DELETE /api/subs/<ref>` | owner | |

### Client

| Page | Change |
|---|---|
| Folders, new | browse folders inside folders with the same grid, sorting and filters as a library. An owner makes, renames, moves and deletes them here |
| Library | select several titles, then "Add to folder" or "Tag". A filter for tags |
| Title | its folders and tags, "Find subtitles online", cast photos that link to the actor page |
| Actor, new | photo, biography and the visible titles |
| Player | "Find subtitles online" in the subtitle menu |
| Owner, edit | "Yours" and "Found" for each field, tags, the picture picker, "Fix match" |
| Owner, limits | one form for profiles, friends and groups. It gets a folder tree, and it shows what groups add and which group sets a limit |
| Owner, groups, new | members, grants and limits. It names who gains or loses before it saves |
| Owner, settings | the switch for subtitles, and whether the key is set. TMDB's logo in "About" |

Everything works with a keyboard and a remote control, as the pages of today do. A folder can be filled without dragging.

### Without the gateway

`%kinora-web` serves the owner only. It can offer everything that lives in the agent: folders, folder grants and groups for friends' ships, tags, and editing of text fields. It asks the same agent with the same pokes, so there is no second set of rules. It has no artwork, no TMDB, no subtitles and no profiles. Those routes keep giving 501. `limits.tsx` says there that age ratings and labels need the gateway, and that must be looked at again, because edits and tags then work without it.

## 11. Room for pictures later

Designed since, in `docs/PHOTOS.md`: photos stay in the gateway and off the ship. This section says what led to that.

- Folders, groups and tags work on a `ref` and do not ask what kind it is. A photo or an album can go into them as it is.
- A photo library needs a new `library` kind and new item kinds. Both types cross ships in `shelf-fact`. **An older ship refuses a whole shelf that holds a kind it does not know**, so its owner would stop getting updates for films as well. Photos must therefore stay off the `%0` shelf until there is a `%1` that both sides know.
- A photo's place, date and camera are private. They do not belong in `item` fields that go to friends by default.
- Local AI must not be given TMDB texts or pictures. The terms forbid it. It can work on the owner's own files, and its tags can use the `tag` poke.

## 12. Build order

### First, alone: the foundation

It touches files that every other lane reads, so nothing else starts on them until it has landed. The bug hunt owns the desk files now, and also much of `client/src`, `gateway/scan.js`, `gateway/names.js`, `gateway/host.js`, the subtitle code and the NFO code. So this lane starts from its last commit, and every later lane agrees on the handover of a file before it edits one.

1. `docs/API.md`, in a commit of its own, from sections 3 to 10.
2. `desk/sur/kinora.hoon`, `desk/lib/kinora-policy.hoon`, `desk/lib/kinora-json.hoon`, `desk/app/kinora.hoon` and their tests.
3. `gateway/db.js` step 8, `limits()` in `gateway/routes/admin.js`, and `gateway/mirror.js` for `access` and `/folders-for`.
4. A review of the policy by somebody who did not write it, before anything builds on it.

### Then, in parallel

| Lane | Owns | Waits for |
|---|---|---|
| Library view (running) | `client/src/library.tsx`, the grid in `client/src/style.css`, the selection of several titles | nothing |
| TV in movies (running) | `gateway/names.js`, `gateway/scan.js` | nothing |
| Folders and groups | new `gateway/routes/folders.js`, `gateway/routes/groups.js`, `client/src/folders.tsx`, `client/src/owner/groups.tsx`, and `client/src/owner/` `limits.tsx`, `profiles.tsx`, `sharing.tsx` | foundation |
| Editing and tags | new `gateway/routes/edit.js` (`editItem` moves there from `admin.js`), `client/src/owner/edit.tsx` | foundation. Tagging a selection waits for library view |
| Artwork | new `gateway/custom.js`, `gateway/routes/artwork.js`, `client/src/owner/artwork.tsx`, and `gateway/art.js` | foundation. Upload first, TMDB's pictures after the next lane has `images()` |
| TMDB, related and people | `gateway/tmdb.js`, `gateway/routes/browse.js`, `client/src/item.tsx`, new `client/src/person.tsx`, and `gateway/scan.js` after TV in movies has landed (`titles`, `moved`) | foundation |
| Subtitles | new `gateway/opensubtitles.js`, `gateway/routes/subs.js`, and `gateway/media/open.js`, `client/src/player.tsx` | the provider's terms, read by a person. Not the foundation |
| Without the gateway | `desk/app/kinora-web.hoon`, `desk/lib/kinora-web.hoon`, their tests | foundation |

The editing form must warn before a rating is cleared. An unrated title may become visible to a profile that allows unrated ones, or take a milder rating from its show.

Route files need no list, because `gateway/main.js` loads every file in `gateway/routes`. Some other files get one or two lines from several lanes: `client/src/item.tsx` (the TMDB lane owns it, and folders, tags and subtitles each add one component from their own file), `client/src/app.tsx`, `client/src/route.ts`, and `folder=` and `label=` in `browse.js`. The TMDB lane owns `browse.js` and adds these two filters first. The others add only their own line and merge one after another.

The foundation, the folders lane and artwork upload each need a security review, since they decide who sees what or read hostile files. Pictures come last, as asked.

## 13. Decisions for the owner

| | Question | Recommendation |
|---|---|---|
| 1 | Does granting a folder also grant the folders inside it, also later ones? | Yes. It is what people expect, and the form warns before a move opens something. The rest of the design assumes it |
| 2 | Should a friend see your folders, and not only the titles in them? | Not at first. It needs a new message between ships and shows friends your folder names |
| 3 | Will you make an OpenSubtitles account, and a TMDB key? | Yes to both. Without the first there are no online subtitles. Without the second there are no found posters, casts, biographies or recommendations. You enter the keys yourself |
| 4 | Who may download subtitles? | Owner profiles only, since each download uses up a small daily number |
| 5 | May the search send a hash of the file? It finds subtitles that fit the exact copy, and tells the provider which copy you have | No at first. Look at how well the results fit without it |
