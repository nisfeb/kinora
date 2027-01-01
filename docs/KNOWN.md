# Known problems

## Not tested

- The real internet. Watching between ships was only tested with both ships on one machine, so real latency, packet loss, NAT and slow uplinks are unknown. A comet on a real wire is untested too.
- Real films. Only generated clips were played, the longest 22 minutes. Real Blu-ray, DVD and broadcast files are untested, and so is how HDR looks.
- Very large collections in real use, and media on network mounts.
- Safari, iPhones, Firefox and real TVs. The tests run in Chromium.

## Without the gateway

- Only films. The app leaves out most buttons that need the gateway. The rest say so when you press them.
- There are no pictures yet, only titles.
- Two files of one film are two titles, such as "Harbor Lights (720p)" and "Harbor Lights (1080p)".
- The scan reads at most 2,000 entries of one folder, in no set order. A flat folder with more is cut, the scan says so, and the folder picker shows `more`. Split such a library into folders. Names that are not text are left out, and the scan says how many.
- Titles follow the usual Plex layout. Scene names with dots give a title and a year. A file called `movie.mkv` takes the name of its folder, and files that end in `-sample` or `-trailer` are not films. The gateway reads more kinds of names.
- A friend's film that needs conversion does not play, and neither does one from a friend who uses the gateway.
- A film in a container other than MP4 or WebM, such as MKV, is converted in full on the CPU of the ship, even when its picture and sound would play as they are. The media driver cannot copy streams yet. Only the gateway does that.
- A ship that goes from the gateway to this mode, or back, starts over. The films get new ids, so history, lists and edits of the old ones are lost. A library of the other mode stays in the list with its titles, and those do not play. Remove it by hand.
- After a restart of Vere an open player must be opened again.
- An open page does not hear about changes. It asks again when you come back to its tab.
- Each list reads the whole catalog again. That is untested with large collections, and so is what a long evening adds to the event log.
- Tested with generated clips on two ships on one machine, like the rest.

## Known

- Photos: bmp files are not read. libvips here has no safe loader for them. Camera raw files are read by libraw, which libvips treats as untrusted, so they are let through only when they begin like a camera file. A crafted raw file could still harm libraw.
- Photos: a picture that fails is marked and not tried again until its file changes or the owner starts a scan. The timed scan tries again only those that failed from a timeout or a read error. The owner sees the number, and the messages are kept for the current scan only.
- Photos: EXIF has no time zone, so a date is read as UTC and shown as UTC. A picture with no EXIF and no date in its name takes the modified time of the file.
- Photos: a share that stops answering inside a folder read can hold the scan. Stopping the gateway waits at most 5 seconds for it. Rows of what cannot be reached are kept, never deleted.
- Photos: if the gateway is killed while a library is being removed, some small copies stay in the data folder and are not swept.
- Photos: the good ones are a guess. The AI compares each picture with three fixed lists of descriptions, and a second model looks for nudity alone. Both cuts are strict and were set on a few hundred phone pictures, so about half of the ordinary ones are left out too. How many unfit pictures get through was not measured on real ones, and it is not promised to be none. The owner can look through the good ones and leave any out.
- Photos: a library of 50,000 pictures answers a list in 25 to 90 ms, and the longest the event loop is held is about 120 ms (a page 30,000 pictures deep across several libraries, which sorts them all). A search over 50,000 pictures takes about 0.35 s and holds the loop for about 20 ms at a time.
- Photos: the gateway reads one picture at a time and only while nothing plays and no media scan runs. A first read of 7,000 large pictures from a network share takes a long time.

