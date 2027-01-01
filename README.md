# Kinora

Kinora is a media server for Urbit. You keep films, shows and music on your own disk and play them in a browser on your computer, phone or TV. You can share a library with another ship, with an age limit if you like, and your friend watches from their own Kinora. The video goes straight from your ship to theirs. No company is in the middle, and there are no accounts besides your ships.

## What it does

- Scans folders of films, shows and music, and reads names, NFO files, music tags, artwork and subtitles.
- Plays in the browser. A file that the browser cannot play is converted while you watch.
- Remembers where you stopped, for each profile, and offers the next episode.
- Offers to skip the intro, the recap and the credits, when the file has chapters with such names. For shows without them the gateway finds the title sequence itself, in the background and on this machine only, by comparing the sound of the episodes of a season (switch it off in the settings).
- Has profiles for a household, with PINs and limits on age rating, libraries and labels.
- Shares libraries with other ships. Each share has its own limits: rating, picture height, number of streams, downloads and an end date.
- Saves a film or show that a friend shares into your own library, where the friend allows downloads.
- Plays music by artist and album, with a queue that keeps playing while you look around.
- Lets you watch a film together with friends on other ships, with one pause button for everybody.
- Downloads a film as one MP4 file, where the owner allows it.

## Two ways to run it

Kinora runs on an ordinary Vere or on the blob Vere. The install is the same, and the choice is only about other ships.

