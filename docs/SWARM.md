# Bug hunt

The state of the bug hunt on the branch `fix/swarm`, started 2026-12-30, so that the work can resume after a break.

| Phase | State |
|---|---|
| 1. Find | done. 63 agents, then 33 more over the merged fixes (H1 to H24), then a last run over the newest commits (`.git/swarm/find4.js`) |
| 2. UI and speed | done, 69 findings (U1 to U69) after merging. U1 is S5 |
| 3. Verify | done |
| 4. Fix | done. Every confirmed finding has a commit, except those under "Still open". Vere: 11 commits on its own `fix/swarm` |
| 5. Check | done, see "Checks on the final code" and "Speed after the fixes" |

## Still open

- **F24, low.** An encoder outlives a Vere that was killed, and writes on until the film ends. The driver would have to find its old children at the start.
- **F34, low.** A friend who opens a film of a ship with no films and no gateway waits for the timeout.
- **F40, medium.** Without the gateway an MKV is converted in full. The media driver would have to learn to copy streams. It is in KNOWN.md.
- **F9.** Changing between the two modes starts the library over. It is in KNOWN.md.
- **F52, withdrawn.** The fix shut out guests (gate m10), so it was taken back. A later round showed that the open watch could hear the answers for the owner (K3). Now such an answer is held back, and only one watch of a stranger stays.
- **F39, low.** A folder with a generic name can still become a title. A file such as "Blade Runner 2049 1080p" without its year still reads 2049 as the year.
- **F56, the rest of it.** A show whose episodes are all hidden by their rating has an empty poster.
- **U16, U38, U56.** A friend without a gateway is not told apart from one that does not answer. The music bar on a TV lets the page show through. U56 could not be shown.
- **Four small screen faults.** The preview of a share crops posters made by the gateway. On a TV the header covers the top of a show's poster after a move of the focus. The focus frame is cut off at the left in the Streams tab, and in the first row of "Choose a folder".
- **U14, U45, U54.** New features, listed for the owner and not built.

## Checks on the final code

On `2884897`, with the media Vere of the local branch `fix/swarm`. After it came one fix in the client (S8), one change of a test file and this document. The rows marked "last" ran again with them.

| Check | Result |
|---|---|
| Client tests | 517 passed, 10 skipped, last |
| Gateway tests | 495 of 495, last |
| Hoon tests | 213 of 213, on `2ef4400` (no Hoon changed since) |
| m1-local | 12 of 12 |
| m2-remote | 12 of 12 |
| m3-permissions | 18 of 18 |
| m4-tracks | 42 of 42 |
| m5-client | 33 of 33, last |
| m6-owner | 13 of 13 |
| m7-hard | 12 of 12 |
| m7-upgrade | 9 of 9 |
| m7-hour | 4 of 4, on `2f7ca61`. Memory stayed level, and the event logs grew by 0.5 and 0.8 MB in the hour |
| m8-readme | 10 of 10 |
| m9-music | 8 of 8 |
| m9-skip | 2 of 2 |
| m9-together | 12 of 12, and three more times on `2ef4400`. It failed once beside other heavy runs |
| m10-nogateway | 17 of 17, last |

The rounds of finders over the library, playback, client and the rest ended with two rounds in a row that found nothing above low. A small round over the last changes (compression, the glow, S8) found nothing. The Hoon agents had one such round. Their last round did not run, because a safeguard of the model stopped the finder.

## Speed before any fix

Made by `scripts/e2e/speed.mjs` with the real client, the real gateway and a fake ship. All times are in milliseconds. "Slow" is a CPU 4 times slower with a line of 1.6 Mbit/s and 150 ms, or 10 Mbit/s once a film plays. Other test work ran on the same machine, at a load of about 10 on 32 cores. The film columns are the first picture, then a near seek and a far one. "Jump" is the browser's layout shift score on the first load, where 0 is still.

| Titles | Screen | First cards | Paint | Library | Title page | Back | Search | Worst frame | >50 ms | Slowest tap | Jump | Copied start/near/far | Converted start/near/far |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 100 | laptop | 133 | 56 | 77 | 48 | 31 | 299 | 33 | 0 | 24 | 0.142 | 1868/58/1212 | 2997/52/1171 |
| 100 | laptop slow | 1571 | 920 | 686 | 54 | 70 | 565 | 17 | 0 | 24 | 0.048 | 3609/1923/2674 | 4724/2511/2924 |
| 100 | phone | 112 | 48 | 66 | 48 | 32 | 296 | 17 | 0 | 32 | 0 | 1432/62/1144 | 1781/57/948 |
| 100 | phone slow | 1591 | 924 | 683 | 54 | 71 | 608 | 17 | 0 | 32 | 0.08 | 2730/1031/1944 | 3849/1326/2097 |
| 100 | tv | 102 | 56 | 65 | 78 | 32 | 309 | 17 | 0 | 80 | 0.16 | 215/93/238 | 2645/95/1105 |
| 100 | tv slow | 1592 | 920 | 685 | 43 | 79 | 1089 | 17 | 0 | 32 | 0.054 | 2705/2177/2151 | 6841/5934/4681 |
| 5000 | laptop | 105 | 44 | 76 | 48 | 33 | 312 | 17 | 0 | 40 | 0.142 | 1758/64/1143 | 2447/70/1147 |
| 5000 | laptop slow | 1575 | 916 | 678 | 51 | 61 | 2951 | 17 | 0 | 24 | 0.048 | 3624/1885/2619 | 5524/2436/2952 |
| 5000 | phone | 102 | 40 | 86 | 49 | 32 | 328 | 17 | 0 | 32 | 0 | 1366/58/949 | 1783/50/818 |
| 5000 | phone slow | 1587 | 916 | 678 | 55 | 81 | 1585 | 17 | 0 | 32 | 0.08 | 2827/970/2051 | 4298/1339/2154 |
| 5000 | tv | 104 | 44 | 90 | 58 | 30 | 411 | 17 | 0 | 56 | 0.054 | 288/89/227 | 2923/61/1127 |
| 5000 | tv slow | 1625 | 920 | 687 | 55 | 82 | 4223 | 17 | 0 | 48 | 0.054 | 2733/2176/2165 | 7351/5978/4802 |
| 20000 | laptop | 96 | 44 | 103 | 47 | 34 | 331 | 17 | 0 | 32 | 0.142 | 1638/73/1203 | 2548/59/1081 |
| 20000 | laptop slow | 1586 | 924 | 690 | 54 | 69 | 3098 | 17 | 0 | 32 | 0.048 | 3612/2041/2737 | 5742/2586/3069 |
| 20000 | phone | 138 | 48 | 121 | 49 | 32 | 314 | 17 | 0 | 32 | 0 | 1549/69/985 | 2099/42/811 |
| 20000 | phone slow | 1574 | 920 | 677 | 54 | 82 | 2404 | 17 | 0 | 32 | 0.08 | 2763/993/2042 | 4308/1352/2159 |
| 20000 | tv | 94 | 44 | 112 | 49 | 34 | 332 | 67 | 2 | 72 | 0.054 | 384/44/253 | 7596/94/1137 |
| 20000 | tv slow | 1604 | 920 | 704 | 49 | 83 | 4429 | 33 | 0 | 64 | 0.054 | 2709/2143/2151 | 9174/5977/4783 |

