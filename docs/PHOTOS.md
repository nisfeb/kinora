# Photo libraries

Photos are kept by the gateway alone. The ship is never told of them, so friends cannot see them and no desk changes. Folders, tags, playlists and sharing do not hold photos. A Kinora without a gateway has none.

## Rules

1. **Nobody by default.** A new library is seen by owner profiles only. The owner lets in other profiles one by one. A profile with "every library" in its limits gets no photos from that.
2. **One guard.** Every route for viewers asks `may(who)` in `gateway/photos.js`, which gives the ids of the libraries that the profile may see. Lists, search and pictures filter by it in the SQL, before anything is ranked or counted. What is hidden answers as what is missing: 404 `missing`. When the ship cannot say who is an owner, the answer is the usual `Unavailable`.
3. **Originals are only read.** The gateway never writes, moves or deletes in a photo folder, and no route serves an original. What is served is a JPEG made here, turned upright, in sRGB, with all metadata removed.
4. **No place and no camera.** They are not read into the database, not shown and not logged.
5. **The AI is local and optional.** It sees only thumbnails of photos in these libraries, never TMDB's pictures or texts. It has no network code. Without it, search finds names, albums and dates.
6. **Playback comes first.** Scanning, thumbnails and the AI wait while something plays or a media scan runs. One file at a time is read from the share.
7. **A disk that is gone deletes nothing.** A root that cannot be read, or that is empty and had photos before, keeps its rows and says so in the status. So does a folder below it that fails.

## Storage

`<data>/photos.db`, its own SQLite file (mode 600, `user_version` steps as in `db.js`), so that vectors do not grow `kinora.db`:

- `libs (id TEXT PRIMARY KEY, name, saver TEXT, at)`, `roots (lib, path)`, `allowed (lib, pid, level)`
- `photos (id TEXT PRIMARY KEY, lib, path UNIQUE, album, name, size, mtime, taken INTEGER, w, h, tag, error, vec BLOB, best INTEGER, pick INTEGER)`

`id` is 16 hex of a hash of the library and the absolute path of the file, so it stays while the file stays. `tag` is 12 hex of a hash of path, size and mtime. `album` is the folder under the root, '' for the root itself. `taken` is ms: EXIF DateTimeOriginal, else a date in the file name (`IMG_20240131_...`, `2024-01-31 ...`), else mtime. EXIF has no time zone, so it is read as UTC and shown as UTC.

`<data>/photos/<2 hex>/<tag>-480.jpg` is made by the scan and kept. `-1920.jpg` is made when it is first asked for, and the oldest go when they pass 2 GB together. A removed photo or library loses its copies.

Kinds (bmp is not one, since libvips has no safe loader for it): jpg jpeg png webp gif tif tiff heic heif avif, and raw (dng cr2 cr3 nef arw orf rw2 raf) unless a JPEG or HEIC of the same name lies beside it. Hidden files and folders, links out of the root, `@eaDir`, `.Trash*`, `Thumbs.db` are skipped. Videos are not shown.

Pictures are made with `vips thumbnail` and read with `vipsheader` (libvips, with its HEIF and RAW loaders). One process at a time for the scan and two for viewers, each with a time limit and a cap on file size and pixels. A file that fails is marked with its error and tried again when it changes, or when the owner starts a scan. The timed scan tries again only those that failed from a timeout or a read error, and not those whose content is broken. The real path of a file is read just before it is used and must lie under a folder of its library, so a link that was swapped after the scan shows nothing from outside. A big copy of a file that is gone is a 404. Without `vips` the owner page says what to install.

A photo folder may not hold or lie in another photo folder. It may overlap a film library.

## Good photos

A folder that a phone fills also holds screenshots, receipts and labels. So each picture is marked `best` or not, and the screensaver of a library shows only the best ones.

