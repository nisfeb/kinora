# Bug hunt

The state of the bug hunt on the branch `fix/swarm`, started 2026-12-30, so that the work can resume after a break.

| Phase | State |
|---|---|
| 1. Find | running |
| 2. UI and speed | speed measured, people and audits running |
| 3. Verify | not started |
| 4. Fix | not started |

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

## Findings from the measurements

- **S1, high, reproduced.** The client sends the height of its screen as `caps.maxHeight` (`client/src/caps.ts`), and `decide` (`gateway/media/decide.js`) treats it as a hard limit. A laptop with a screen 900 or 768 pixels high makes the gateway re-encode every 1080p film that it could copy. That costs the owner's CPU, picture quality and time. With only the screen changed from 900 to 1080 pixels, at 100 titles, the first picture came after 391 ms instead of 1,868 ms and a far seek took 162 ms instead of 1,212 ms.
- **S2, medium.** A converted film takes 2 to 3 s to start, because the first segment is a whole 6 s and is served only once it is complete.
- **S3, medium.** Home jumps while it loads, with a layout shift of up to 0.16.
- **S4, low.** Search always waits 250 ms after the last key (`client/src/search.tsx`).