What this says:

- The size of the library hardly matters. 20,000 titles feel like 100.
- Page changes, taps and scrolling meet the targets on a normal line. On the slow line, a library that was not opened before takes about 0.7 s.
- Home jumps while it loads.
- A film takes 1.4 to 3 s to start, and a far seek about 1.1 s.
- A search takes about 0.3 s, of which 0.25 s is a fixed wait for a pause in the typing. On the slow line it takes up to 4.4 s.

Without the gateway, on a real test ship with a few titles, measured by hand on a normal line: first cards 285 to 306, Films tab 30, All titles 280, title page 43, search about 450 after the last key.

| Film, no gateway | First picture | Seek near/far/back |
|---|---|---|
| direct | 724 | 454/456/346 |
| copied | 1221 | 292/745/30586 (S5) |
| converted | 1374 | 406/393/342 |
| direct, from a friend | 931 | |

## Speed after the fixes

The same runs on `4155ded`, with one or two other test runs on the machine.

| Titles | Screen | First cards | Paint | Library | Title page | Back | Search | Worst frame | >50 ms | Slowest tap | Jump | Copied start/near/far | Converted start/near/far |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 100 | laptop | 116 | 52 | 79 | 48 | 31 | 160 | 17 | 0 | 24 | 0.047 | 300/63/206 | 2180/61/1108 |
| 100 | laptop slow | 1097 | 576 | 291 | 66 | 85 | 305 | 17 | 0 | 24 | 0.047 | 2868/2170/2166 | 4690/2746/3193 |
| 100 | phone | 86 | 32 | 69 | 49 | 25 | 154 | 17 | 0 | 32 | 0 | 336/80/189 | 2132/57/1259 |
| 100 | phone slow | 1064 | 564 | 291 | 63 | 88 | 320 | 17 | 0 | 32 | 0.08 | 2879/2163/2181 | 3751/1317/2115 |
| 100 | tv | 91 | 44 | 65 | 58 | 40 | 160 | 17 | 0 | 56 | 0.052 | 289/73/222 | 2870/85/1178 |
| 100 | tv slow | 1097 | 572 | 290 | 70 | 97 | 311 | 17 | 0 | 48 | 0.053 | 2878/2140/2180 | 6765/6022/4781 |
| 5000 | laptop | 91 | 40 | 77 | 48 | 25 | 174 | 17 | 0 | 32 | 0.047 | 331/47/204 | 2197/54/1034 |
| 5000 | laptop slow | 1103 | 568 | 293 | 67 | 91 | 342 | 17 | 0 | 24 | 0.047 | 2892/2144/2133 | 4751/2650/3019 |
| 5000 | phone | 100 | 40 | 88 | 48 | 38 | 175 | 17 | 0 | 32 | 0 | 466/74/220 | 1801/60/878 |
| 5000 | phone slow | 1128 | 580 | 309 | 71 | 103 | 349 | 17 | 0 | 32 | 0.08 | 2890/2171/2148 | 4042/1430/2186 |
| 5000 | tv | 105 | 48 | 76 | 53 | 50 | 164 | 17 | 0 | 72 | 0.052 | 375/65/193 | 2502/78/1162 |
| 5000 | tv slow | 1096 | 564 | 302 | 78 | 92 | 336 | 17 | 0 | 56 | 0.053 | 2896/2162/2149 | 7019/6028/5224 |
| 20000 | laptop | 104 | 40 | 103 | 48 | 36 | 185 | 17 | 0 | 32 | 0.047 | 488/71/279 | 2682/90/1175 |
| 20000 | laptop slow | 1055 | 564 | 313 | 99 | 96 | 341 | 17 | 0 | 32 | 0.047 | 2874/2165/2148 | 4785/2641/3089 |
| 20000 | phone | 110 | 48 | 120 | 48 | 39 | 189 | 17 | 0 | 32 | 0 | 535/78/221 | 2018/40/980 |
| 20000 | phone slow | 1101 | 576 | 302 | 69 | 114 | 334 | 17 | 0 | 32 | 0.08 | 2948/2146/2133 | 3839/1521/2178 |
| 20000 | tv | 112 | 48 | 103 | 54 | 39 | 194 | 33 | 0 | 56 | 0.052 | 384/66/225 | 2605/75/1293 |
| 20000 | tv slow | 1104 | 576 | 289 | 63 | 96 | 333 | 17 | 0 | 56 | 0.053 | 2847/2145/2133 | 6748/6026/4812 |

