# Watching together

The contract for watching one film at the same time on several devices, at home and on friends' ships. It adds to `docs/API.md` and comes after music (`docs/MUSIC.md`).

## The idea

A room is a film, a place in it, and whether it plays. It holds no video. Every device in a room opens its own ordinary play, so every limit, share, stream count and revoke works as before and the room adds no way around them. A room only says where everybody should be.

The room lives in the agent of the ship that started it. The film may be on that ship, on a member's ship or on a third one. Each member needs their own right to it.

## Who may do what

- The owner profile may start a room and invite ships. A managed profile may start a room for its own household only.
- Only a ship with a live share between us, in either direction, may be invited or may send room messages. All others are refused, and so are messages about a room the sender is not in.
- An invitation carries the room's id, the film's `ref` and nothing else about the film. The title comes from the member's own catalog. A profile sees a room only if the policy lets it see that film. Otherwise the room is not in its list, and the member's owner sees only "~fed invites you to a film that is not shared with you".
- The one who starts the room chooses who may steer: everybody in it (the default) or only the starter's device. Steering is play, pause and seek. The agent of the room's ship decides, not the client.
- Names of profiles never leave the ship. Other ships see a ship name and how many devices it has in the room.
- A room ends when the starter ends it, when it has been empty for 5 minutes, or after 12 hours.
- Limits: 8 rooms on a ship, 16 ships in a room, 32 devices in a room, 8 open invitations from one ship.

## Agent

New state version with `rooms` (ours) and `visits` (rooms on other ships that we know of). A pure library, `lib/kinora-room.hoon`, holds all the rules, with tests and mutants like the policy library.

```
+$  room
  $:  =ref  =pid  by=dev  open=?  since=@da  idle=@da
      ships=(set ship)                 ::  invited
      devs=(map [=ship dev=@t] seat)
      play=?  pos=@ud  at=@da          ::  the place was pos at that time
      bank=(map ship @dr)              ::  how long the room still waits for a ship, as of at
  ==
+$  seat  [seen=@da wait=?]
```

Three changes to what the first draft said, none of them in JSON. `pid` is the starter's profile, so that the room ends when that profile goes or can no longer play the film. `idle` is when the last seat went, for the 5 minutes. `hold` is not stored: it is the seats with `wait` set, so the two cannot disagree. A visit (a room on another ship) holds the ref, `play`, `pos`, `open`, the seats, the hold, and when the last `%place` came. Its `open` is false until a `%place` says otherwise.

Peer messages, added to `$peer`:

| Tag | From | To | What |
|---|---|---|---|
| `%room id ref` | room's ship | invited ship | an invitation |
| `%room-over id` | room's ship | member ships | it has ended |
| `%beat id dev act wait` | member | room's ship | "I am here", at once when something changes and otherwise every 10 s. `act` is empty or `play`, `pause`, `seek pos` or `leave`. `wait` says that the device has no picture yet |
| `%place id play pos open seats hold` | room's ship | member ships | the answer to a beat, and to all members at once when the place changes. `pos` is the place at the moment of sending |

A seat that has not been seen for 30 s is dropped.

### Rules that the first draft left open

