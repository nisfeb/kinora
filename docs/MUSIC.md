# Music

The contract for music, on top of `docs/API.md`. Music is a third kind of library beside films and shows. It uses the same items, limits, shares, streams and playlists. Nothing here gives music a rule of its own.

## Items

| Kind | Parent | index | Fields with a special meaning |
|---|---|---|---|
| `artist` | none | null | `title` is the album artist, or `Various Artists` |
| `album` | artist | null | `year`, `genres`, `studio` is the record label. Sorts by year, then title |
| `track` | album | track number | `duration`. `sort` starts with the disc and the track number. When the track's artist is not the album artist, `people` holds `{"name","role":"","job":"artist"}` |

- A library has the kind `music`. `height` is 0 for all three kinds.
- Disc numbers: only `sort` knows them. Two discs of one album are one album.
- `art.poster` of an album is the picture beside the files (`cover`, `folder`, `front`, `album`, `poster`), else the picture inside its first track. A track has no art of its own and the client shows its album's. An artist has `artist` or `folder` in its folder, else its newest album's picture.
- Ids are made as for shows: artist, artist and album and year, and those plus disc and track number or title.
- A rating is rare in music. A track without one is unrated, so a profile or friend with an age limit does not get it unless unrated items are allowed or the owner sets a rating on the artist or album. That is the same rule as for films.

## Scanning

Files: `.mp3 .m4a .aac .flac .ogg .oga .opus .wav .aiff .aif .wma .m4b`. The tags inside the file win: `album_artist` or `artist`, `album`, `title`, `track` (`3` or `3/12`), `disc`, `date`, `genre`, `publisher`. What the tags do not say comes from the path: `Artist/Album (Year)/CD1/03 - Title.flac`. A file that says nothing at all is filed under `Unknown Artist` and `Unknown Album`, and is never lost.

An album is one album for each folder and album title. Its artist is `album_artist` when any track has it. Else it is the tracks' artist when they all have the same one, else `Various Artists`.

Video files in a music library and music files in a film library are ignored, as are pictures inside a music file when looking for video.

## Playing

`play` has the same shape with `"video": null` and `"heights": []`. `subs` is empty. `versions` have height 0. A client tells music by `video === null`.

- `direct`: at home, when the browser can play the file as it is. mp3, m4a or aac with AAC, flac, ogg or opus files, and wav. `caps` gets one more field, `"flac": true`. The file route sends the right audio type.
- `remux`: HLS with fMP4 and only a sound track, when the codec can be copied into fMP4 for this client (AAC and Opus).
- `transcode`: the same with AAC at 256 kbit/s, 48 or 44.1 kHz, two channels.
- Another ship's track is never `direct`. All its parts come over the wire as for a film.
- The segment table is a 6 s grid. Segment n is the same whichever run made it, and the sound joins without a gap or a repeat between segments, whether they come from one run or two. If two AAC runs cannot be joined without an audible fault (a test compares the decoded sound with the file), a track is always made by one run that starts at 0.
- Sound alone is cheap, so such a run takes one of the places for copies and never one of the places for transcoding video.
- `next` and `prev` of a session are the album's tracks in order.
- No thumbnails: `thumbs.json` answers `{"interval":0}`.
- A download of a file at home is the file as it is. From another ship it is one fragmented `.m4a`.
- A finished track counts as watched, with `plays`. A position inside a track is not kept, so music is never in "Continue watching" or "Next up".

## Browsing

- `GET /api/items?lib=<music library>` lists artists. `&kind=album` lists albums, and `&kind=track` lists tracks. Without `lib` or `kind` the list is films and shows only, as before.
- `count` of a music library counts its artists.
- `GET /api/items/<artist>`: `children` are albums. `GET /api/items/<album>`: `children` are tracks in order. `related` is empty. `download` is set for tracks.
- Home: "Recently added" stays for films and shows. A row `recent-music`, "Recently added music", has albums. A friend's music albums go into that friend's row.
- Search finds artists, albums and tracks. In a list of equal hits, artists come before albums and albums before tracks. The people of tracks are not "people" in search.

## The client

- One `<audio>` element and one queue live above the routes, so music goes on while the viewer browses. A bar at the bottom has the picture, title, artist, previous, play, next, a seek bar, volume and the queue. It is never over the content, and on a TV it is reached with the arrows.
- Playing an album, an artist, a playlist or a track makes the queue. Shuffle and repeat (off, all, one) work on the queue. "Play next" and "Add to queue" are on every album and track.
- A film stops the music, and music stops when the profile changes or the viewer signs out.
- The next track's session is opened when the current one ends, not before, because each open stream takes a slot on a friend's ship.
- Media keys and the lock screen work. A session that vanishes is opened again at the same place.
- A playlist may mix films and music. Its tracks play in the bar. A film in it opens the player.

## Agent

`kind` gets `%artist`, `%album` and `%track`, and `$library`'s kind gets `%music`. The policy does not look at kinds, so it does not change. The state becomes `state-3`, which has the same fields.

A shelf holds at most 50,000 items (`max-shelf`). Music reaches that sooner than films do. Today the cut falls on any item, so a track could arrive without its album. The cut keeps films, shows, seasons, episodes, artists and albums before tracks, so what is lost is always a leaf, and the owner's page says how many titles did not fit.

Kinora has not been released, so the protocol number stays 0 and both ships need this desk.
