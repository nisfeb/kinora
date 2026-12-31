::  kinora: the agent's types
::
::    docs/API.md gives the same shapes as JSON and says who sends what.
::    Never add a blob cell ([%blob ...]) to any type here: a blob root
::    that enters an event as a blob is pinned by the event log forever.
::    Roots travel as text inside an ask's body, which the agent never reads.
::
|%
::  ids. An item id is made by its host's gateway and is only unique
::  there, so anything that crosses ships names an item by $ref.
::
+$  iid   @t
+$  lid   @t
+$  pid   @t
+$  sid   @t
+$  dev   @t                   ::  one device in one room, 32 hex characters
+$  ref   [=ship =iid]
+$  lref  [=ship =lid]
+$  fid   @t                   ::  a folder: 12 random of a-z0-9, never used again
+$  gid   @t                   ::  a group, made the same way
::
::  catalog
::
+$  kind  ?(%movie %show %season %episode %artist %album %track)
+$  library  [name=@t kind=?(%movie %show %music)]
+$  person  [name=@t role=@t job=@t]
+$  item
  $:  =iid
      =lid
      =kind
      parent=(unit iid)        ::  season's show, episode's season
      index=(unit @ud)         ::  season or episode number
      title=@t
      sort=@t
      year=(unit @ud)
      rating=(unit @t)         ::  as printed: 'PG-13', 'TV-MA', 'FSK 12'
      labels=(set @t)
      genres=(list @t)
      collections=(list @t)
      people=(list person)
      studio=@t
      tagline=@t
      summary=@t
      aired=@t                 ::  'YYYY-MM-DD' or ''
      duration=@ud             ::  milliseconds, 0 for show, season, artist, album
      height=@ud               ::  tallest version, 0 when unknown
      added=@da
      art=(map @t @t)          ::  'poster' 'backdrop' 'thumb' -> version tag
  ==
::  $edit: what the owner changed. Wins over every scan. ~ means untouched.
::
+$  edit
  $:  title=(unit @t)
      sort=(unit @t)
      year=(unit @ud)
      rating=(unit @t)
      labels=(unit (set @t))
      summary=(unit @t)
      genres=(unit (list @t))
      collections=(unit (list @t))
      people=(unit (list person))
      studio=(unit @t)
      tagline=(unit @t)
      aired=(unit @t)
      clear=(set ?(%year %rating))  ::  shown as empty, because ~ is untouched
      tags=(set @t)            ::  added to the labels, never in their place
      art=(map @t @t)          ::  lies over the scanned art
  ==
+$  edit-5
  $:  title=(unit @t)
      sort=(unit @t)
      year=(unit @ud)
      rating=(unit @t)
      labels=(unit (set @t))
      summary=(unit @t)
      genres=(unit (list @t))
      collections=(unit (list @t))
  ==
::
::  policy
::
::  $limits: what a managed profile or a friend's ship may have. The same
::  type and the same rules (lib/kinora-policy) serve both. What is stored
::  is only a person's own part: +combine adds their groups and +expand turns
::  folders into items. +verdict does not look at folders.
::
+$  limits
  $:  libs=(unit (set lref))   ::  ~ is every library
      items=(set ref)          ::  allowed besides libs; covers descendants
      age=(unit @ud)           ::  highest age rating; ~ is no limit
      unrated=?                ::  with an age limit, allow unknown ratings
      allow=(set @t)           ::  if any, an item needs one of these labels
      block=(set @t)           ::  an item with one of these is refused
      downloads=?
      height=(unit @ud)        ::  tallest video
      streams=(unit @ud)       ::  at once; shares only
      until=(unit @da)         ::  shares only
      folders=(set fid)        ::  covers the folders inside too
  ==
+$  limits-5
  $:  libs=(unit (set lref))
      items=(set ref)
      age=(unit @ud)
      unrated=?
      allow=(set @t)
      block=(set @t)
      downloads=?
      height=(unit @ud)
      streams=(unit @ud)
      until=(unit @da)
  ==
::  $folder: titles that the owner filed together, ours or a friend's. It
::  never crosses to another ship, and neither does its name.
::
+$  folder  [name=@t parent=(unit fid) items=(set ref)]
::  $group: people, what they get, and what limits them. It has no allow
::  list, because two of those cannot be merged: with nothing in common the
::  result is empty, and empty means no restriction.
::
+$  group
  $:  name=@t
      pids=(set pid)
      ships=(set ship)
      libs=(set lref)          ::  opens
      folders=(set fid)
      age=(unit @ud)           ::  limits
      unrated=?
      block=(set @t)
  ==