- Two gateways on one ship are not supported: both get every request of a friend, and one that does not have the film can answer first.
- A PIN can be tried 5 times per device in 15 minutes, about 480 times a day. A PIN of 4 digits is weak against someone who keeps at it for weeks. Use 6 or more characters where that matters.
- A friend's file that holds two episodes marks only the one that was played as seen. The viewer does not know that the two are one file.
- When two ships share with each other and one of the shares ends, both also leave the rooms that they were in together, even if the film of the room is still shared. They can be invited again.
- Blocked or allowed labels cost the ship about 0.8 s for 20,000 films with three labels each, every time a list for a profile or a friend is made anew.
- A film, show or album is known by the title and year in its names. Another title or year there makes a new item, so its history, edits and a share of only that title start over.
- A label compares without regard to case for plain letters only. "É" and "é" are two labels.
- A seek that comes while the player opens or reopens a stream is ignored. The film goes on from where it was.
- TMDB was only tested against a local fake server, since the authors used no key. Its terms also ask for its logo in the app, less prominent than Kinora's own. Only the text notice is there (settings page). Episodes that are named by date get no episode data. The terms do not say whether friends may see fetched data.
- Online subtitles were only tested against a local fake server. Nobody has checked the terms or the API reference of OpenSubtitles.com for this yet, so a search or a download may fail there. Nothing is asked of it until the owner sets `openSubtitlesKey`. Read its terms before you set one. What the code assumes is listed at the top of `gateway/opensubtitles.js`.
- The owner is not told when a friend's ship refuses an invitation because too many are waiting there. The share looks sent.
- An upgrade that changes how ratings are judged does not send shelves again. A friend sees the old list until something in the library changes. Every play is still judged by the new rules.
- Suspected and not proved: two streams that start at the same instant can both pass the limit of the gateway. When a viewer's disk is full, the slot on the host stays taken for about 3 minutes. A stranger who can reach the pairing page can use up the shared limit on pairing tries.
- A lower limit on streams at once does not end streams that are already open. It counts from the next one.
- A gateway that is killed leaves its old channel on the ship. The ship drops it after 50 unread events or 12 hours. While the gateway stays down, friends wait 15 seconds for "offline" instead of hearing it at once.
- If the ship drops the gateway's channel in the few milliseconds before the gateway confirms an event, the confirmation makes a new, empty channel. The gateway then gets no news until it is restarted. Eyre keeps a channel for as long as its stream is open, so this has only been seen with the fake ship of the tests.
- A share is cut at 32 MiB as the ship stores it, which is about 40,000 films with full descriptions. The owner is told about the limit of 50,000 titles, but not about this one. Measured on 2026-12-29: the ship hands over a catalog of 50,000 films in 5.1 s, and the gateway waits 15 s.
- A film in parts (cd1, cd2) is one film with two versions. Its parts do not play one after the other.
- Copies whose names differ a little become one title: one of them has no year, an apostrophe or "The" is missing, or a show has a folder for each season. Running times must agree, so a remake stays apart. Two different films with one name and nearly one length can still become one when only one of them has its year. A copy with another title ("Se7en" and "Seven", or a title in another language) stays a title of its own. The gateway does this, and `%kinora-web` does not.
- When two titles become one, the history, edits, shares and blocks of the title that goes away do not move to the one that stays.
- Films without a year that share a folder such as `Saga (1999)` are told apart by title. A copy whose name says nothing about the film becomes a film of its own there. Files in a folder called `Trailers`, `Extras` or `Other` are never films.
- Encoding on a graphics card (NVENC and VAAPI) is untested. Everything was tested with libx264.
- Rooms: several invited ships that take turns can still hold a room for longer than 15 s, since the allowance is per ship. The starter can end the room.
- Rooms: a gap between 0.15 and 2 s is closed at 5% speed, so it can take up to 40 s. Two tabs of one browser share one seat. Going with Back from one room to another of the same film stays in the first. On Safari a paused room may start with a short sound.
- Rooms: a right to a film that ends by time alone is noticed at the next event.
- Rooms: an invited ship gets the id of a title without a check that it may see it.
- `scripts/e2e` prints only the first line of an error.
- A file whose keyframe scan times out or fails is played by transcoding, and its keyframes are read again at each scan until they work.
- Two overlapping opens in the player are handled but have no test.
- A friend without a stream limit can take both transcode slots. The owner can set a stream limit.
- A friend that watches its shelf again and again makes the host rebuild it each time.
- A file that is cut short may leave one short segment in the cache of a transcode. A copy is strict.
- A viewer gateway that is killed holds its streams on the host for up to two minutes.
- The Android TV app was only seen on an emulator without hardware acceleration. It installs, starts, asks for the address and explains a wrong one. The emulator then fell over by itself, three times. Pairing, playing and the Back key inside the app are untested. The pages it shows pass the TV tests in Chromium.

Smaller things. Some are choices, and not all of them were reproduced.