| | At home, on an ordinary Vere | Between ships, on the blob Vere |
|---|---|---|
| For | Your own films, shows and music, for your household | The same, and sharing with friends on their own ships |
| Vere | A released one. Tested with 4.6 | A build of the [`feat/blob-wire-stream`](https://github.com/nisfeb/urbit-vere/tree/feat/blob-wire-stream) branch, started with `--blob-wire`. No released Vere has it yet |
| Who needs it | Only you | You and every friend you share with. Each also runs a Kinora of their own |
| Library, conversion, subtitles, music, downloads | Yes | Yes |
| Profiles, age limits, PINs, paired phones and TVs | Yes | Yes |
| Watching together | On devices of your household | Also with friends on other ships |
| Sharing with a ship, and watching what a ship shares | No | Yes |
| How the video travels | From the gateway to your browser over HTTP | From ship to ship as short-lived pieces granted to your friend's ship, and then to their browser over HTTP |

A third way needs no gateway at all, but it does less. See "Run it without the gateway" below.

**Start with an ordinary Vere if you are not sure.** You can change to the blob Vere later, and your library, profiles and history stay.

If a friend has no blob Vere, you can still make a profile for them on your Kinora and pair their device with it. They then watch from your Kinora, so they must be able to reach it. See "Use it away from home".

### Get the blob Vere

It is a draft, open for review as [urbit/vere#1325](https://github.com/urbit/vere/pull/1325). Kinora was built and tested against commit `7d72c338f9`. Building it needs Zig 0.15.2. The branch's `INSTALL.md` says more.

```sh
git clone -b feat/blob-wire-stream https://github.com/nisfeb/urbit-vere.git
cd urbit-vere
git checkout 7d72c338f9
zig build -Doptimize=ReleaseFast
```

The program is then `zig-out/<your platform>/urbit`. To change a ship over:

1. Stop the ship, and back up its folder while it is stopped.
2. Start it with the new program and `--blob-wire`, next to the options you always use.
3. Run the check from step 4 of the install. It should say "The ship can stream to and from other ships."

The way back is not certain. The blob Vere may store large data outside the event log, and once it has, an ordinary Vere refuses to start that ship. Do not go back to the backup after the ship has talked to others either, because running an old copy of a ship breaks its connections. If you only want to try the blob Vere, use a comet or a moon.

### Run it without the gateway

The ship can do the whole job by itself. A second agent in the same desk, `%kinora-web`, serves the app at `http://<your ship>/apps/kinora`. A media driver inside Vere reads your folders and runs ffmpeg. There is no Node program, no config file and no second port, and you sign in with your ship's own login page.

It needs a Vere with a media driver. That is the [`media-appliance` branch of nisfeb/urbit-vere](https://github.com/nisfeb/urbit-vere/tree/media-appliance), which holds the blob Vere and the driver. Its README says how to install ffmpeg, build it and move a ship to it.

**Try it on a comet or a moon first.** So far it has only been tested on fake ships on one machine, with generated clips. Two real ships on different networks are untested. See [Known problems](docs/KNOWN.md).

The limits that matter most:

- It plays films only. Shows and music need the gateway.
- Only the owner of the ship can use it. There are no profiles for a household.
- There is no artwork and there are no subtitles.
- A film in a container other than MP4 or WebM, such as MKV, is converted in full on the CPU of the ship. The gateway copies the streams instead.
- A friend's film plays only if your browser can play the file as it is.
- You and your friend must both run without the gateway, or both with it.
- A ship that switches between the two starts over: history, lists and edits are lost, and the old libraries must be removed by hand.

The whole comparison:

| | With the gateway | Without it |
|---|---|---|
| Films, with conversion while you watch, choice of audio track, resume, playlists, search | Yes | Yes |
| Share films with a ship, with limits on rating, library, label, streams and end date | Yes | Yes |
| Watch a friend's film that your browser can play as it is | Yes | Yes |
| Watch a friend's film that needs conversion, or a share with a height limit | Yes | No |
| Shows, music, artwork, NFO files, TMDB, editing details | Yes | No |
| Subtitles, chapters, skipping, downloads, watching together | Yes | No |
| Profiles for a household, paired phones and TVs | Yes | No. Only the owner of the ship can use it |
| Scans | By themselves, and when you ask | Only when you ask |

What is not there is left out of the app, or says so.

To set it up:

1. Build the ship's app before you copy the desk: `cd client && npm ci && npm run build:ship && cd ..`. It goes into `desk/web`.
2. Install the desk as in step 1 of the install below, and skip the other steps.
3. Install ffmpeg and build that Vere, following [its README](https://github.com/nisfeb/urbit-vere/blob/media-appliance/README.md). ffmpeg must be version 5 or newer and have `libx264`. Ubuntu 22.04's package is too old, and Fedora's `ffmpeg-free` has no `libx264`.
4. Start the ship with that Vere and `--blob-wire --media-dir <folder>`. Give `--media-dir` once for each folder. The ship can read films only inside these folders.
5. Open `/apps/kinora` on your ship, and add a library in the owner area.

Every program on your ship can ask the media driver to read a film in those folders, so name only folders that hold media.

Use one way at a time on a ship. To change over, remove your libraries, change, and add them again. Watch history and edits belong to a library's titles, so they start over.

### What goes into your ship

Your media stays where it is, in both ways. Kinora reads the files in your folders and never copies a library into the ship or writes to those folders. The ship holds titles, descriptions, profiles, shares and history.

- **On an ordinary Vere** no video goes through the ship at all. In a test, scanning 10 titles and playing seven of them for a few seconds each added 45 KB to the event log.
- **Without the gateway** the blob store holds a link to each film and no copy of it. Pieces of a converted film lie in a temporary folder while you watch. Each request of the app is a small event in the ship's log. In a test, a scan of ten files and about a minute of playing on two ships added 61 KB to one event log and 41 KB to the other.
- **On the blob Vere** the pieces of video for a friend lie in the ship's blob store, which is outside the event log, and are cleared a few minutes after their last use. In a test, an hour of watching between two ships added 0.53 MB to one event log and 0.70 MB to the other.

How much a very large collection adds has not been measured. Prepared video is kept in Kinora's own data folder, up to 20 GiB, and you can change that in the settings. The folder `custom` inside it holds the posters and backdrops that you upload or choose. Back that folder up, because nothing else can make them again.

## What you need

| | |
|---|---|
| A ship | A planet is best. A comet or a moon works too. |
| Vere | An ordinary one for your own films, or the blob Vere to share and to watch from other ships. See "Two ways to run it". Without the gateway, the `media-appliance` Vere. |
| A computer beside the ship | Linux, with Node 26 or newer and ffmpeg. Without the gateway you need Node only to build the app. |
| Disk space | Up to 20 GiB for prepared video. You can change that in the settings. Photo libraries add small copies of every picture, and up to 2 GiB of larger ones. |
| For photos | libvips (the `vips` and `vipsheader` programs, with HEIF support for phone pictures) and, for search by what is in a picture, Python 3. Both are optional, and a photo library stays empty without libvips. |

Use a machine that nobody else has an account on, or keep the ship's web port closed to them. The gateway holds a session of your ship.

## Install

Get this repository first, with `git clone https://github.com/nisfeb/kinora.git ~/kinora`.

These steps are for everybody, whether you share films or only watch a friend's.

1. **Install the desk.** In the ship's dojo:

   ```
   |merge %kinora our %base
   |mount %kinora
   ```

   Wait until the folder `<pier>/kinora` is there and complete, which takes a few seconds. Then go to the folder that holds this README. Copy the desk in from a shell, where `<pier>` is your ship's folder:

   ```sh
   rsync -a --delete --exclude tests desk/ <pier>/kinora/
   ```

   And in the dojo again:

   ```
   |commit %kinora
   |install our %kinora
   ```

2. **Build the client.**

   ```sh
   cd client && npm ci && npm run build && cd ..
   ```

3. **Write the config.** Copy the example and set `ship` to the address of your ship's web page on this machine.

   ```sh
   cp install/config.example.json ~/.config/kinora.json
   chmod 600 ~/.config/kinora.json
   ```

   | Field | What |
   |---|---|
   | `ship` | Where the ship answers, for example `http://127.0.0.1:8080` |
   | `port`, `host` | Where Kinora answers. `0.0.0.0` is every network this machine is on, `127.0.0.1` is this machine only |
   | `hosts` | Names you reach Kinora by, if they are public ones such as `films.example.com` |
   | `data` | Where Kinora keeps its database, artwork and prepared video |
   | `saveDir` | Where titles that you save from friends go. Leave it out for `saved` inside `data`. With the systemd unit, add another folder to `ReadWritePaths` too |
   | `scanMinutes` | Minutes between scans. 0 means only when you ask |
   | `trustProxy` | `true` only if Kinora is behind a proxy that sets `X-Forwarded-For` |
   | `tmdbKey` | Your own key for The Movie Database (TMDB). Leave it empty to send nothing to anybody. With a key, switch the lookup on in the settings |

4. **Check it.** This changes nothing and names what is missing:

   ```sh
   node gateway/check.js ~/.config/kinora.json
   ```

5. **Start it.** To try it out:

   ```sh
   node gateway/main.js ~/.config/kinora.json
   ```

   To keep it running, stop the one that you started by hand (Ctrl-C), and then read `install/kinora.service`. It is a systemd user unit, and it expects this folder at `~/kinora`. Two copies cannot share the port, so a second one fails and starts again every 3 seconds.

6. **Sign in.** Open `http://localhost:8480`, choose "I am the owner" and enter your ship's `+code`, which the dojo prints when you type `+code`. Run the check from step 4 again. It can now see the agent and the wire.

## Add your films and music

Open the owner area and press "Add a library". Choose films, shows or music, then the folder that you already have. Nothing is copied or moved. Names like these are read best:

```
Movies/Harbor Lights (2001)/Harbor Lights (2001).mkv
TV/Low Harbor/Season 01/Low Harbor - S01E02 - Title.mkv
Music/The Lamplighters/First Light (2011)/03 - Harbor Song.flac
```

A series inside a film library is still a show with seasons, when its files have `S01E02` in their names. It is listed in that library, next to the films, and follows the permissions of that library. The show and its seasons take the ratings and labels that all their episodes share, also those that you set by hand, a few seconds after you save them. A rating in the `tvshow.nfo` of such a series never opens an unrated episode to anyone, and a label there counts only when all episodes have it. When the episodes differ so much that no such limits are safe, they stay separate films. If the show has a rating or label of its own then, the series is hidden from everyone else. You still find it and can edit it, but it does not play until its episodes agree again.

For music the tags inside the file come first, and the folder names fill in what the tags do not say.

The folder is read as soon as you add it, and again every `scanMinutes`.

A library can have up to 20 folders, and two libraries cannot cover the same folder. The folder itself may be a symlink. Links inside it are followed as long as they stay inside it. A link that leads out of the folder is not followed and shows up as a scan error, so add the place it points to as a second folder.

You can move files as you like. But a film or show is known by the title and year in its names, so if you change those, it becomes a new title with no history, edits or shares of its own.

A film with no known rating is hidden from every profile and friend that has an age limit, until you set its rating or allow unrated items.

## Add your photos

Open the owner area, choose "Photos" and add a library. Pick the folders, say who may see it and whether the screensaver may show it. Nothing is copied or moved, and Kinora never writes in a photo folder. The pictures are read once, and small copies are made in Kinora's data folder. A film library can cover the same folder.

You can let a profile see all of a library or only its good ones. A phone upload folder holds screenshots, receipts and labels, and the good ones are a guess that you can correct picture by picture.

Install libvips first. On Debian or Ubuntu that is `sudo apt install libvips-tools libheif1`, on Arch `sudo pacman -S libvips libheif`. To search by what is in a picture ("a dog on a beach") and to sort the good pictures from the rest, run `scripts/photo-ai.sh <data folder>`. It makes a Python environment with pinned versions of four libraries, and downloads the model SigLIP 2 (about 700 MB) from Hugging Face at a fixed revision, and checks each file against its SHA-256. Nothing else goes online. Without it, photos are found by name, album and date, and the good ones are guessed from the camera's file names and EXIF. The model needs about 1.1 GB of memory while it works, and it ends itself after five idle minutes.

## Share with a friend

This needs the blob Vere on both ships.

1. In the owner area, open Sharing and press "Share with a ship". Enter your friend's ship name.
2. Choose the libraries and the limits, and save. If your friend's ship is a comet, also turn on "They may be a comet". The Preview button then shows what that friend sees.
3. Your friend gets an invitation in their Kinora.

You can change or end a share at any time. When you end it, what is playing stops within half a minute.

## Watch what a friend shares

1. Install Kinora as above. You do not need any films of your own, but you do need the blob Vere, started with `--blob-wire`.
2. Tell your friend your ship's name.
3. Accept the invitation in the owner area, under Sharing. Their libraries then appear beside yours.

The limits that you set on your own profiles also hold for your friend's films.

If the share allows downloads, the page of a friend's film, episode, season or show has a button "Save to my library" for you as the owner. Kinora then copies it, one title at a time, and it becomes a title of your own. The Sharing page shows how far it is, and it goes on by itself after a restart or when your friend's ship was away. The files go in `saved` inside the data folder, and saving stops when the disk has less than 5 GB left. A saved title follows the limits of the library that it is in, and it is part of what you share from that library.

## Watch together

Open a film and press "Watch together". With friends on other ships this needs the blob Vere on all of them. Choose the friends to invite, and whether everybody may pause and seek or only you. Your friend sees an invitation in Kinora and presses "Join". Everybody then sees the same moment of the film. When somebody's picture stops, the film waits up to 15 seconds for them.

Everybody plays the film with their own right to it. A friend who may not see the film learns that you invited them to one, but not which. Your friend needs a Kinora that has "Watch together" too.

## Phones, TVs and children

First add a profile in the owner area, under Profiles, with the limits you want. Then open Kinora's address on the device and choose "Pair this device". It shows a code of six letters and digits. In the owner area, open Devices, press "Pair a device", enter that code and pick the profiles that the device may use. A device that you pair this way can never open the owner area, so it is the right way to set up a child's tablet or a shared TV. Do not sign in with the `+code` there.

Every smart TV with a browser can open the address. For an Android TV there is also a small app in the `tv` folder, which shows the same pages in full screen. Build it with `tv/build.sh`, which needs the Android SDK (build-tools 35.0.0 and platform 35) and JDK 17 or newer. Then install it with `adb install tv/build/kinora-tv.apk`. At the first start it asks for the address of your Kinora. The Menu key opens that screen again, and so does holding Back. The app is new. Playback in it has not been tried on a real TV yet.

## Use it away from home

Put Kinora behind a proxy with HTTPS, add the name to `hosts`, and set `trustProxy` to `true`. The proxy must pass on the name that the browser asked for, or signing in fails with "This request came from another site". In nginx that is `proxy_set_header Host $http_host;`, with `proxy_set_header X-Forwarded-Proto $scheme;` and `proxy_set_header X-Forwarded-For $remote_addr;` next to it. Never put Kinora on the open internet over plain HTTP. A VPN into your home network is simpler and safer.

## Update it

Your library, shares and watch history stay. Do these from the folder of this repository, after you fetched the new version.

1. Without a gateway, build the ship's app first: `cd client && npm ci && npm run build:ship && cd ..`. Then skip step 3. With a gateway, skip this step.
2. Copy the desk to the ship again and commit it, as in step 1 of the install: `rsync -a --delete --exclude tests desk/ <pier>/kinora/`, then `|commit %kinora` in the dojo.
3. With a gateway, build the client: `cd client && npm ci && npm run build && cd ..`. Then restart the gateway: `systemctl --user restart kinora`, or stop it and start it by hand.

Do the steps that fit your way each time. The gateway brings its database up to date when it starts, and an older gateway refuses a newer database. It then stops, and the log says "was made by a newer kinora". Update the checkout and start it again.

## Remove it

Stop the gateway. If you use the systemd unit, run `systemctl --user disable --now kinora` and delete `~/.config/systemd/user/kinora.service`. Run `|uninstall %kinora` in the dojo, and delete the data folder. Titles that you saved from friends are in `saved` inside the data folder, so move them first if you want to keep them. Kinora never writes to your media folders.

## When something is wrong

Run `node gateway/check.js ~/.config/kinora.json` first. The status page in the owner area shows the same things while Kinora runs. If sharing does not work, look at what the check says about the wire. "The ship does not run the blob Vere" and "The ship runs without --blob-wire" are fine at home and mean that nothing goes to or comes from other ships. The gateway writes its log to the terminal or, with systemd, to `journalctl --user -u kinora`.

## For developers

| Path | What |
|---|---|
| `desk/` | The `%kinora` agent, which makes every decision about who may see what |
| `desk/app/kinora-web.hoon` | The agent that takes the gateway's place, if you run without one |
| `gateway/` | The program beside the ship: scans, ffmpeg, the blob store, the web server |
| `client/` | The web client |
| `docs/DESIGN.md`, `docs/API.md` | How it works, and the contracts between the parts |
| `docs/KNOWN.md` | Known problems, and what was not tested |
| `TESTING.md` | How to run the tests |

## License

[PolyForm Noncommercial License 1.0.0](LICENSE.md). The source is open to read, and you may use, change and share it for any noncommercial purpose. A few files from other projects keep their own licences, MIT for code and the SIL Open Font License for the fonts. They are listed in [THIRD-PARTY.md](THIRD-PARTY.md).