::  $reason: why not. The first five say that an item exists, so they never
::  leave the ship: +public in lib/kinora-policy turns them into %missing.
::
+$  reason
  $?  %library  %rating  %unrated  %label  %expired
      %missing                 ::  no such item, as far as you may know
      %streams                 ::  too many at once
      %downloads               ::  not allowed to download
      %revoked                 ::  no share (any more)
      %offline                 ::  no gateway is running
      %busy                    ::  the gateway is out of grants or encoders
      %stopped                 ::  the owner stopped this stream
      %error                   ::  the gateway failed
  ==
::
::  people
::
+$  profile
  $:  name=@t
      color=@t                 ::  avatar, '#rrggbb'
      owner=?                  ::  no limits, may administer
      =limits
  ==
+$  share
  $:  =limits
      accepted=?
      comet=?                  ::  the owner agreed to share with a comet
      since=@da
  ==
+$  profile-5  [name=@t color=@t owner=? limits=limits-5]
+$  share-5    [limits=limits-5 accepted=? comet=? since=@da]
::  $shelf: what another ship shares with us, as far as it told us
::
+$  shelf
  $:  state=?(%invited %live %gone)
      libs=(map lid library)
      items=(map iid item)
      downloads=?
      height=(unit @ud)
      since=@da
      rev=@ud                  ::  counts the facts taken, so a gateway sees a gap
      bytes=@ud                ::  jammed size of items, kept up to date
  ==
+$  shelf-1
  $:  state=?(%invited %live %gone)
      libs=(map lid library)
      items=(map iid item)
      downloads=?
      height=(unit @ud)
      since=@da
  ==
::
::  watching
::
+$  watch
  $:  pos=@ud                  ::  milliseconds
      duration=@ud
      done=?                   ::  watched
      plays=@ud
      at=@da
  ==
+$  playlist  [name=@t items=(list ref) at=@da]
::  $stream: a playback that a friend's ship has open here
::
+$  stream  [=iid what=?(%play %load) since=@da last=@da]
::
::  $op: what a viewer's gateway asks of a host's gateway. want is JSON
::  text that only gateways read. The host agent judges the typed part.
::
+$  op
  $%  [%open =sid =iid what=?(%play %load) want=@t]
      [%more =sid want=@t]
      [%close =sid]
      [%art iids=(list iid) want=@t]
  ==
+$  result  (each @t reason)   ::  & body, JSON text for the other gateway
::
::  what the agents say to each other (mark %kinora-peer). The leading
::  number is the protocol version. An unknown version is nacked.
::
+$  peer
  $:  %0
      $%  [%invite ~]          ::  host: I shared something with you
          [%accept ~]          ::  viewer: yes, and I am about to subscribe
          [%leave ~]           ::  viewer: take me off your list
          [%revoke ~]          ::  host: it is over
          [%ask id=@t =op]     ::  viewer -> host
          [%answer id=@t =result]  ::  host -> viewer
          [%stop =sid why=reason]  ::  host: this stream is over
          ::  watching together, docs/TOGETHER.md. id is 16 of a-z0-9
          [%room id=@t =ref]       ::  room's ship: you are invited
          [%room-over id=@t]       ::  room's ship: it has ended
          [%beat id=@t =dev act=beat-act wait=?]  ::  member -> room's ship
          [%place id=@t play=? pos=@ud open=? seats=(list [=ship n=@ud]) hold=(list ship)]
      ==
  ==
::  what a device does to a room: nothing, or one of these
::
+$  beat-act  ?(~ %play %pause %leave [%seek pos=@ud])
::  facts on /shelf/~ship (mark %kinora-shelf), already filtered for that
::  ship. Items keep their labels, because a friend's child profile that
::  blocks a label must also block it here. See +for-shelf in the policy lib.
::
+$  shelf-fact
  $:  %0
      $%  [%full libs=(map lid library) items=(list item) downloads=? height=(unit @ud)]
          [%part libs=(map lid library) set=(list item) del=(list iid)]
      ==
  ==