- `play` is the intent. While the hold is not empty the place stands still, and the `pos` in a message is that place. When the hold ends, the place moves on from `pos` at that moment.
- A seat's `wait` means "the room holds for this device". The hold ends when the device says that it is ready, or when its ship's allowance in `bank` is used up (15 s, back at a quarter of the speed). Then `wait` is cleared for all devices of that ship. A beat with `wait` begins a hold only when the ship has 5 s left or is already waited for. This also holds for the first hold after a start or a seek.
- The room only holds for devices that say `wait`. A client says it at the start and after each seek, until it has a picture. A room starts paused at 0, with the starter's device seated.
- A live share means a share that we gave, that was accepted and has not run out, or a shelf that we accepted. An unaccepted, lapsed or gone share is not live.
- When a share ends in one direction, the rooms drop that ship, also if the other direction is still live.
- Up to 16 ships may be invited and up to 16 ships may hold seats, ours included. One ship may hold up to 8 seats, so one ship cannot fill the 32.
- An `act` from a device that may not steer is dropped. The beat still counts as presence and is answered with the place. An act `seek` with a position over 48 hours refuses the whole beat.
- `leave` needs no right to the film. Every other beat does.
- The room ids are 16 characters of `a-z0-9` and a `dev` is 32 hex characters. The agent checks both, also for its own gateway.
- A room ends too when its starter's profile goes, or can no longer play the film (film gone, share gone, limits changed).
- The `room` fact always has a `ref`. Only the scry has it null, for an owner who cannot see the film.
- A `%room` for an id that we already have from that ship changes nothing. The agent keeps at most 8 invitations from one ship and 128 in all.
- A nack of a `%beat` or `%room` from an old ship is ignored. Nothing is lost: the room only ends when its ship says so.

## Agent and gateway

The conventions of `docs/API.md` hold: marks, ids, nulls, times in milliseconds. A room id is made by the gateway that starts the room, 16 characters of `a-z0-9`. `dev` names one device in one room. The gateway makes it from the device's id and the room's id with SHA-256, 32 hex characters, so it is the same after a restart, tells the other ship nothing, and never comes from the client.

Actions, mark `kinora-action`. The agent checks every one, also those from its own gateway, and nacks what is not allowed.

| Action | What |
|---|---|
| `{"room":{"id","pid","dev","ref","ships":["~pel"],"open":true}}` | start a room. `pid` must be able to play `ref`. Only an owner profile may give `ships` |
| `{"room-end":{"id","pid","dev"}}` | end our room. Allowed to the starter's `dev` and to an owner profile |
| `{"room-hide":{"host","id"}}` | forget an invitation from another ship |
| `{"beat":{"host","id","pid","dev","act":null,"wait":false}}` | `act` is null, `"play"`, `"pause"`, `"leave"` or `{"seek":61000}`. `pid` must be able to play the room's film, or the poke is refused. If `host` is this ship the room takes it at once, else it goes to `host` as `%beat` |

Facts on `/gateway`, mark `kinora-update`:

| Fact | What |
|---|---|
| `{"room":{"host","id","ref","by","open","play","pos","seats":[{"ship","n"}],"hold":["~pel"]}}` | a room of ours or one we visit, new or changed, or the answer to a beat. `pos` is the place at the moment of sending. `by` is the starter's `dev` when the room is ours and null when it is not. A room we are only invited to has `play` false, `pos` 0 and no seats |
| `{"room-over":{"host","id"}}` | it is gone |

Scry `/rooms/<pid>` gives a list of the same objects as the `room` fact, only those whose film the profile may see. For an owner profile it also has the rooms whose film is not shared with us, with `ref` null. A managed profile never sees those.

`%place` goes only to ships that have a seat. `%room-over` goes to every invited ship. The agent keeps one timer, set to the next moment at which something ends by itself: a hold, a seat, an empty room, 12 hours. A `%place` or `%room` about a room that its sender did not invite us to is dropped, and so is one from a ship we have no live share with. When a share ends, in either direction, the rooms with that ship lose its seats and its invitations.

## Staying together

Clocks of two ships differ, so no message carries a time to compare. The receiver uses the moment a `%place` arrives. A message can only be late, never early, so of the last few messages since the last change the one that puts the place furthest ahead is the most accurate, and that one is used.

The client compares its own place with the room's:

| Difference | What it does |
|---|---|
| under 0.15 s | nothing |
| 0.15 to 2 s | plays 5% faster or slower until it is right |
| over 2 s | seeks |

