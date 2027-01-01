# Kinora design

Kinora is a media server for Urbit. You keep films and shows on your own disk, watch them in a browser at home, and share them with other ships, which stream them over the Ames socket. The bar is the everyday Plex experience, with Urbit identity in place of a Plex account and no company in the middle.

Section 11 lists the choices that were made and could be made otherwise.

There are two ways to run it. On an ordinary Vere, Kinora is a media server for one household. On the blob Vere it also shares and watches between ships. The agent, the gateway and the client are the same in both, and the gateway finds out which one it has. Sections 1 and 4 are only about the blob Vere.

## 1. What was measured first

These numbers come from `scripts/wire-check.py` on 2026-12-28. It ran two fake ships on one machine with Vere built from `feat/blob-wire-stream` at `7d72c338f9`. The clip was 8 Mbps 1080p cut into 6-second segments of 4.9 MiB each. There was no network delay or loss, so treat the times as a floor.

| Check | Result |
|---|---|
| Store one segment in the host's blob store | 24 ms median |
| Grant, pull and stream one segment to the other ship | 72 ms median, 95 ms worst of 16 |
| Jump straight to an unfetched segment | 70 ms |
| Four segments in parallel | 228 ms |
| Bytes on arrival | identical for all 20 segments |
| Grant made for a different ship, revoked grant, expired grant | all refused |
| Grant request with no owner cookie | 403 |
| Delete a segment on both ships | works |
| Live grants before the host refuses more | about 1,000 |
| New grant after a full table expires | works, so a film can use more grants than the limit |

An earlier test between two live comets over the internet moved a 1.94 GiB file at 22.35 MiB/s, which is far above what a 4K stream needs.

Four facts from the Vere code shape everything below:

1. Every `/~_~/blob` route needs the owner's cookie, and HTTP is the only way to make or revoke a grant. A Gall agent cannot do it.
2. A progressive pull is delivered in order from byte 0. A viewer cannot jump past the part that has arrived.
3. A refused pull is silent. The receiver sees a timeout after 30 seconds, not an error.
4. A blob that is named by a `[%blob ...]` cell in an event is pinned by the event log and cannot be deleted.

## 2. Shape

```
 host ship ~zod                                   viewer ship ~bus
+----------------------------+                   +----------------------------+
| %kinora agent              |  Ames: catalog,   | %kinora agent              |
|  who may see what          |<----------------->|  shared shelves, profiles  |
|  leases, watch state       |  leases           |  watch state               |
+-------------^--------------+                   +-------------^--------------+
              | Eyre, owner cookie                             |
+-------------v--------------+                   +-------------v--------------+
| gateway                    |                   | gateway                    |
|  scan, ffmpeg, grants      |                   |  pulls, sessions, client   |
+-------------+--------------+                   +-------------+--------------+
              | segments in                                    | segments out
+-------------v--------------+   blob wire UDP   +-------------v--------------+
| Vere blob store            |==================>| Vere blob store            |
+----------------------------+                   +----------------------------+
              ^                                                |
        media on disk                                   browser, TV, phone
```

There are three programs.

**The `%kinora` agent** (Hoon) is the authority. It holds the catalog, profiles, shares, watch state and the policy that answers "may this viewer have this item". It never touches video bytes, file paths or blob cells.

**The gateway** (`gateway/`, Node 26, standard library only) runs beside each ship and holds the owner's cookie. It scans folders, runs `ffprobe` and `ffmpeg`, fills the blob store, makes and revokes grants, pulls from other ships and serves the client. It carries out the agent's decisions and has no policy of its own.

**The client** (`client/`, TypeScript, Preact, Vite and hls.js) is a web app served by the gateway.

A gateway is necessary for three reasons. Grants can only be made over HTTP with the owner's cookie, even when no browser is open. Urbit cannot run ffmpeg. A child's tablet must never hold the owner's cookie, because that cookie controls the whole ship.