- The owner's own choice for a picture (`pick`, 1 or 0) always wins. It is kept by the picture's id, so it lasts when the file changes.
- Else a picture whose file name or folder says screenshot, a PNG, GIF or WebP, one with a short side under 720, and one longer than 2.5 to 1 is not.
- Else, with the AI on, its vector is compared with two fixed lists of short descriptions, good ones and bad ones. It is best when the nearest good one leads the nearest bad one by 0.01 or more. A third list holds what nobody wants on a shared TV, such as nudity, underwear, baths, wounds and guns, and the lead over that one must be 0.02. A second model reads each picture for nudity alone, and a chance of 5% or more leaves it out. That model is made to cut at 50%. A picture that the AI has not read yet is not best. On 400 real phone pictures all of this kept 50%. The first two lists alone kept none of 25 screenshots. The result is stored in the row, and a change of the lists or the cut works it out again from the stored vectors.
- Else, with the AI off, it is best when its EXIF has an exposure time or f-number, or its name is one a camera gives (`IMG_2024...`, `PXL_2024...`, `DSC...`, `20240131_...`).

It is a guess and no lock. The owner's page says so.

**Access has two levels.** For each library a profile may see `all` or `best`. With `best`, every list, count, album, cover, year, search and file is of the best ones alone, and any other photo is missing. So a TV that everybody uses can show the good photos without the rest. The owner has `all`.

## The AI

`gateway/photo-ai.py`, run with `python -I` from `<data>/ai/venv`, when `<data>/ai/model` is there. `scripts/photo-ai.sh` makes both: pinned versions of onnxruntime, tokenizers, numpy and pillow, and SigLIP 2 base patch16 224 (Apache 2.0) at revision `dedd1e35000301332db9d8d769b3c0f9d5af72ad` of `onnx-community/siglip2-base-patch16-224-ONNX`, each file checked by SHA-256. It also gets the nudity model, `AdamCodd/vit-base-nsfw-detector` (Apache 2.0) at revision `8587de998f441aac03fdd57a85d2e4cb808c7d64`. All the files must be there, or the AI counts as off. Nothing else ever goes online.

One JSON object a line, both ways. `{"n":1,"image":"<path of a 480 JPEG>"}` or `{"n":2,"text":"two cats"}` gives `{"n":1,"v":"<base64>"}` or `{"n":1,"error":"..."}`. A picture also gets `x`, the chance of nudity in 1000. A vector is 768 int8, the unit vector times 127. The vision part (`vision_model.onnx`, `pixel_values`, RGB, 224x224 bilinear, mean and deviation 0.5) and the text part (`text_model_quantized.onnx`, `input_ids`, lower case, cut and padded with 0 to 64) load on first use. Both use `pooler_output`. Four threads, `nice 19`. The gateway ends the process after 5 idle minutes, and starts it again on the next need. A process that dies or hangs fails what waited, and is not started again for a minute.

A search asks the text vector once, then compares it with the vectors of the libraries that the viewer may see, in slices that let other requests through.

## Routes

`Photo` is `{"id","lib","album","name","taken","w","h","thumb","view"}`. `thumb` and `view` are complete URLs with the tag in them, and may be cached for ever, privately. `w` and `h` are of the upright picture. An owner also gets `best` (bool) and `pick` (bool or null).