Against the targets:

- **Taps within 100 ms: met.** The slowest took 72 ms.
- **Page changes within 300 ms: met on a normal line** (at most 120 ms). On the slow line a title page and Back take at most 114 ms. A library that was not opened before takes 289 to 313 ms there, of which 150 ms is the line itself. It took about 680 ms before.
- **No scroll frame over 50 ms: met.** The worst took 33 ms.
- **No layout jumps: not met on a first visit.** The very first visit of a browser to a Home with no backdrop moves once (0.05 to 0.08, on a laptop, a TV and a slow phone). Later visits do not move.
- **Search:** 0.15 to 0.19 s, and 0.31 to 0.35 s on the slow line. Before it was 0.3 to 0.4 s, and up to 4.4 s.
- **First load on the slow line:** cards after 1.1 s, before 1.6 s.
- **Films on a normal line:** a copied film starts in 0.3 to 0.5 s and a far seek takes 0.2 to 0.3 s. Before that was 1.4 to 1.9 s and about 1.1 s on a laptop and a phone. A converted film starts in 1.8 to 2.9 s, about as before.
- **Slower than before:** on the slow line, a near seek of a copied film on a phone takes 2.2 s and took 1.0 s. The phone now gets the film as it is and no longer a smaller converted one (S1).

Without the gateway, from gate m10-nogateway on `4155ded` with the fixed media Vere, in milliseconds. Before the fixes a quick second seek took 30,586 (S5).

| Film, no gateway | Seeks |
|---|---|
| direct | 237, 102, 185 |
| converted | 829, 253, 226 |
| four quick seeks in a converted film | 830, 622, 604, 560 |
| direct, from a friend | 342, 153 |

## Findings from the measurements

- **S1, high, reproduced.** The client sends the height of its screen as `caps.maxHeight` (`client/src/caps.ts`), and `decide` (`gateway/media/decide.js`) treats it as a hard limit. A laptop with a screen 900 or 768 pixels high makes the gateway re-encode every 1080p film that it could copy. That costs the owner's CPU, picture quality and time. With only the screen changed from 900 to 1080 pixels, at 100 titles, the first picture came after 391 ms instead of 1,868 ms and a far seek took 162 ms instead of 1,212 ms.
- **S2, medium.** A converted film takes 2 to 3 s to start, because the first segment is a whole 6 s and is served only once it is complete.
- **S3, medium.** Home jumps while it loads, with a layout shift of up to 0.16.
- **S4, low.** Search always waits 250 ms after the last key (`client/src/search.tsx`).
- **S5, high, reproduced.** Without the gateway, a second seek within about a second of the first freezes a copied or converted film for 30 s. The first seek takes 1.1 s, and the next two take 30.7 s and 30.8 s each time it is run. The cause is in the media driver (`pkg/vere/io/media.c`). A request for a piece that is not ready waits in a list, and every 100 ms each waiting request may point the encoder at its own piece. When the player gives up on a piece and asks for another, both stay in the list and kill each other's encoder until the older one times out.

- **S6, medium.** The gateway sent nothing compressed, so on a slow line a search in 5,000 titles took 3 s and the library page 0.7 s. Lists and the app now go out with gzip.
- **S7, medium.** The glow at the top of the page, which came with the new theme on `main`, was computed for the whole length of the page. On a TV screen the slowest tap went from 56 to over 100 ms with it, and a scroll had a frame of 83 ms. It is now painted in the top 26 rem only, and every pixel is the same. The test browser has no graphics card, so a real screen may have felt less of it.
- **S8, medium.** Posters of a result that had already left the page went on loading. They held the browser's six connections, so the next search waited for them. A TV on the slow line waited 2.5 s, and a TV with 5,000 titles 0.54 s even on a normal line. A picture now stops loading when its card leaves the page, and those searches take 0.35 and 0.17 s. The pictures come sooner too. On the slow line with 5,000 titles all posters in view showed after 2.6 to 4.0 s, and before after 7.4 to 10.3 s (three runs each). A low priority for posters was tried first and dropped, because it made two or three frames of a scroll take over 50 ms.
- **Accepted.** The first visit of a browser to a Home with no backdrop at all still moves by the height of the top bar, a score of 0.05 to 0.08. The page keeps room for the large picture, and it learns at that visit that there is none.

## Claims from the finders

Each claim was checked by an agent that did not make it, and the ones marked high by three. The severity is the checker's.

