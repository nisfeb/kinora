# Testing Kinora

Run the fast suites on every change, and the gates before a milestone is called done. Everything uses films made by `fixtures/make.sh`, never real ones.

## Fast suites, no ship

```sh
VERE=<a vere binary> scripts/offline-tests.sh            # every Hoon suite
VERE=<a vere binary> scripts/policy-mutants.py 16        # breaks the policy one place at a time
VERE=<a vere binary> scripts/shape-check.sh              # what ships keep and send still has its old shape
scripts/gateway-tests.sh                                 # the gateway, with a fake ship and real ffmpeg
cd client && npm ci && npx tsc --noEmit && npm test     # the client, against a mock gateway. npm test also makes the mock media and builds the app
```

`scripts/gateway-tests.sh` needs the test films from `fixtures/make.sh`, and refuses to run without them. `KINORA_NO_FIXTURES=1` runs it anyway, and then five tests are skipped.

`scripts/offline-tests.sh desk/tests/app/kinora.hoon` runs one suite. `desk/tests/app/kinora-walk.hoon` changes a host at random and compares the shelf that a friend holds with a fresh one after every step. `scripts/shelf-walks.py 2000 5` runs it with 2000 seeds and at most five titles in a shelf, and 0 keeps the real limit. `scripts/shape-check.sh` compares the saved states and the nouns that go to friends with those of a commit, by default the last one before state 6. Every mutant that `policy-mutants.py` prints is a rule that no test guards, so add the test.

Put `scripts/capped` before anything that starts ffmpeg, node or a browser. It limits the command to 4 GB, so a runaway test dies alone. `CAP=8G` raises that.

## Speed

```sh
cd client && npx vite build && cd ..
scripts/capped node scripts/e2e/speed.mjs 5000 phone slow
```

This runs the real client on the real gateway, with an invented catalog on a fake ship, and prints the times as JSON. Run one at a time, on an idle machine. The first run makes two ten-minute clips in `~/.cache/kinora-speed`.

`node scripts/e2e/folders-speed.mjs dur` measures the agent itself on a test ship: one question about a title, and one change, with a granted folder of 5,000 titles. Put `desk/` on the ship first. It removes what it made.

## The test ships

The gates use two fake ships from [hoon-development](https://github.com/nisfeb/hoon-development), on the blob build of Vere with `--blob-wire`.

| | Host | Friend |
|---|---|---|
| Ship | `~fed` | `~pel` |
| HTTP | `http://localhost:8180` | `http://localhost:8181` |
| Gateway in the gates | port 8480 | port 8481 |
| Dojo | `tmux attach -t fleet`, window `fed` | window `pel` |

The fleet set is `kinora-pair`, with the kernel `blob`. The set `kinora` is one ship, `~dur` on port 8175, with an ordinary Vere. It is there to try the install steps on, and to show that home use needs no blob Vere: `scripts/deploy.sh dur`, then `node scripts/e2e/m1-local.mjs dur`.

```sh
F=<hoon-development>/fleet/fleet
export FLEET_WHO=<your session>
$F up kinora-pair            # start both
$F reset kinora-pair         # back to clean ships without Kinora
$F down kinora-pair
scripts/deploy.sh fed pel    # put desk/ on both, and wait until the agent runs
```

## Gates

Each gate starts its own gateways on the real ships, and drives a real browser where one is needed. Build the client first (`cd client && npx vite build`). Only one gate can run at a time.

| Script | Proves |
|---|---|
| `scripts/e2e/m1-local.mjs` | Sign in, scan, play and resume at home. With `dur` as its argument, the same on an ordinary Vere |
| `scripts/e2e/m2-remote.mjs` | Play from the other ship, with restarts, speed limits and revocation |
| `scripts/e2e/m3-permissions.mjs` | The same limits give the same answers in the browser, in the API and over raw Ames |
| `scripts/e2e/m4-tracks.mjs` | Every kind of file, audio track and subtitle, with sound and picture in step after a seek. About 25 minutes. `M4_ONLY` picks parts of it |
| `scripts/e2e/m5-client.mjs` | The client at phone, desktop and TV size. It saves screenshots, and you must look at them |
| `scripts/e2e/m6-owner.mjs` | The owner's tools, and that each takes effect on the friend's side |
| `scripts/e2e/m7-upgrade.mjs` | The state of every agent version in the git history loads in this one. Then a folder, a group and a folder grant can be made, and a second load changes nothing. It resets `~dur` before each version, so everything on it is lost. About 3 minutes before the last two checks were added |
| `scripts/e2e/m7-hard.mjs` | Killed ffmpeg, gateways and ships while a film plays, then junk sent to every route, to the agent and to the scanner. `M7_KILL=0` leaves out the kills |
| `scripts/e2e/m7-hour.mjs` | An hour of a friend's film in a browser, in real time. It watches the picture, the logs, memory, grants and caches |
| `scripts/e2e/m8-readme.mjs` | The README, followed word for word on fresh ships. Run `fleet reset kinora-pair` first, and deploy again afterwards, because the last step removes Kinora |
| `scripts/e2e/m9-music.mjs` | A music library, played at home and from the friend's ship. Every track has its own tone |
| `scripts/e2e/m9-skip.mjs` | The skip button, at home and for a friend's film |
| `scripts/e2e/m9-together.mjs` | Watching together across two ships, and how far apart the pictures are. About 12 minutes |
| `scripts/e2e/m10-nogateway.mjs` | No gateway: add a library, play, convert, seek, share, and watch from the other ship. About a minute. With `LONG=1` a film from the friend also stays open for 5 minutes |

The last one needs a Vere with the media driver. Name it in `~/.cache/kinora-e2e/vere.env` before the ships start, with `KINORA_VERE=<the binary>` and `KINORA_MEDIA=<the Movies fixtures>`. The gates `m1-local` and `m2-remote` were also run on that Vere.

Below the gates, `scripts/wire-check.py` and `scripts/pair-wire.py` test the blob wire without Kinora.

## Looking inside

The gateways of the gates log to `~/.cache/kinora-e2e/fed.log` and `pel.log`. `node gateway/check.js ~/.cache/kinora-e2e/fed.json` says what a gateway can reach. In a dojo, `:kinora +dbug` prints the agent's state.