- Sign-in: a stranger can use up the limit on `/api/pair` for everyone. Behind a proxy without `trustProxy`, all visitors share one limit on sign-in tries. With `trustProxy`, someone who reaches the gateway directly can write their own `X-Forwarded-For`.
- Profiles: a download that is running keeps the permission of the profile that started it. News of libraries and ended rooms reaches every profile's pages, though not what is in them. The gateway may keep a list of visible films for up to 60 s after a share's end date, and grants for up to 2 minutes after a share is narrowed. `POST /api/admin/profiles` takes an id such as `-x`, and that profile sees nothing. The client never sends one.
- Library: splitting a library or moving a film gives new ids. Titles with accents get new ids once, at the first scan after an update from a version before accents were normalised. Episode files named in another language than their folder go to Specials. Two files for one episode can give the title "copy". An edit cannot empty a rating or a year, and every edit fixes the sort name. Two songs with one track number can trade ids. Subtitles in UTF-16 without a mark, or in cp1251, are not readable.
- When the owner hides the last visible episode of a show in a film library, the show is hidden when the gateway has sent it again, normally after a few seconds. If the gateway stops in that time and the disk of the library is away at the next start, the name and the picture of the show stay in the list until the disk is back. The episode itself is hidden at once.
- An episode file that is renamed or moved several times can in rare cases get a new id. What was watched and edited is then lost for it, but its limits stay.
- A film or episode that is renamed, when the owner gave the old one labels or a rating of its own and the nfo file of the new name has a label or a rating that those would replace, is not told as a move. The new title then starts without the history, the edits and a pick by hand of the old one. What hid the old file still hides the new one, and the label or rating of the nfo stays. A rename without such an edit of the owner keeps everything, also in a hidden or limited show.
- When an old film of several episodes becomes a series, one episode keeps the id of the film and the owner's edits on it, and the others keep the limits that the owner had set there. Resetting that edit releases all of them. An owner who empties the label by hand on the old id, instead of resetting it, must open the other episodes one by one.
- In these five cases an episode or film stays hidden for longer than needed, and never opens by itself. An edit on the title itself opens it, and taking back that edit hides it again.
  - A file leaves an episode in a film library for another season or show, or becomes a film, while the whole old season or show is hidden by the owner's edit on that episode. This can also be a file that is noted under the old id of a film only after the film was split. When the owner takes back the edit on the old id, the file stays hidden.
  - An old title is gone, and the episodes that left it keep its limits. Taking back the edit on the old id no longer reaches them, and this hold has no end of its own. What hid the old title is noted for 180 days, for files that come later. A copy that comes after that starts without it.
  - A file left a title and kept a label from an NFO there, and that NFO is gone. When the file goes back to the title it is open again, but the label returns when the file leaves once more.
  - A title has two or more versions, and one of them leaves. It takes the strictest limits of all of them. Removing the NFO after that does not lift them.
  - A title goes away from its season or show and comes back while the owner has a limit there, such as a show folder that is renamed and named back, or an episode that is moved to another show and back. It can keep that limit after the owner takes it back. Two copies under different years, one renamed to the name of the other, can hold each other in the same way.
- The edit form of a title lists the limits that it holds from other copies or titles. The owner can let go of one whose copy is gone, for good. One that follows a title that is still there stays, and that title is the one to edit. This is the cure for the holds above that come from a title that went away.
- An older gateway did not write down which item a file came from. When it had already split a film, or given a renamed file a new id, before the update, the new gateway cannot know what the owner had set on the old item. Such an episode is as open as the older gateway left it, until the owner edits it.
- A hidden title that is deleted and comes back later as a different file under another name is a new title for the gateway, so it is not hidden until the owner hides it again.
- Search: "bjork" does not find "Bjørk", and "alien3" does not find "Alien³".
- Lists: "Create and add" can make a second playlist of the same name. Hidden or vanished entries count toward the 1,000 of a playlist. "Next up" offers S1E1 when only a special was watched. A show without episodes can be marked watched. Labels in music list only films and shows. The Tracks tab queues only the rows that are loaded.
- Playing: H.264 in an AVI file is encoded and not copied. If the first segment takes over 15 s, a friend's film does not open. A start that is given up keeps its session until the sweep after 150 s. A copy to AC3 can have a small gap near the end. Joining a room after its film has ended ends the film at once. On Safari, music may want a second tap.
- Friends: a friend's `%leave` deletes the share on the host. A mistyped ship gives a general refusal. The download of a friend who is offline answers with raw JSON. Missing art of a friend is asked for three times. A lost `serve` poke leaves an entry on the ship.
- Saving from a friend: a saved title has one sound track and no chapters. Music cannot be saved. Two episodes in one file are saved twice. Kinora has no button to delete a saved file. Removing a library leaves its saved files on the disk. A film that you have already is saved beside yours, as another version. The friend's copy stays in the search as a title of its own. It was tested between two gateways on one machine, not yet over the internet.
- Owner pages: 0 in "Streams at once" means no limit. The pairing dialog takes 60 characters and keeps 40. The edit dialogs have no address of their own, so Back leaves the page. Four or more owner tabs in one browser use up its connections. On a TV, Back on the profile picker leaves the app.
- Size and speed: the library page reads its later pages again at each refresh. A detail page sends every child at once. Music scans over 50,000 items send whole shelves. A hostile chain of 40,000 or more labelled items takes the ship 15 to 20 s. The picture cache drops the oldest made and not the least used. The wire sweep looks at 200 rows at a time in no fixed order. Chapters are not counted.
- A friend whose host runs a version from before state 6 keeps the name of a library after its last visible item went, until the next whole shelf. No page shows it.
- Art that was made for DVD films by a version from before 2026-12-30 stays squeezed until the cache is cleared.
- The gateway sets its data folder to mode 700 at each start, on purpose.
- Never tested: image subtitles in a real .m2ts, real broadcast and DVD files, how HDR looks.
- A folder that only groups shows, such as `Kids/Bluey/Season 1`, is understood when the files name their show. With files such as `S01E01.mkv` in it, everything in the group is one show with the name of the group. Give each show its own folder in the library.
- A stranger's ship can watch one answer path of `%kinora-web`, and the ids of these paths can be guessed. The next stranger or guest puts the older watch out. No data goes to such a watch: if it sits on the path of a request by the owner, that request fails with 503 and a reload works. Eyre shows a guest to the agent as a comet, so the agent cannot refuse the watch itself.