If a device that was playing has no picture, it says `wait` and the room holds for everybody with "Waiting for ~pel". When it is ready the room goes on. The room waits at most 15 s for one ship, then goes on without it, and that ship's devices catch up. Those 15 s are an allowance: waiting uses it up, and it comes back at a quarter of that speed while the room does not wait for the ship. A new wait needs 5 s of it. The allowance is the ship's and stays with the room, so leaving and coming back, another device or a short "ready" does not renew it, and one bad line cannot spoil the film.

At the start, and after each seek, the room holds in the same way until everybody has a picture.

## Client to gateway

| Call | What |
|---|---|
| `GET /api/rooms` | the rooms this profile may join: `[{"id","host","ref","card","seats":[{"ship","n"}],"mine","open"}]`. `mine` says that this device started it. `ref` and `card` are null for a film that is not shared with us, which only the owner sees |
| `POST /api/rooms` | `{"ref","ships":[],"open":true}`, gives `{"id","host"}` |
| `POST /api/rooms/<host>/<id>/beat` | `{"act":null,"wait":false}`, gives the place: `{"seq","play","pos","age","open","may","seats":[{"ship","n"}],"hold":["~pel"]}`. `age` is how many milliseconds ago the gateway got that `pos`, and `may` says whether this device may steer. The gateway names the device, never the client. 404 `missing` when the room is gone |
| `DELETE /api/rooms/<host>/<id>` | the starter ends it. For a room on another ship it only hides the invitation |

`GET /api/events` gets `room` with `{"host","id"}` and the place, for profiles that may see the film, and `room-over` with `{"host","id"}`. So a pause by one is seen by all at once. The gateway answers beats of its own devices from the newest place it has.

In the client a film has "Watch together". It shows the friends that can see the film as far as this ship knows, and starts the room. Invitations are a notice on every screen and a row on Home. In the player a strip shows who is there, who the room waits for, and "Leave". Music has no rooms.

## How the gateway reads this

Where the contract was silent, the gateway does this. The agent and the client may rely on it.

- `dev` is the first 32 hex characters of SHA-256 of `<device id>:<room id>`.
- `open` in a room means that everybody may steer. A device `may` steer when `open` is true or `by` is its own `dev`. That is only for showing. The agent decides, and the gateway sends a steer even when `may` is false.
- Starting a room does not give the starter a seat. The starter's client beats next.
- `POST /api/rooms` asks the agent whether the profile may play `ref`. If not, it is 404 `missing` and nothing is sent. A nack of the poke is 403 `forbidden`. `ships` holds at most 16 ships, and `open` is a boolean.
- A beat is sent to the agent at once when it is the first of that device and profile for the room, when it has an `act`, or when its `wait` differs from the last one sent. Otherwise it is sent when none went in the last 8 s, and answered from the newest place without waiting. So a client that beats every 2 to 5 s is heard about every 8 s.
- A beat with a steering `act` waits at most 1 s for the next `room` fact before it answers, so a ship that is away cannot hold it. A beat that the agent nacks is 404 `missing`, and 403 `forbidden` when it was a steer and `may` is false. `seek` is an integer from 0 to 100000000.
- `room-hide` has no profile in it, so the gateway lets only the owner, or a profile that sees the room, send it.
- The gateway keeps no room whose `ref` is null, and sends no `room` event for one. The owner learns of it from `GET /api/rooms`.
- The `room` event is `{"host","id","seq","play","pos","age","open","may","seats","hold"}`, the place as a beat gets it, and only for a profile that may see the film. `room-over` goes to every device. Neither has a `ref`, a `by` or a `dev`.
- The gateway reads `/rooms/<pid>` for each profile that asks, after every new subscription, and drops what it had. A fact or a row that is not well formed is ignored: ids and ships must match their patterns, `pos` is an integer from 0 to 1e10, a seat has 0 to 32 devices.
- While the agent cannot be reached every room call is 503. Limits per device: 6 new rooms a minute, 20 ends a minute, 30 beats in 10 s, then 429 `slow-down`.