| Id | Verdict | Severity | Area | Claim |
|---|---|---|---|---|
| F13 | confirmed | high | library | Gateway-less scan deletes every film of a library when its folder lists as empty (unmounted drive), and ids are lost |
| F32 | confirmed | high | hoon-agents | kinora-web gives films random ids, so an emptied or unmounted library loses all watch history and edits |
| S5 | fixed | high | media-driver | A second seek within about a second of another seek freezes playback for 30 s (copied and converted films) |
| F1 | confirmed | medium | docs | README 'Update it' never rebuilds the ship's own app, so a no-gateway ship keeps the old web app |
| F6 | confirmed | medium | client | Profile list in the avatar menu and the profile picker is never refreshed after owner edits |
| F14 | confirmed | medium | library | Titles in kana, Indic and Thai scripts that differ only by a combining mark can get the same id and merge into one item |
| F15 | confirmed | medium | library | An album's id depends on the most common year tag, so adding one track can change every id in the album |
| F16 | confirmed | medium | library | A rescan asked for while the same library is scanning is joined to the running scan, so a folder added meanwhile is missed |
| F18 | confirmed | medium | media-driver | Linking identical bytes from a second path repoints the shared link, so deleting that copy breaks the film at the first path |
| F21 | confirmed | medium | two-modes | Scan lists the same folder twice, so one file becomes two films |
| F26 | confirmed | medium | two-modes | No-gateway scan follows folder symlinks with no loop check, so one link gives dozens of copies of every film |
| F27 | confirmed | medium | two-modes | Search in the no-gateway app is a plain ASCII substring match cut at 40 alphabetical hits, so short or accented titles are missed |
| F29 | confirmed | medium | library | A keyframe scan that times out or fails is saved as 'no keyframes' and never retried, so the film is transcoded for good |
| F37 | confirmed | medium | permissions | An unreadable NFO (EACCES/EPERM) silently drops a film's labels and rating, so a blocked-label film becomes visible |
| F40 | confirmed | medium | two-modes | Without the gateway every MKV, AVI and similar film is fully re-encoded with libx264, even when its codecs play as they are |
| F41 | confirmed | medium | playback | Interlaced H.264 is copied as it is, so the browser shows combing |
| F45 | confirmed | medium | media-driver | Vere refuses to start when a --media-dir folder is missing, such as an unmounted drive |
| F50 | confirmed | medium | permissions | Common Kodi rating text such as "Rated R for language" is stored as an unknown rating, so a profile that allows unrated titles can play R-rated films |
| F51 | confirmed | medium | permissions | An NFO with more than 50 <tag> entries silently loses the later ones, so a blocked label can be missing and the film shows |
| F56 | confirmed | medium | permissions | Show/season poster falls back to a frame of a hidden episode |
| F59 | confirmed | medium | hoon-agents | No-gateway Home page blocks the ship for tens of seconds at 20,000 films (a text-number parser runs inside sort comparators) |
| F60 | confirmed | medium | playback | HDR transcode tone-maps at full source size and scales afterwards, so 4K HDR films cannot keep up in real time |
| F62 | confirmed | medium | tests | Profile-change cache invalidation in the Mirror is unguarded: a narrowed profile keeps seeing films |
| F65 | confirmed | medium | tests | Pairing code expiry is not tested: an expired code can still be approved and polled |
| F68 | confirmed | medium | tests | Viewer side: art from a friend is not checked as JPEG or for overlap, and nothing tests it |
| F76 | confirmed | medium | tests | Event stream cleanup is unguarded: a leaked slot or listener passes the suite |
| F77 | confirmed | medium | tests | Room events to a profile that cannot see the film are unguarded |
| F78 | confirmed | medium | tests | Browse routes: the hidden-title filter is unguarded in 'Next up', in detail 'next', and in 'related' |
| F79 | confirmed | medium | tests | wire.js has no test of its own: pull length checks, idle timeout, revoke by sid, grant revoke call, blob expiry and lot limits are unguarded |
| F81 | confirmed | medium | tests | decide.js: audio-track, codec and container branches are unguarded; a wrong track or codec plays and the suite stays green |
| F82 | confirmed | medium | tests | Client capability report (caps.ts) is not asserted by any test |
| S1 | confirmed | medium | playback | A laptop screen lower than 1080 pixels makes the gateway re-encode every 1080p film it could copy |
| F2 | confirmed | low | docs | TESTING.md client test command fails on a fresh clone: it omits the mock media and the dist build |
| F3 | confirmed | low | docs | TESTING.md gate table omits several gate scripts and does not say which are run when |
| F4 | confirmed | low | docs | API.md section 7 does not list the thumbs.json route that %kinora-web answers |
| F5 | confirmed | low | gateway | Rate-limit refund after a successful PIN or login is lost whenever another try happens in between |
| F7 | confirmed | low | client | Search page keeps a stale error after the box is cleared |
| F9 | confirmed | low | two-modes | Switching between gateway and no-gateway leaves stale or duplicate libraries and loses history, lists and edits |
| F10 | confirmed | low | two-modes | A friend's music library shows as an empty tab in the no-gateway app, with no note that it needs the gateway |
| F11 | confirmed | low | docs | deploy.sh never installs the desk after a failed first run |
| F12 | confirmed | low | docs | README start-then-systemd and Remove steps ignore a second run and a leftover unit |
| F17 | confirmed | low | permissions | PIN with leading or trailing spaces is stored trimmed but checked untrimmed |
| F19 | confirmed | low | docs | Older gateway on a newer database crash-loops forever under the shipped unit |
| F22 | confirmed | low | two-modes | Sign out in the no-gateway app is a dead button with a misleading message |
| F23 | confirmed | low | client | Player decides Resume dialog from a cached, possibly old, item detail and never looks at the fresh one |
| F24 | confirmed | low | media-driver | ffmpeg encoders outlive a crashed or killed Vere and keep writing the whole film into the pier |
| F28 | confirmed | low | two-modes | No-gateway scan reads only 2,000 entries per folder, arbitrary ones, and the folder picker hides the cut |
| F30 | confirmed | low | hoon-agents | Every %edit and %library poke pushes the whole shelf to every friend |
| F31 | confirmed | low | hoon-agents | Each scanned film is a separate %items poke that costs O(catalog): a 20,000-film scan is quadratic |
| F33 | confirmed | low | hoon-agents | scan-end is quadratic in the number of vanished films |
| F34 | confirmed | low | hoon-agents | Asks that arrive while kinora-web has no films stay in serving forever and can lock a friend out |
| F35 | confirmed | low | client | Profile avatar shows a broken character when a profile name starts with an emoji |
| F36 | confirmed | low | library | Release names that mix spaces and dots lose their year and put it in the title |
| F38 | confirmed | low | permissions | A pairing token is lost when the first poll response does not arrive, leaving an orphan device and an 'expired' message |
| F39 | confirmed | low | two-modes | No-gateway scan titles only read "Name (YYYY)", so scene-named, generic-named and sample files become junk films |
| F42 | confirmed | low | playback | hls.js fatal-error counters never reset, so the third network drop in a session ends playback |
| F43 | confirmed | low | library | Library folders may be nested inside each other within one library, so the outer root's layout wins and files are probed twice |
| F44 | confirmed | low | library | A sidecar subtitle is also attached to any film whose name starts with the file's name plus a dot |
| F46 | confirmed | low | media-driver | A pier path that holds a printf sequence such as %d makes every HLS conversion fail |
| F47 | confirmed | low | media-driver | Files and folders with names that are not valid UTF-8 are dropped from folder listings without a word |
| F48 | confirmed | low | media-driver | A folder with more than 2000 entries is cut at a random subset, and the cap counts posters and subtitles |
| F49 | confirmed | low | two-modes | A gateway host starts a real encode for a no-gateway friend's play, which the friend then throws away |
| F52 | withdrawn | low | hoon-agents | Any ship can open subscriptions on kinora-web at no cost |
| F53 | confirmed | low | hoon-agents | Scan error blames the media driver when a Vere restart or driver failure cancelled the request |
| F55 | confirmed | low | playback | A direct play whose first file request fails shows a spinner for ever and no error |
| F57 | confirmed | low | media-driver | Two failed ffmpeg runs make a conversion token return 502 for every piece that is not on disk, for the rest of its life |
| F58 | confirmed | low | playback | A transcoded film over about 22 hours cannot start: the key-frame list overflows the command line |
| F61 | confirmed | low | playback | Open-GOP copy: a segment made by a seeking run lacks the leading frames, so the join with the previous segment loses frames |
| F63 | confirmed | low | tests | Host side: closing one stream of a friend closes all that friend's streams, and no test notices |
| F64 | confirmed | low | tests | Direct-play decision for 4:2:2 and 4:4:4 H.264, and for a client that has no H.264, is unguarded |
| F66 | confirmed | low | tests | The play route's height cap for a friend's film is untested |
| F67 | confirmed | low | tests | Retry deadline for a friend's film parts is untested: a part that keeps failing could be retried forever |
| F69 | confirmed | low | tests | Viewer side: stream failure and recovery paths are unguarded (reopen, keepalive, failed segment, up event, revoke by other ship) |
| F70 | confirmed | low | tests | Rooms: recovery from lost facts and a failed first read are unguarded |
| F73 | confirmed | low | tests | A film whose probe failed once is never retried: no test for it |
| F74 | confirmed | low | tests | Scan input limits and filters are unguarded: hidden files, huge pictures, error cap, future mtime, late subtitles |
| F80 | confirmed | low | tests | Playback tests are skipped without a word when ~/.cache/kinora-fixtures is missing, and the suite stays green |
| F83 | confirmed | low | tests | art.js: failure back-off and the non-square-pixel frame scaling are unguarded |
| F84 | confirmed | low | tests | check.js (the preflight) is mostly unguarded: warnings, exit code and Node version check can break unseen |
| F85 | confirmed | low | tests | Flaky client test: 'Back finds a title far down a long list' fails now and then, also on clean code |
| F8 | by design | low | two-modes | A gateway viewer opening a film from a no-gateway friend gets a misleading 'cannot play now' after a retry loop |
| F20 | by design | low | gateway | A device is created and its token handed over once, so a lost poll response leaves an unusable device |
| F25 | by design | low | media-driver | Any app on the ship can use the media driver, not only Kinora |
| F54 | by design | low | playback | A transcode or sound run that ends early on a short or unreadable file saves the cut segment as whole and keeps it |
| F71 | unproven | low | tests | Rooms route: timing and cleanup behaviour is unguarded (agent that never answers, nack, leave, caches, end limit) |
| F72 | duplicate | low | playback | Low-resolution screens get a full transcode of every 1080p film that would otherwise play as it is |
| F75 | refuted | low | tests | Walk guard against symlink loops may be untested (hangs when removed) |
| S2 | by design | low | playback | A converted film takes 2 to 3 s to start, because the first segment is a whole 6 s and is served only when complete |