With the gateway, Kinora makes no changes to Vere. On an ordinary Vere the right half of the picture and the blob store are not there: the gateway serves the browser straight from the media folder or from its own cache, and only small records go to the agent. For other ships it uses the draft blob stack ([urbit/vere#1325](https://github.com/urbit/vere/pull/1325)) as it is.

### Without the gateway

The reasons above hold for an ordinary Vere and for the draft blob stack. The `media-appliance` branch of nisfeb/urbit-vere takes away all three, and then the ship runs Kinora alone.

- **A media driver in Vere.** An agent sends an ordinary Iris request to `http://media.vere.internal/<op>`, and Vere answers it itself. It can list folders, link a file into the blob store without a copy, run ffprobe, open a film for the browser, and make or pull a grant. No packet leaves the machine. Another Vere finds no such host, so the agent hears a failure and says so. The driver is off without `--media-dir`, and it follows no path that leads out of those folders.
- **ffmpeg stays outside the event log.** It is not a jet. A jet must give the same answer as its Hoon, inside one event, and a film is neither pure nor short. The driver starts ffmpeg as a process, and the browser fetches the pieces from Vere at `/~_~/media/<token>`. The ship only ever sees the request and a short JSON answer.
- **`%kinora-web`**, a second agent in the same desk. It serves the client, holds the folder paths, scans, and starts playback. It talks to `%kinora` as the gateway does, over `/gateway` and with the same pokes, so the policy, the catalog and the protocol between ships are the same code in both ways. It lets in only the ship's owner, which is why a child's profile still needs the gateway.

A friend's film travels as one whole file under a grant, and not as pieces. The host answers `%open` only when it is asked for `{"whole":true}`, and a gateway answers such a question with its own kind of plan. Each side refuses the other's kind with a plain message.

## 3. Playback

Video is served as HLS with fMP4 segments of about 6 seconds. This one choice gives seeking, quality switching, transcoding and prompt revocation without a protocol change.

The gateway picks the cheapest method that the client supports:

1. **Direct.** The browser can play the file as it is and the viewer is on the host's own gateway. Serve the file with HTTP ranges.
2. **Remux.** The codecs are fine but the container is not, or the viewer is on another ship. Copy the streams into segments cut at the file's real keyframes, with the real durations in the playlist.
3. **Transcode.** Encode to H.264 and AAC at the requested quality, with a forced keyframe every 6 seconds.

Segments are made on demand, a little ahead of the viewer. A seek outside the current run restarts ffmpeg at that segment. Timestamps must stay on the film's timeline, so each segment lines up no matter which run made it.

At start the gateway tries a one-second encode with NVENC and VAAPI, and falls back to `libx264`. NVENC and VAAPI have not been tested.

Subtitles that are text become WebVTT. Image subtitles are burned in, which forces a transcode. Audio tracks can be switched.

The segment cache has a size limit (20 GiB by default) and drops the least recently used segments. A whole library is never copied into the pier.

## 4. Streaming between ships

All of this needs the blob Vere with `--blob-wire` on both ships.

1. The host shares a library with `~bus`. `~bus` gets an invitation and accepts it.
2. `~bus` subscribes to `/shelf/~bus`. The host agent checks `src.bowl` and sends only the items that share allows. A shelf never contains file paths, blob roots, grants or tickets.
3. When someone on `~bus` presses play, their agent asks for a **lease** of about 10 segments, one minute of video.
4. The host agent checks the share, rating limit, labels, expiry and stream count. If the answer is no, it says so at once with a reason.
5. If the answer is yes, the host gateway makes sure the segments exist and mints one grant for each, locked to `~bus` and good for two minutes. The agent checks the policy again and sends the lease.
6. The viewer's gateway pulls segments, three at a time, and serves them to the browser as ordinary HLS.
7. At half a lease, the viewer asks for the next one, and the host checks everything again.

Rules that follow from the measured behaviour:

- A refusal always travels over Ames. The viewer never learns "no" by waiting for the wire.
- If a pull has no first byte after 2 seconds, the gateway cancels it and asks for a new lease. This also covers a restarted host, whose grants are gone.
- Artwork for a shelf travels in packs. The host's gateway joins up to 100 small posters into one blob with an index, so a page of posters costs one grant. A pack is built from one ship's allowed items only. Larger artwork is fetched one image at a time when a page opens.
- Subtitle tracks are WebVTT files sent as `application/octet-stream` blobs, one grant each, in the same lease as the video. The viewer's gateway serves them to the browser with the right type.
- Artwork and subtitles need a lease like video does, and their grants count toward the limit below.
- The host counts live grants and refuses new streams at 800, well before the limit of about 1,000.
- Comets have no Azimuth key to lock a grant to, so they get a bearer ticket sent over Ames. Owners must allow comets for each share.

**Revoking.** Removing a share kicks the subscription, revokes every live grant for that ship and clears the shelf. Playback stops when the browser's buffer runs out, which is capped at 30 seconds.

**Event budget.** Leases cost a few small events a minute. Segments never create events. Watch progress is saved every 30 seconds and on pause, seek and stop.

## 5. Permissions

All of this lives in one pure library, `lib/kinora-policy.hoon`. Its main arm takes a viewer, an item and the time, and returns either yes or a reason for no. Browse, search, artwork, playback, leases and downloads all call it.

| Who | How they are known | What limits them |
|---|---|---|
| Owner | logs in to the gateway with the ship's `+code` | nothing |
| Managed profile | a paired device, plus an optional PIN | libraries, rating limit, labels, unrated items, downloads |
| Friend ship | `src.bowl` | libraries or single items, rating limit, labels, unrated items, quality limit, stream count, downloads, expiry |

- **Ratings.** US film, US TV and common European ratings map to a minimum age. An unknown rating counts as unrated. An item marked not rated under a rated show is held to both: unrated must be allowed, and the show's rating still applies. "NR / PG" on one item says the same of itself: the scanner found that it is maybe a title that had PG, so it is hidden where unrated titles are, and from everyone too young for PG. It goes when the file or the owner gives a rating.
- **Unrated items are hidden** from every restricted profile and share unless the owner allows them.
- **Labels** can allow or block, and block wins.
- **The owner can override** an item's rating.
- **PINs** are stored in the gateway as scrypt hashes, and attempts are limited.
- **Devices** are paired with a short code that the owner approves, and can be removed.

What this can and cannot promise:

- A child's profile is a real boundary as long as the child's device only uses the gateway. Someone who has the `+code` is the owner.
- A host can enforce limits on a friend's *ship*. It cannot know which person on that ship is watching. The friend's own profiles apply on top, and both limits must pass.
- There is no DRM. A friend's ship receives the actual video and could keep it. "No downloads" hides a button and shortens grants, and does not prevent copying.

## 6. Library and metadata

Folders are scanned on demand and on a timer (every 15 minutes while the ship is up, set by `scanMinutes`), since file watching is unreliable on network shares. The media folder is only ever read. Titles that the owner saves from a friend go in a folder of Kinora's own (`saves.js`), which is added to the library like any other. The gateway pulls them as a download, part by part, goes on where it was after a stop, and writes the rating and labels in an NFO file so that the limits of a profile still hold. Somebody who wants to watch from that friend goes first. Names follow the usual Plex layout (`Film (2001)/Film (2001).mkv`, `Show/Season 01/Show - S01E02.mkv`).

Metadata comes from NFO files, embedded tags, file names and local artwork. A frame from the video is the last resort for a poster. TMDB is optional and needs a key that the owner puts in the config file. **With no key, no titles leave the machine.** An owner's edits always win over fetched data. Age ratings are never taken from TMDB, since a wrong match could show a child the wrong film. A title must match exactly, and the year by at most one. What was fetched is asked for again after three months, because TMDB's terms forbid keeping it for more than six, and it is thrown away when the lookup is switched off.

File details (paths, codecs, keyframes) stay in the gateway's SQLite file, which can be rebuilt by a scan. The agent holds what other ships and the policy need: titles, ratings, labels, descriptions and artwork references.

## 7. The client

- **Home:** continue watching, next episode, recently added, and a row for each friend's shared library.
- **Browse:** libraries, genres, collections, sorting, filters and search across local and shared items.
- **Pages:** film, show, season and episode, with cast, artwork, versions and watched state.
- **Player:** seek with thumbnails, quality, audio and subtitle menus, next episode, resume, keyboard control, picture in picture and media keys.
- **People:** playlists, a watchlist, and per-profile history.
- **Owner:** libraries, scan progress, profiles, shares, devices, active streams with a stop button, and storage.
- **Sizes:** phone, desktop, and a TV layout that works with arrow keys alone.

Any tap must show a response within 400 ms. Shared items look like local ones apart from a small ship name.

## 8. Not in the first version

Live TV and DVR, plugins, DRM, public web guests without a ship, multi-host failover, relays for networks that block UDP, and streaming between ships on an ordinary Vere. A friend who watches needs the blob Vere with `--blob-wire` and a gateway. Kinora detects a missing piece and says which one.

Music (`docs/MUSIC.md`), watching together (`docs/TOGETHER.md`), intro skipping and an Android TV app came after the core. Photos are not there.

## 9. Repository

```
desk/            the agent, policy library, types and marks
gateway/         Node, no dependencies: scan, media, wire, sessions, HTTP
client/          the web app
fixtures/        a script that generates test media (no media in git)
scripts/         test kit, wire check, end-to-end run
docs/            this file, API.md, BUILD.md, MUSIC.md, TOGETHER.md, KNOWN.md
```

## 10. Done means

| Area | Test |
|---|---|
| Local playback | in a real browser, `currentTime` advances, frames change, and a seek lands within a second of the target |
| Ship to ship | the same, in `~bus`'s browser, for a file that exists only on `~zod` |
| Start and seek time | on two fake ships, first frame within 2.5 s and seek within 1.5 s, 95th percentile over 20 runs, for a remuxed film |
| Policy | every viewer and item combination in a table, checked in Hoon and again over HTTP and Ames |
| Refusal | a restricted viewer who knows an item's id gets nothing from any route: page, search, artwork, subtitles, segments, lease or download |
| Long films | one viewer plays through at least 1,200 segments without a refusal (use 1-second segments to keep the run short) |
| Revocation | no new segment after a share is removed, and playback stops within 35 s |
| Recovery | playback resumes after restarting either gateway or either ship |
| Budget | an hour of streaming adds less than 5 MB to either event log |
| Upgrade | state from every committed version loads |

## 11. Choices

| # | Question | What Kinora does |
|---|---|---|
| 1 | Is a gateway beside each ship acceptable, including for friends who only watch? | It is one way. It gives child profiles and everything else on any Vere. The other way needs a changed Vere and no gateway. |
| 2 | Is the first client the web app only? | Yes. It has a TV layout, and the Android TV app shows the same pages. |
| 3 | May the gateway look up titles at TMDB? | Off until you add a key. |
| 4 | Are unrated items hidden from restricted viewers? | Yes. |
| 5 | May comets be given shares? | Only when you allow it for that share. |