::
::  what the gateway and the owner tell the agent (mark %kinora-action)
::
+$  action
  $%  ::  catalog, from a scan
      [%library =lid =library]
      [%drop-library =lid]
      [%items set=(list item) del=(list iid)]
      ::  keys: the fields that were in the poke, see +amend in the policy lib
      [%edit =iid =edit keys=(set @t)]
      [%tag iids=(list iid) add=(set @t) del=(set @t)]
      [%art =iid kind=?(%poster %backdrop %thumb) tag=(unit @t)]
      [%moved from=iid to=iid]  ::  a renamed file gave a title a new id
      ::  folders and groups
      [%folder =fid name=@t parent=(unit fid)]
      [%folder-items =fid add=(list ref) del=(list ref)]
      [%drop-folder =fid]
      [%group =gid =group]
      [%drop-group =gid]
      ::  profiles
      [%profile =pid =profile]
      [%drop-profile =pid]
      ::  shares we give
      [%share =ship =limits comet=?]
      [%unshare =ship]
      ::  shares we get
      [%accept =ship]
      [%leave =ship]
      ::  watching
      [%progress =pid =ref pos=@ud duration=@ud]
      [%watched =pid refs=(list ref) done=?]
      [%later =pid =ref on=?]
      [%playlist =pid id=@t =playlist]
      [%drop-playlist =pid id=@t]
      ::  streaming between ships
      [%ask id=@t =pid =ship =op]
      [%serve id=@t =ship =result]
      [%stop =ship =sid]
      ::  watching together. The agent checks every one of these
      [%room id=@t =pid =dev =ref ships=(set ship) open=?]
      [%room-end id=@t =pid =dev]
      [%room-hide host=ship id=@t]
      [%beat host=ship id=@t =pid =dev act=beat-act wait=?]
  ==
::
::  what the agent tells its gateway on /gateway (mark %kinora-update)
::
+$  update
  $%  [%catalog rev=@ud libs=(map lid library) set=(list item) del=(list iid)]
      [%shelf =ship shelf=(unit shelf)]
      ::  a part fact taken: rev is the shelf's new rev, libs is all of them
      [%shelf-part =ship rev=@ud libs=(map lid library) set=(list item) del=(list iid)]
      [%profiles rev=@ud]      ::  read them again
      [%access rev=@ud]        ::  folders or groups, always with a %profiles
      [%shares ~]              ::  read them again
      [%watch =pid =ref watch=(unit watch)]
      [%lists =pid]            ::  read them again
      ::  a friend's ship asks, and the policy said yes. The gateway answers
      ::  with a %serve action.
      [%serve id=@t =ship =op =limits]
      ::  the answer to our own %ask
      [%answer id=@t =result]
      ::  a share is over: ours to that ship (mine), or theirs to us. Two
      ::  ships can share both ways, and only one of the two has ended.
      ::  %stop ends one stream, of a viewer here or of ours there.
      [%revoke =ship mine=?]
      [%stop =ship =sid why=reason]
      ::  a room of ours or one we visit, new or changed, or over
      [%room =view]
      [%room-over host=ship id=@t]
  ==
::
::  watching together
::
::  $seat: one device in a room. While wait is set the room holds for it.
::  $room: bank is how long the room will still wait for each ship, as of at.
::  A ship that is not in it has the whole allowance.
::
+$  seat  [seen=@da wait=?]
+$  room
  $:  =ref
      =pid                         ::  the starter's profile
      by=dev                       ::  the starter's device
      open=?                       ::  anybody may steer
      since=@da
      idle=@da                     ::  when the last seat went
      ships=(set ship)             ::  invited
      devs=(map [=ship dev=@t] seat)
      play=?
      pos=@ud                      ::  the place was pos at time at
      at=@da
      bank=(map ship @dr)
  ==
::  as they were in state-4, where late ended a hold or a rest of one device
::
+$  seat-4  [seen=@da wait=? late=@da]
+$  room-4
  $:  =ref
      =pid
      by=dev
      open=?
      since=@da
      idle=@da
      ships=(set ship)
      devs=(map [=ship dev=@t] seat-4)
      play=?
      pos=@ud
      at=@da
  ==
::  $visit: a room on another ship that we were invited to
::
+$  visit
  $:  =ref
      play=?
      pos=@ud
      open=?
      seats=(map ship @ud)
      hold=(set ship)
      at=@da                       ::  when we took pos
  ==