From the second hunt, in the areas that still gave new claims:

| Id | Verdict | Severity | Area | Claim |
|---|---|---|---|---|
| G1 | by design | low | two-modes | No-gateway player has no subtitles at all and nothing says so |
| G2 | confirmed | medium | two-modes | Share dialog in no-gateway mode offers age, label and download limits that cannot work, and has no preview |
| G3 | confirmed | low | two-modes | Search page promises people and genres, but no-gateway search matches titles only |
| G4 | confirmed | low | two-modes | 'Watch together' invitations to a no-gateway friend are silently lost |
| G5 | confirmed | low | two-modes | No-gateway scan progress is meaningless: "N of M files" always shows M about N+1 and the bar sits near 100% for the whole scan |
| G6 | confirmed | low | two-modes | Sharing with a comet while "They may be a comet" is off fails with "Your ship refused that." in no-gateway mode, the gateway says why |
| G7 | confirmed | low | library | Art lookup by tag scans the whole art table, synchronously, on every picture request |
| G8 | confirmed | medium | library | An NFO that cannot be parsed (UTF-16, or over 256 KiB) silently counts as no NFO, so its rating and blocked labels are lost |
| G9 | by design | low | library | Embedded 'title' and 'comment' tags beat the file name and TMDB, so scene release names and encoder notes become title and summary |
| G10 | confirmed | low | library | clean() removes zero-width joiners and non-joiners, so titles in Persian and Indic scripts and emoji get spaces inside words |
| G11 | confirmed | low | library | Episode title is cut at a year-like word in the middle of it |
| G12 | confirmed | low | playback | Switching version keeps the audio (and burned subtitle) index of the previous file |
| G13 | confirmed | medium | two-modes | No-gateway app accepts a library on a folder that another library holds or sits inside, so every film is listed twice |
| G14 | confirmed | low | two-modes | Playlist limits and bad input give a bare 500 or 'Your ship refused that.' in no-gateway mode |
| G15 | confirmed | medium | library | A sidecar NFO or picture whose name is in another Unicode form than the video's is not found, so rating and blocked labels are lost |
| G16 | confirmed | low | playback | Playing progress reports at exactly 30 s are mostly skipped by the server, so the saved place is up to about 60 s old |
| G17 | confirmed | medium | library | Files and folders whose names are not valid UTF-8 are skipped; a file is dropped without any error |
| G18 | confirmed | medium | library | Episode numbers of 1,000 or more are not read, so long shows lose their numbers and land in the wrong season or in Specials |
| G19 | by design | low | two-modes | No-gateway scan keeps text after the year in the title, inside an extra pair of parentheses |
| G20 | confirmed | low | library | TMDB lookup for a title with no year takes the first same-titled result, so remakes get the wrong film's summary, cast and pictures |
| G21 | confirmed | low | tests | Second look at a friend's art answer is unguarded: removing it keeps the Hoon agent suite green |
| G22 | confirmed | low | two-modes | A no-gateway viewer opening a gateway friend's film makes the friend's gateway start a full transcode, only to be told 'needs the gateway' |
| G23 | confirmed | low | library | Sidecar subtitles named with a full language name or a region code get no language and show as 'Track N' |
| G24 | by design | low | library | An album with one 'feat.' track and no album-artist tag is filed under 'Various Artists' |
| G25 | confirmed | low | library | A title that starts with a bracket loses it: '[REC]²' becomes '²' and '[REC] (2007)' keeps its year in the title |
| G26 | confirmed | medium | tests | No-gateway app: the guard against cross-site POSTs (X-Kinora header) can be removed and the Hoon suite stays green |
| G27 | confirmed | medium | tests | No-gateway host side: height cap for a friend, the 'whole' check and revoke-of-one-friend are unguarded |
| G28 | confirmed | medium | tests | Mirror: dropping the cached playlists/Watch later on a `lists` fact is unguarded |
| G29 | confirmed | low | tests | Ship.poke: 'never send a poke again when the PUT may have arrived' is unguarded |
| G30 | confirmed | low | tests | Client player: the pagehide handler (last place and stream stop when the tab is closed) has no test |
| G31 | confirmed | low | tests | Agent: forgetting unanswered asks (ask-ttl) is unguarded, so `asking` can grow without limit |
| G32 | confirmed | medium | tests | Scan: a library with two folders deletes the films of a folder that vanished (unmounted drive); only the one-folder case is tested |
| G33 | confirmed | medium | tests | Pairing codes never expire: the 10-minute limit (PAIR_MS) is unguarded |
| G34 | confirmed | medium | tests | Host: the sweep that frees a friend's streams after 3 idle minutes is unguarded |
| G35 | confirmed | low | tests | Hostile friend data and caps: several size and range limits have no test |
| G36 | confirmed | medium | tests | Hidden show leaks into 'Recently added' if the show check is dropped, suite stays green |
| G37 | confirmed | medium | tests | Room events to profiles that may not see the film are unguarded |
| G38 | confirmed | medium | tests | Event stream limits and clean-up have no test: stream count, 64 cap, listener removal, removed device |
| G39 | confirmed | low | tests | Browse home and detail: continue-watching limits, related items and people limit unguarded |
| G40 | confirmed | low | tests | Art cache prune and the cool-down of a failed thumbnail are unguarded |