| Request | Result |
|---|---|
| `GET /api/photos/libraries` | `[{"id","name","count","cover"}]`, by name. `cover` is a thumb URL or null. An owner also gets empty ones |
| `GET /api/photos?lib=&album=&year=&q=&sort=taken\|random&dir=desc\|asc&saver=1&offset=&limit=` | `{"total","items":[Photo],"years":[2024,..],"months":[["2024-05",312],..],"at":index or null,"ai":bool}`. Without `lib`, all that the profile may see. `saver=1` keeps what may be in the screensaver. `best=1` or `best=0` keeps the best ones or the others, and `best=0` is for an owner only, and anybody else gets 403 `forbidden`. `sort=random` is a new draw each time and ignores `offset`. With `q` the order is the best first, `dir` and `sort` are ignored, and there are at most 200. `ai` is whether the search looked at what is in the pictures. `years` is of the library and album, before `year` and `q`. `months` counts all that the filters keep, in the order of `dir`, so that a page can lay out its headings at once. It is there only with `sort=taken`, `offset=0` and no `q`, else `[]`. The request may have `at=<photo id>`. The answer then has its place in the whole list under `at`, or null when it is not in there or not for this profile. With `q`, `total` is the number found, at most 200. `limit` is 1 to 200, 100 when not given. `album` is exact, and `album=` is the root |
| `GET /api/photos/albums?lib=` | `[{"album","name","count","cover","from","to"}]`, the newest first. `name` is the last part of the folder, or "May 2024" for a folder 2024/05, or the library's name for the root. `from` and `to` are the first and last `taken` |
| `GET /api/photos/:id/:tag/:size` | The JPEG. `size` is `thumb` or `view`. A wrong tag is missing |
| `GET /api/admin/photos` | Owner. `{"vips":bool,"ai":"on"\|"off"\|"failed","libs":[{"id","name","paths","profiles":{"<pid>":"all"\|"best"},"saver":"best"\|"all"\|"off","count","best","failed"}],"scan":{"running","lib","phase":"files"\|"ai","seen","total","errors":[..]}}` |
| `POST /api/admin/photos` `{"name","paths","profiles","saver"}` | Owner. Answers the library, and starts to read it. `saver` is `best` when not given, and `all` is for a folder that somebody has chosen by hand. A folder that holds the data folder of kinora or lies in it is 409 `conflict`, as one that holds or lies in a folder of another library is |
| `PUT /api/admin/photos/:id` | Owner. The same fields, each optional |
| `DELETE /api/admin/photos/:id` | Owner. Forgets it and deletes the copies. The originals stay |
| `PUT /api/admin/photos/:id/:photo` `{"pick":true\|false\|null}` | Owner. Best, not, or back to the guess. Answers the `Photo` |
| `POST /api/admin/photos/scan` `{"id"?}` | Owner |

In a library entry `count` is the pictures that can be shown, `best` how many of those are good, and `failed` the number of pictures that could not be made (an integer). Folders that could not be read are named in `scan.errors`, each starting with the library name.

Changes of libraries send the event `library` with `{lib}`, so open pages read again. A profile that sees only the good photos of a library is told only when the good ones changed. A library is told at most once in 5 seconds, and once in 30 while a scan only adds pictures, because each event makes every open page drop its cache. What is held back is sent when the time is up. A choice of the owner (`pick`) is kept by the id of the photo, so it is there again when a photo comes back after a scan that did not find it. The scan sends `photos` with the `scan` object, to owners only.

## Screens

- **Tabs.** Each photo library has a tab after the others, at `#/photos/<id>`.
- **Library.** Square thumbnails, newest first, under a heading for each month. Tools: All photos or Albums, year, a search box, Slideshow. The page stays quick with 50,000 photos: pages are fetched as they come near, and only what is near the screen is in the DOM.
- **Viewer.** `#/photos/<id>?at=<photo>` keeps the filters, so Back returns to the same place with the focus on that photo. Left and right go on, swipe on a phone, Escape closes. It shows the name, the date and the album, which hide after 3 seconds. The next one is loaded ahead. An owner has one button here, "Leave out of the good ones" or "Add to the good ones", and a tool on the library page to show all, the good ones, or the ones left out.
- **Slideshow.** The same viewer, going on by itself every 8 seconds with a slow fade, at random or in order. The TV stays awake while it runs.
- **Search.** The search page has a row "Photos" with the best 20, and "See all" opens them at `#/photos?q=<words>`, which looks through all libraries.
- **Owner area.** "Photos" has the libraries, the folder picker that media libraries use, who may see each (nothing, the good ones, or all), what the screensaver may show (the good ones, all, or nothing), a link to look through the good ones and the ones left out, the scan, and what is missing (vips or the AI, with the command).
- **Screensaver.** `#/saver` is a slideshow with no controls: photos with `saver=1`, or backdrops of films and shows that the profile may see when there are none. It shows the time small in a corner that changes with each picture, moves slowly so that nothing burns in, never plays sound, and shows a plain dim logo that moves when it is not signed in or the gateway is away. It tries again each minute.

## The TV app

`SaverService` is an Android `DreamService`: one WebView on `<origin>/?layout=tv#/saver`, which has the sign-in of the app. Any key ends it. Google TV does not list it in its settings, so it is chosen once over adb:

    adb shell settings put secure screensaver_components com.nisfeb.kinora/.SaverService

and given back with the value that was there before, for Google's own `com.google.android.apps.tv.dreamx/.service.Backdrop`.