::  $view: a room as the gateway sees it. ref is ~ in a scry for an owner
::  who cannot see the film.
::
+$  view
  $:  host=ship  id=@t  ref=(unit ref)  by=(unit dev)  open=?  play=?  pos=@ud
      seats=(list [=ship n=@ud])  hold=(list ship)
  ==
::
::  state. Every change to a committed shape gets a new number, an upgrade
::  arm and a test that loads the old one.
::
+$  state-0  [%0 count=@ud]
+$  state-1
  $:  %1
      rev=@ud
      libs=(map lid library)
      items=(map iid item)     ::  as scanned; +effective applies edits
      edits=(map iid edit-5)
      profiles=(map pid profile-5)
      shares=(map ship share-5)
      shelves=(map ship shelf-1)
      watched=(map [pid ref] watch)
      later=(map pid (list ref))
      lists=(map pid (map @t playlist))
      streams=(map [ship sid] stream)
      serving=(map [ship @t] op)
      asking=(map @t [=ship at=@da])
  ==
+$  state-2
  $:  %2
      rev=@ud
      libs=(map lid library)
      items=(map iid item)     ::  as scanned; +effective applies edits
      edits=(map iid edit-5)
      profiles=(map pid profile-5)
      shares=(map ship share-5)
      shelves=(map ship shelf)
      watched=(map [pid ref] watch)
      later=(map pid (list ref))
      lists=(map pid (map @t playlist))
      streams=(map [ship sid] stream)
      serving=(map [ship @t] op)   ::  asks our gateway has not answered
      asking=(map @t [=ship at=@da])  ::  asks we wait on
  ==
+$  state-3
  $:  %3
      rev=@ud
      libs=(map lid library)
      items=(map iid item)     ::  as scanned; +effective applies edits
      edits=(map iid edit-5)
      profiles=(map pid profile-5)
      shares=(map ship share-5)
      shelves=(map ship shelf)
      watched=(map [pid ref] watch)
      later=(map pid (list ref))
      lists=(map pid (map @t playlist))
      streams=(map [ship sid] stream)
      serving=(map [ship @t] op)   ::  asks our gateway has not answered
      asking=(map @t [=ship at=@da])  ::  asks we wait on
  ==
+$  state-4
  $:  %4
      rev=@ud
      libs=(map lid library)
      items=(map iid item)     ::  as scanned; +effective applies edits
      edits=(map iid edit-5)
      profiles=(map pid profile-5)
      shares=(map ship share-5)
      shelves=(map ship shelf)
      watched=(map [pid ref] watch)
      later=(map pid (list ref))
      lists=(map pid (map @t playlist))
      streams=(map [ship sid] stream)
      serving=(map [ship @t] op)   ::  asks our gateway has not answered
      asking=(map @t [=ship at=@da])  ::  asks we wait on
      rooms=(map @t room-4)        ::  ours, by id
      visits=(map [ship @t] visit)  ::  theirs, by host and id
  ==
+$  state-5
  $:  %5
      rev=@ud
      libs=(map lid library)
      items=(map iid item)     ::  as scanned; +effective applies edits
      edits=(map iid edit-5)
      profiles=(map pid profile-5)
      shares=(map ship share-5)
      shelves=(map ship shelf)
      watched=(map [pid ref] watch)
      later=(map pid (list ref))
      lists=(map pid (map @t playlist))
      streams=(map [ship sid] stream)
      serving=(map [ship @t] op)   ::  asks our gateway has not answered
      asking=(map @t [=ship at=@da])  ::  asks we wait on
      rooms=(map @t room)          ::  ours, by id
      visits=(map [ship @t] visit)  ::  theirs, by host and id
  ==
+$  state-6
  $:  %6
      rev=@ud
      libs=(map lid library)
      items=(map iid item)     ::  as scanned; +effective applies edits
      edits=(map iid edit)
      profiles=(map pid profile)
      shares=(map ship share)
      shelves=(map ship shelf)
      watched=(map [pid ref] watch)
      later=(map pid (list ref))
      lists=(map pid (map @t playlist))
      streams=(map [ship sid] stream)
      serving=(map [ship @t] op)   ::  asks our gateway has not answered
      asking=(map @t [=ship at=@da])  ::  asks we wait on
      rooms=(map @t room)          ::  ours, by id
      visits=(map [ship @t] visit)  ::  theirs, by host and id
      folders=(map fid folder)
      groups=(map gid group)
  ==
+$  versioned-state
  $%(state-0 state-1 state-2 state-3 state-4 state-5 state-6)
--