## Findings from using the app

Five people at three screen sizes, in both modes, and audits of the states, the keyboard, accessibility and motion. Each one was checked by an agent that did not make it. Still to fix unless a commit names the id.

| Id | Verdict | Severity | Finding |
|---|---|---|---|
| U1 | same as S5 | high | A second seek within about a second of another freezes playback for 30 s (copied and converted films) |
| U2 | confirmed | medium | Library, Movies, Shows and All titles headers count items as 'artists' |
| U7 | confirmed | medium | Folder picker nested in the Add-library sheet is clipped (title and buttons cut off) |
| U8 | confirmed | medium | Remove-folder button in library dialogs takes half the row and squeezes the path |
| U10 | confirmed | medium | Menus (genre filter, player Audio/Subtitles) run off the screen edge on a phone |
| U11 | confirmed | medium | Phone bottom bar and owner tab bar cut off items with no hint that they scroll |
| U12 | confirmed | medium | Search page does not take focus on arrival (laptop and TV), so typing goes nowhere |
| U13 | confirmed | medium | A share with nothing chosen can be saved and sends an empty invitation |
| U17 | confirmed | medium | Failed save in an owner dialog shows only a 4 s toast that covers the dialog's text |
| U23 | confirmed | medium | TV sign-in screen has no focus (Enter does nothing), and the pairing view drops focus and does not say where to approve |
| U24 | confirmed | medium | After a wrong PIN focus is lost and Back does not close the PIN pad |
| U25 | confirmed | medium | Down from Play on a show page skips the Seasons strip and lands on a cast member |
| U26 | confirmed | medium | Empty pages leave focus on BODY and swallow arrow keys on TV (Playlists, Watchlist, History) |
| U27 | confirmed | medium | OK/Enter never pauses on TV when focus is on the page |
| U28 | confirmed | medium | On TV Up from Pause goes to the Back arrow, not the seek bar; armed seek bar has no cue or time |
| U30 | confirmed | medium | Profile menu stays open when Tab moves focus out of it |
| U32 | confirmed | medium | No focus handling after route change, per-page titles or skip link |
| U34 | confirmed | medium | Search never tells a screen reader what it found and has no heading |
| U35 | confirmed | medium | Phone touch targets are too small: bottom tab bar (29 px), player controls (37x37 with 2 px gaps), detail links (22-32 px), owner tabs (38 px) |
| U3 | confirmed | low | Player error dialog offers a primary 'Try again' for failures that can never succeed |
| U4 | confirmed | low | A share that ends mid-film gives a wrong message, a long delay and a contradictory toast |
| U5 | confirmed | low | Setup path is hidden: empty Home gives the owner no way to add a library |
| U6 | confirmed | low | Friend with a pending invitation or an ended share sees a misleading empty Home |
| U9 | unproven | low | Dialogs sized with 100vh can sit under the mobile browser bar or keyboard |
| U14 | confirmed | low | Share form: no summary or end date before saving, and Preview only after the invitation is sent |
| U15 | confirmed | low | Share dialog offers 'Highest video quality' and 'Allow downloads', which break or do nothing without the gateway |
| U16 | confirmed | low | Friend with a gateway sees a host without one as normal, and every Play fails with 'The other ship cannot play this now.' |
| U18 | confirmed | low | Picking a profile gives no feedback on a slow network and can fire twice |
| U19 | confirmed | low | Late 'watch together' invitation pushes the whole page down |
| U20 | confirmed | low | Home skeleton always draws a hero that a backdrop-less Home does not have |
| U21 | confirmed | low | Opening an episode or season card without a backdrop shifts poster, title and buttons about 176 px |
| U22 | confirmed | low | Library page and direct-load title page skeletons do not match the final layout |
| U29 | confirmed | low | Subtitles collide with the control bar and sit 5 px from the bottom on TV |
| U31 | confirmed | low | Escape does not leave the player from the controls, and does nothing on the Resume dialog |
| U33 | confirmed | low | Card links announce the title twice and badges as bare numbers |
| U36 | by design | low | A child's PIN profile is bypassed by PIN-less Owner or Guest profiles on the same device, with no warning |
| U37 | confirmed | low | A child can sign out the device from the picker and menu with no confirmation |
| U38 | confirmed | low | Bottom tab bar is see-through; text ghosts through it |
| U39 | confirmed | low | Scan finishes without saying what it found; scan errors show raw ffprobe output; 'No scan running' shows while loading |
| U40 | confirmed | low | 'Streaming between ships' shows a red dot and 'Missing' on an ordinary Vere |
| U41 | confirmed | low | Sign-in opens on 'Pair this device' for the owner, and the owner code is unexplained |
| U42 | confirmed | low | Jargon: TMDB and gateway in Settings, and no path in the pairing text |
| U43 | by design | low | Paired device does not appear on the Devices list after 'Device paired' |
| U44 | confirmed | low | Devices all named 'This device', new profiles all the same blue, and 'Remove This device?' reads like a typo |
| U45 | confirmed | low | Folder picker starts at '/' with odd entries, no hidden folders and no typed path |
| U46 | confirmed | low | No way to play from the start when a resume point exists; Resume button is followed by a second Resume dialog; a rewatched 'Watched' film never offers Resume |
| U47 | confirmed | low | Phone player: crowded icon-only controls and an uneven wrapped second row |
| U48 | confirmed | low | Player icons give no label or current value (speed, quality, audio) and menus have no heading |
| U49 | confirmed | low | Tapping the video when controls are shown pauses the film |
| U50 | confirmed | low | Back (Escape) in the Up next card leaves the player instead of closing the card |
| U51 | confirmed | low | Back (Escape) in the Switch profile picker does nothing, and Escape after the PIN dialog refocuses the first profile |
| U52 | confirmed | low | TV player text and controls sit partly outside the TV-safe margin |
| U53 | confirmed | low | Profile menu 'TV layout' item can drop a remote user out of TV layout |
| U54 | by design | low | Ship names (~pel) show on a child's nav bar, cards and shelf titles; a friend's film page does not say whose it is |
| U55 | confirmed | low | Small ship name in the nav fails contrast (3.1:1) |
| U56 | unproven | low | Time and title text in the TV player can lose contrast on bright frames |
| U57 | confirmed | low | Text fields have a 1px accent border as the only focus indicator |
| U58 | confirmed | low | Menu items announced as radio buttons, and no Home/End or type-ahead |
| U59 | confirmed | low | Avatar initials are read in link names and have weak contrast |
| U60 | confirmed | low | 'Watch together' dialog opens with focus on Start |
| U61 | confirmed | low | Search does not find episodes by title; placeholder promises more than SHIP mode has |
| U62 | confirmed | low | Search and person pages show errors as plain text with no Try again |
| U63 | confirmed | low | New playlist is pre-named with the film's title |
| U64 | confirmed | low | Offline gateway is reported as 'The ship is not answering'; pairing that loses the network says nothing |
| U65 | refuted | low | Toasts ('Accepted', 'Share saved') stay on screen across page changes |
| U66 | confirmed | low | Reduced motion still animates profile avatar zoom and owner switches |
| U67 | confirmed | low | One save refetches the app twice (libraries, rooms, item, home) |
| U68 | confirmed | low | Avatar menu offers 'Switch profile' and 'Scan all now' in SHIP mode where they do nothing useful |
| U69 | by design | low | No hint why a title cannot be edited or two files stay two cards in SHIP mode |