## What the client does where this was silent

These are the readings the client took. The Hoon agent and the gateway may differ, and then one of them changes.

- **Ships in the dialog.** An owner profile reads the existing `/api/admin/shares` (accepted) and `/api/admin/friends` (state live), and offers the union. It does no per-film filtering. A managed profile gets no list and posts `ships: []`. The agent and the gateway still refuse a ship that cannot be invited.
- **Order.** An answer and an event travel on two connections. Each new state of a room has a higher `seq`, and the client drops one lower than it has seen. After the event stream opens again it takes any. The client has one beat under way at a time. Of several seeks that wait only the last is sent. A beat refused with 429 is sent again after 1 s, and one that failed otherwise after 3 s, since the room did not hear whether to wait.
- **The `room` event** is read flat: `host`, `id` and the fields of a beat answer. A missing `age` means 0. A missing `may` keeps the last value.
- **A beat's answer need not show its own act.** The act is applied on the device at once. Answers that do not agree with it are ignored until one does, or for 3 s. Answers to beats sent before the latest act are dropped.
- **A hold wins over `play`.** A non-empty `hold` counts as stopped, with the place frozen at `pos`, whatever `play` says.
- **"Since the last change"** is a new window of the last 5 samples. It starts on a flip of `play` or of `hold`, on the device's own act, and when a sample is more than 2 s from the best one.
- **Speed** is 1x in a room, and the speed control says so. Next, previous and the up-next countdown are off, because a room is one film. Skip intro is hidden when steering is off.
- **`wait`** is true when the room is meant to play and the device has no picture. It is sent at once when it flips.
- **The starter** sends `play` once, when its own picture is first ready, the room is not playing and its place is still the beginning. Coming back to a room that somebody paused does not start it.
- **An act that was not heard** (no connection, or 503) is sent again for up to 30 s, and until then no answer undoes it on the device.
- **A joiner** skips the resume prompt. It beats first, then opens at the estimate. The estimate never reaches the last 300 ms of the film. At the end a member who may steer sends `pause`.
- **When the room is gone** (404, `room-over`, or any other error) the device drops the room, shows a notice, takes `room` out of the address and plays on alone.
- **A playback error** makes the device send `leave`. Try again beats again and takes the seat back.
- **Leave** is also sent when the player goes away and on `pagehide`, with `keepalive`. A beat is sent at once when the tab becomes visible and when the event stream opens.
- **Sync speed** is 1 plus or minus 5%, and goes on until the gap is under 40 ms. A paused room seeks only for a gap over 0.15 s.
- **Autoplay blocked** by the browser shows a "Play with the room" button in the strip.
- **Invitations.** The notice shows on every screen but the player, at most 3, then "and N more". A room of this device itself is not an invitation. Only an owner profile gets Hide, and only for a room of another ship: for a room of this ship the same request ends it for everybody. Home has a row "Watching together" with every room, and the device's own is "Your room". `mine` comes only from `GET /api/rooms`.
- **Address.** The player route is `#/play/<ref>?room=<host>/<id>`, both percent-encoded. `host` and `id` are checked against `~ship` and 16 characters of `a-z0-9` before they go into an API path.

## Gate

On the real ships with two browsers: ~fed starts a room and ~pel joins. The frame counters differ by less than 0.5 s after start, after a pause and play by either side, after a seek by either side, and after five minutes. When ~pel's gateway is stopped for a while the room waits, goes on after 15 s, and ~pel is in place again soon after it comes back. A film that is not shared with ~pel gives no title there. With steering off, ~pel cannot pause. Revoking the share ends the play as before.

A room waits only for a device that says it has no picture. A device whose gateway goes silent while it plays says nothing, so nobody waits for it, and its seat goes after 30 s. The gate therefore cuts ~pel's line first and stops its gateway while the room waits for it.

## Not in it

No chat, no voice, no reactions. Ships have other apps for that.