## Found while merging

- **Menus of the player on a phone, medium, fixed in `d7d52a4`.** The theme and this branch each had a fix for the same fault, and together they moved the menus off the screen.
- **Messages over buttons, low, fixed in `87d0398`.**
- **Titles that differ only by a combining mark, medium, fixed in the merge `f0f251c`.** The search for duplicate titles that came with main dropped every such mark, so different Japanese or Thai titles of one year became one.
- G36, G37, G38 and G40 were already covered by tests written before the claim. G39 has its test in the commit that guards the limits of the home and related rows.

## Found in the last rounds, over the merged fixes

Finders read and ran the merged fixes together. Those marked `low` without a verdict were read and fixed by hand.

| Id | Verdict | Severity | Area | Claim |
|---|---|---|---|---|
| H1 | confirmed | low | agents | A Vere without the media driver now says 'the driver did not answer, try again', so the no-media explanation never shows |
| H2 | refuted | low | driver | Re-link now does realpath/stat of old target and media folders while holding pin.lock, so a hung mount can freeze the ship |
| H3 | confirmed | medium | gateway | Copy that falls back to transcode (no keyframes, or GOP over 20 s) is encoded at full source size, ignoring the screen height |
| H4 |  | low | driver | A kept link is judged by file size alone, so a changed old file keeps a broken link in place of a good copy |
| H5 | confirmed | low | pages | Fixed invitation banners cover the foot of every page, and a non-owner profile cannot hide them |
| H6 | confirmed | medium | player | Changing the version keeps the old file's text-subtitle number, so another language can show |
| H7 |  | low | player | A film that is gone shows 'Try again' as the primary button in the player's error dialog |
| H8 | confirmed | low | scan | Subtitle matching in subsFor is quadratic per folder and about 3.4 times slower than before |
| H9 |  | low | scan | Artists (and albums) that the id-keeping fix should separate stay merged after the upgrade, and the name flips |
| H10 |  | low | scan | Upgrade changes the ids of unnumbered episodes whose file name has a bare year |
| H11 |  | low | scan | Merged duplicate films keep the arbitrary alphabetical winner, so 'The Matrix' with two files is replaced by 'Matrix' from a scene name |
| H12 |  | low | gateway | Removing a device does not release its open HLS sessions or their transcode and friend-stream slots until the idle sweep |
| H13 | confirmed | medium | agents | Search ranking re-sorts an already sorted list, so a common query on a large catalog freezes the ship |
| H14 |  | low | pages | Share form: typing a stream limit above 100 (or 0) empties the field |
| H15 |  | low | pages | Shelf titles on Home have no wrap rule, so a long unbroken title widens the whole page on a phone |
| H16 | confirmed | high | player | A damaged video segment makes the player retry for ever (about 50 requests a second) and never show an error |
| H17 |  | low | player | Hotkeys do nothing with Caps Lock or Shift held (K, M, F, C, N, S, J, L, P) |
| H18 |  | low | player | The C key turns on a text subtitle while a burned-in image subtitle is on, so two subtitles show at once |
| H19 | confirmed | medium | scan | Merged season-folder shows keep a season name as title and take their id from the surviving season folder |
| H20 |  | low | scan | Sidecar subtitle language is lost for films whose name has a capital dotted I (Turkish names) |
| H21 |  | low | player | A short error on the first room beat drops the viewer out of the room for good |
| H22 | confirmed | medium | scan | A show library with a grouping folder (Kids/Bluey/Season 1/...) makes one show named after the grouping folder |
| H23 | confirmed | low | agents | Deleting a library is quadratic: one free per film, each scanning every remaining film (left behind when scan-end was fixed) |
| H24 | confirmed | low | agents | One unreadable folder or one non-text file name stops all pruning in the library, so deleted and renamed films stay for ever |
| K1 | confirmed | low | gateway | Sign-out and re-login remove the device but keep its streams and friend's slot |
| K2 | confirmed | low | pages | Stream limit field: a refused number silently turns into its last valid prefix when the form redraws |
| K3 | confirmed | high | agents | Any ship can subscribe to the response path of the owner's web requests and receive the answers |
| K4 | confirmed | medium | scan | A held old id moves to a new show when it sorts first (Kids/ folders): history, edits and shares go to the wrong title |
| K5 | confirmed | low | scan | Upgraded show keeps its season-folder id only while the first season folder exists |
| K6 | confirmed | medium | agents | A friend's shelf with equal titles (or equal parent and index) freezes the ship on every library list and show page |
| K7 | confirmed | medium | agents | GET /libraries is O(libraries x films), and a friend can pick both numbers |
| K8 | confirmed | low | gateway | A device removed while its stream is still opening keeps a live play session |
| K9 | confirmed | low | scan | A season folder that fits two shows gets the plain title and year of one of them, so two shows look the same |
| L1 | confirmed | low | gateway | A device that is removed before its stream opens still gets a stream |
| L2 | confirmed | low | gateway | The cache size takes an empty text as the default and true as 1 |
| L3 | confirmed | low | agents | Without the gateway, a friend's empty library stays as an empty tab |
| L4 | confirmed | low | scan | A checksum in a file name becomes the title of the episode |
| L5 | confirmed | low | scan | A film whose end is slow to read is left out with "timed out" |
| L6 | confirmed | low | client | After a choice in a menu of the player, the focus goes to the wrong button |
| L7 | confirmed | medium | client | A damaged part of a film loads again without end on a slow device, with no message (the rest of H16) |
| L8 | confirmed | medium | agents | A friend can choose years, genres or collections that make the library page take a minute without the gateway |
| L9 | confirmed | low | agents | A stranger can answer a request of the owner's with 401 or 404 by guessing its id |
| L10 | confirmed | low | gateway | The folder of a stream from a friend can stay behind when a part arrives as the stream ends |
| M1 | confirmed | low | screenshots | On a phone the full screen button stands at the left when it is alone on a second line |
| M2 | confirmed | low | screenshots | The search field shows two focus rings, one in the other |

The last round over the two agents did not run. A safeguard of the model stopped the finder, and nobody did its work in another way. The round before it found only L9, so this area has one round with nothing above low, and not two. Two other agents reviewed the newest commits for correctness.

Tests that failed only on a busy machine were each looked at. Two of them were real faults (L7 and L10). The others were waits that were too short or began too soon, and they are mended. One test failed once without a cause that was seen: the folder of an ended stream, in one of four full runs. It did not fail again in 53 more tries. The likely cause is the short wait for the other ship in these tests, which made a neighbouring test fail in the same way under load. That wait is now longer.
