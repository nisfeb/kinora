::  kinora: the agent. docs/API.md sections 2 and 3 say what it does.
::
::    It holds the catalog, profiles, shares and watch state, and it is
::    the only place that says yes or no (lib/kinora-policy). It never
::    touches video bytes or blob cells. A ship other than ours can poke
::    %kinora-peer and watch /shelf/<its own name>, and nothing else.
::    Everything from such a ship is hostile: sizes and counts are bound
::    here, and no friend can change what another friend has.
::
/-  sur=kinora
/+  pol=kinora-policy, rm=kinora-room, js=kinora-json, default-agent, dbug
|%
+$  card  card:agent:gall
+$  qs    (quip card state-6:sur)
+$  fill   [m=(map iid:sur item:sur) n=@ud c=@ud]   ::  a shelf's items, their jammed size, their count
++  max-shelf    50.000          ::  items in a shelf
++  max-invites  200             ::  invitations waiting for the owner, from planets and up
++  max-comets   20              ::  and from comets, so strangers cannot crowd out a friend
++  max-moons    5               ::  and from the moons of one planet
++  max-bytes    33.554.432      ::  jammed bytes of a friend's shelf
++  max-pending  64              ::  asks and streams, for each ship
++  max-body     262.144         ::  bytes of a want or an answer
++  max-art      100             ::  iids in an art ask
++  max-item     16.384          ::  jammed bytes of one foreign item
++  max-libs     65.536          ::  jammed bytes of foreign libraries
++  max-lists    100             ::  playlists of one profile
++  max-folders  1.000
++  max-filed    5.000           ::  titles in one folder
++  max-groups   100
++  max-members  200             ::  profiles and ships of one group
++  max-grants   200             ::  folders of one group, or of one person's limits
++  max-labels   100             ::  labels in one list of limits or of a group
++  max-tags     50              ::  tags of one title
++  max-set      200             ::  titles in one poke
++  lease        ~m2             ::  a stream with no ask this long is over
++  ask-ttl      ~m5             ::  an ask of ours that nobody answered
++  ask-wait     ~s30            ::  how long such an ask counts as open
++  done-pct     92
++  owner-profile
  ^-  profile:sur
  ['Owner' '#7c8aa5' %.y no-limits:pol]
--
%-  agent:dbug
=|  state-6:sur
=*  state  -
^-  agent:gall
=<
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
    ej    enjs:js
    hp    ~(. +> bowl)
::
++  on-init
  ^-  (quip card _this)
  `this(profiles (~(put by profiles) %owner owner-profile))
::
++  on-save  !>(state)
::
++  on-load
  |=  old=vase
  ^-  (quip card _this)
  =/  ver  !<(versioned-state:sur old)
  =.  state
    ?-  -.ver
      %6  ver
      %5  (up6:hp ver)
      %4  (up6:hp (up5:hp ver))
      %3  (up6:hp (up5:hp (up4:hp ver)))
      %2  (up6:hp (up5:hp (up4:hp [%3 +.ver])))
    ::
        %1
      =/  up
        |=  s=shelf-1:sur
        ^-  shelf:sur
        [state.s libs.s items.s downloads.s height.s since.s 0 (roll ~(val by items.s) |=([i=item:sur n=@ud] (add n (sz:hp i))))]
      %-  up6:hp
      %-  up5:hp
      %-  up4:hp
      :*  %3  rev.ver  libs.ver  items.ver  edits.ver  profiles.ver  shares.ver
          (~(run by shelves.ver) up)
          watched.ver  later.ver  lists.ver  streams.ver  serving.ver  asking.ver
      ==
    ::
        %0
      =.  state  *state-6:sur
      state(profiles (~(put by profiles) %owner owner-profile))
    ==
  ::  rooms are the only thing that sets a timer, and a timer set before the
  ::  upgrade is still there
  =^  caz  state  (settle:hp next-wake:hp [~ state])
  [caz this]
::
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?+  mark  (on-poke:def mark vase)
      %kinora-action
    ?>  =(src our):bowl
    =^  caz  state  (settle:hp next-wake:hp (act:hp !<(action:sur vase)))
    [caz this]
  ::
      %kinora-peer
    ?<  =(src our):bowl
    =^  caz  state  (settle:hp next-wake:hp (peer:hp src.bowl !<(peer:sur vase)))
    [caz this]
  ==
::
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?+  path  (on-watch:def path)
      [%gateway ~]
    ?>  =(src our):bowl
    =^  caz  state  (flush:hp %error)
    [caz this]
  ::
      [%shelf @ ~]
    =/  who  (slaw %p i.t.path)
    ?>  &(?=(^ who) =(u.who src.bowl) !=(src.bowl our.bowl))
    =/  sh  (~(got by shares) src.bowl)
    ?<  (lapsed:hp sh)
    :_  this
    [%give %fact ~ %kinora-shelf !>(`shelf-fact:sur`(fact-full:hp src.bowl))]~
  ==
::
++  on-leave
  |=  =path
  ^-  (quip card _this)
  ?.  =(/gateway path)  `this
  ?:  (has-sub:hp /gateway)  `this
  =^  caz  state  (flush:hp %offline)
  [caz this]
::
++  on-agent
  |=  [=wire =sign:agent:gall]
  ^-  (quip card _this)
  =/  was  next-wake:hp
  =^  c1  state
    ?+  wire  `state
        [%shelf @ ~]
      =/  who  (slaw %p i.t.wire)
      ?~  who  `state
      (shelf-sign:hp u.who sign)
    ::
        [%ask @ @ ~]
      =/  who  (slaw %p i.t.wire)
      ?.  &(?=(^ who) ?=(%poke-ack -.sign) ?=(^ p.sign))  `state
      ::  the host crashed on our ask, so it will never answer
      =/  a  (~(get by asking) i.t.t.wire)
      ?.  &(?=(^ a) =(ship.u.a u.who))  `state
      =.  asking  (~(del by asking) i.t.t.wire)
      [(tell:hp [%answer i.t.t.wire |+%error]) state]
    ==
  =^  caz  state  (settle:hp was [c1 state])
  [caz this]
::
++  on-arvo
  |=  [=wire =sign-arvo]
  ^-  (quip card _this)
  ?+  wire  (on-arvo:def wire sign-arvo)
      [%until @ ~]
    ?.  ?=([%behn %wake *] sign-arvo)  `this
    =/  who  (slaw %p i.t.wire)
    ?~  who  `this
    =/  sh  (~(get by shares) u.who)
    ::  a timer left over from an older until does nothing
    ?.  &(?=(^ sh) (lapsed:hp u.sh))  `this
    =^  caz  state  (settle:hp next-wake:hp (drop-share:hp u.who %.y))
    [caz this]
  ::  the one timer of the rooms. It has gone off, so it is not set any more.
  ::
      [%room ~]
    ?.  ?=([%behn %wake *] sign-arvo)  `this
    =^  caz  state  (settle:hp ~ `state)
    [caz this]
  ==
::
++  on-fail  on-fail:def
::
++  on-peek
  |=  =path
  ^-  (unit (unit cage))
  ?.  =(src our):bowl  ~
  ?+  path  ~
      [%x %state ~]
    %-  jr:hp
    %-  pairs:ej
    :~  ['ship' (ship:ej our.bowl)]
        ['version' (numb:ej -.state)]
        ['rev' (numb:ej rev)]
    ==
  ::
      [%x %catalog ~]
    %-  jr:hp
    %-  pairs:ej
    :~  ['rev' (numb:ej rev)]
        ['libs' (libs:ej libs)]
        ['items' a+(turn ~(val by eff:hp) item:ej)]
        ['edits' o+(~(run by edits) edit:ej)]
    ==
  ::
      [%x %shelves ~]
    %-  jr:hp
    :-  %o
    %-  malt
    %+  turn  ~(tap by shelves)
    |=  [s=ship sh=shelf:sur]
    ^-  [@t json]
    [(scot %p s) (shelf:ej sh)]
  ::
      [%x %profiles ~]
    (jr:hp o+(~(run by profiles) profile:ej))
  ::
      [%x %shares ~]
    %-  jr:hp
    :-  %o
    %-  malt
    %+  turn  ~(tap by shares)
    |=  [s=ship sh=share:sur]
    ^-  [@t json]
    =/  j  (share:ej sh)
    ?>  ?=([%o *] j)
    [(scot %p s) o+(~(put by p.j) 'cut' (numb:ej (cut-of:hp s)))]
  ::
      [%x %streams ~]
    (jr:hp a+(turn ~(tap by live:hp) stream:ej))
  ::
      [%x %visible @ ~]
    ?.  (~(has by profiles) i.t.t.path)  ~
    (jr:hp (refs-j:hp (visible-for:hp i.t.t.path)))
  ::
      [%x %visible-to @ ~]
    =/  who  (slaw %p i.t.t.path)
    ?~  who  ~
    ?.  (~(has by shares) u.who)  ~
    %-  jr:hp
    %-  refs-j
    %+  turn  ~(tap in (visible:pol (lim-to:hp u.who) our.bowl eff:hp now.bowl))
    |=(i=iid:sur [our.bowl i])
  ::
      [%x %would @ ~]
    ::  a list of actions as hex (the last character first, so it reads as a
    ::  cord), applied in order to one copy and compared once
    =/  n  (rush i.t.t.path hex)
    ?~  n  ~
    =/  j  (de:json:html `@t`u.n)
    ?.  ?=([~ %a *] j)  ~
    =/  a  (mule |.((turn p.u.j action:dejs:js)))
    ?:  ?=(%| -.a)  ~
    (jr:hp (would:hp p.a))
  ::
      [%x %may @ @ @ @ ~]
    =/  [* * pid=@ta s=@ta id=@ta w=@ta ~]  path
    =/  host  (slaw %p s)
    ?:  |(!(~(has by profiles) pid) ?=(~ host))  ~
    ?.  ?=(?(%play %load) w)  ~
    =/  [why=(unit reason:sur) height=(unit @ud)]  (may:hp pid u.host id w)
    %-  jr:hp
    ?^  why
      (pairs:ej ~[['ok' b+|] ['reason' (reason:ej u.why)]])
    (pairs:ej ~[['ok' b+&] ['height' ?~(height ~ (numb:ej u.height))]])
  ::
      [%x %rooms @ ~]
    ?.  (~(has by profiles) i.t.t.path)  ~
    (jr:hp a+(turn (rooms-for:hp i.t.t.path) view:ej))
  ::
      [%x %access ~]
    %-  jr:hp
    %-  pairs:ej
    :~  ['folders' o+(~(run by folders) folder:ej)]
        ['groups' o+(~(run by groups) group:ej)]
        ['profiles' o+(~(urn by profiles) |=([p=pid:sur *] (limits:ej (lim-of:hp p))))]
      ::
        :+  'ships'  %o
        %-  malt
        %+  turn  ~(tap by lims-to:hp)
        |=([s=ship l=limits:sur] `[@t json]`[(scot %p s) (limits:ej l)])
    ==
  ::
      [%x %folders-for @ ~]
    ?.  (~(has by profiles) i.t.t.path)  ~
    =/  got  ?:((is-owner:hp i.t.t.path) ~ `folders:(own-of:hp i.t.t.path))
    =/  vis  (silt (visible-for:hp i.t.t.path))
    (jr:hp a+(turn (folders-for:pol got vis folders) folder-row:ej))
  ::
      [%x %item @ ~]
    =/  i  (~(get by items) i.t.t.path)
    ?~  i  ~
    %-  jr:hp
    %-  pairs:ej
    :~  ['scanned' (item:ej u.i)]
        ['edit' (edit:ej (~(gut by edits) i.t.t.path *edit:sur))]
    ==
  ::
      [%x %watch @ ~]
    ?.  (~(has by profiles) i.t.t.path)  ~
    %-  jr:hp
    :-  %a
    %+  murn  ~(tap by watched)
    |=  [k=[p=pid:sur r=ref:sur] w=watch:sur]
    ?.(=(p.k i.t.t.path) ~ `(watch-row:ej r.k w))
  ::
      [%x %lists @ ~]
    ?.  (~(has by profiles) i.t.t.path)  ~
    %-  jr:hp
    %-  pairs:ej
    :~  ['later' a+(turn (~(gut by later) i.t.t.path ~) ref:ej)]
        ['playlists' o+(~(run by (~(gut by lists) i.t.t.path ~)) playlist:ej)]
    ==
  ==
::
--
::
|_  =bowl:gall
+*  ej  enjs:js
::  json
++  jr  |=(j=json ^-((unit (unit cage)) ``json+!>(j)))
++  refs-j
  |=  l=(list ref:sur)
  ^-  json
  (pairs:ej ~[['rev' (numb:ej rev)] ['refs' a+(turn l ref:ej)]])
::
::  who-sees-what
::
::    What is stored in a profile or a share is only a part of what applies.
::    +lim-of and +lim-to give the whole, and every decision uses them. Raw
::    limits would forget what a group forbids.
::
++  is-owner
  |=  =pid:sur
  ^-  ?
  =/  pr  (~(get by profiles) pid)
  &(?=(^ pr) owner.u.pr)
::  a profile's own limits with those of its groups. Folders are still ids.
::
++  own-of
  |=  =pid:sur
  ^-  limits:sur
  =/  pr  (~(get by profiles) pid)
  ?~  pr  nothing:pol
  ?:  owner.u.pr  no-limits:pol
  %+  combine:pol  limits.u.pr
  (skim ~(val by groups) |=(g=group:sur (~(has in pids.g) pid)))
++  lim-of  |=(=pid:sur `limits:sur`(expand:pol (own-of pid) folders))
::  the same for a friend's ship. A group gives nothing without a share.
::
++  lim-to
  |=  who=ship
  ^-  limits:sur
  =/  sh  (~(get by shares) who)
  ?~  sh  nothing:pol
  =/  gs  (skim ~(val by groups) |=(g=group:sur (~(has in ships.g) who)))
  (expand:pol (combine:pol limits.u.sh gs) folders)
++  lims-to
  ^-  (map ship limits:sur)
  (~(urn by shares) |=([s=ship *] (lim-to s)))
::  every item the profile may see, ours and shared with us
::
++  visible-for
  |=  =pid:sur
  ^-  (list ref:sur)
  =/  lim  (lim-of pid)
  =/  mine=(list ref:sur)
    %+  turn  ~(tap in (visible:pol lim our.bowl eff now.bowl))
    |=(i=iid:sur `ref:sur`[our.bowl i])
  =/  theirs=(list ref:sur)
    %+  roll  ~(tap by shelves)
    |=  [[s=ship sh=shelf:sur] acc=(list ref:sur)]
    %+  weld  acc
    %+  turn  ~(tap in (visible:pol lim s items.sh now.bowl))
    |=(i=iid:sur `ref:sur`[s i])
  (weld mine theirs)
::  a friend's item, judged by our own profile, and then by what the
::  friend's shelf allows
::
++  judge-in
  |=  [lim=limits:sur host=ship sh=shelf:sur id=iid:sur what=?(%play %load)]
  ^-  (unit reason:sur)
  =/  r  (judge:pol lim host id items.sh now.bowl what)
  ?^  r  r
  ?:  &(?=(%load what) !downloads.sh)  `%downloads
  ~
++  may
  |=  [=pid:sur host=ship id=iid:sur what=?(%play %load)]
  ^-  [(unit reason:sur) (unit @ud)]
  =/  lim  (lim-of pid)
  ?:  =(host our.bowl)
    [(judge:pol lim host id (eff-of ~[id]) now.bowl what) height.lim]
  =/  sh  (~(get by shelves) host)
  ?~  sh  [`%missing ~]
  :-  (judge-in lim host u.sh id what)
  ?~  height.lim  height.u.sh
  ?~  height.u.sh  height.lim
  `(min u.height.lim u.height.u.sh)
::  what actions would change for each profile and friend. The real +act
::  runs on a copy of the state, one action after the other, and the two
::  states are compared once, so nothing is stored and nothing is sent. Two
::  actions that only open a title together are seen as that. A profile is
::  judged on our own titles and on the friends'. A friend is judged on our
::  own titles only. Someone whose limits are the same before and after is
::  not judged, unless an action can change a title (only an edit, a tag
::  and what a scan brings do). When all actions are edits, tags or filings
::  into folders, only the titles that were named and what is below them are
::  judged, because the view of a title depends on that title and the ones
::  above it, never on one beside it or below it. For anything else every
::  title of someone whose limits changed is judged.
::
++  would
  |=  as=(list action:sur)
  ^-  json
  =/  r
    %-  mule  |.
    =/  s  state
    |-  ^-  _state
    ?~  as  s
    $(as t.as, s +:(act:.(state s) i.as))
  ?:  ?=(%| -.r)  (pairs:ej ~[['error' s+'refused']])
  =/  nw  .(state p.r)
  =/  hit
    |=  a=action:sur
    ^-  (list iid:sur)
    ?:  ?=(%edit -.a)  ~[iid.a]
    ?:  ?=(%tag -.a)  iids.a
    ~
  ::  the titles that filings name, ours and friends'
  =/  named=(list ref:sur)
    %-  zing
    %+  turn  as
    |=  a=action:sur
    ^-  (list ref:sur)
    ?.(?=(%folder-items -.a) ~ (weld add.a del.a))
  =/  moves=?
    %+  lien  as
    |=  a=action:sur
    !?=(?(%folder %folder-items %drop-folder %group %drop-group %profile %drop-profile %share %unshare) -.a)
  =/  thin=?
    (levy as |=(a=action:sur ?=(?(%edit %tag %folder-items) -.a)))
  =/  ps=(list [p=pid:sur b=limits:sur n=limits:sur])
    %+  murn  ~(tap in (~(uni in ~(key by profiles)) ~(key by profiles:nw)))
    |=  p=pid:sur
    ^-  (unit [pid:sur limits:sur limits:sur])
    ?:  |((is-owner p) (is-owner:nw p))  ~
    =/  b  (lim-of p)
    =/  n  (lim-of:nw p)
    ?:  &(!moves =(b n))  ~
    `[p b n]
  =/  ss=(list [s=ship b=limits:sur n=limits:sur])
    %+  murn  ~(tap in (~(uni in ~(key by shares)) ~(key by shares:nw)))
    |=  s=ship
    ^-  (unit [ship limits:sur limits:sur])
    =/  b  (lim-to s)
    =/  n  (lim-to:nw s)
    ?:  &(!moves =(b n))  ~
    `[s b n]
  =/  idle=?  &(?=(~ ps) ?=(~ ss))
  =/  ids=(list iid:sur)
    ?:  idle  ~
    ?.  thin  ~(tap in (~(uni in ~(key by items)) ~(key by items:nw)))
    =/  all=(list iid:sur)  (zing (turn as hit))
    =/  ours=(list iid:sur)
      (murn named |=(r=ref:sur ?.(=(ship.r our.bowl) ~ `iid.r)))
    (reach (silt (weld all ours)))
  =/  was  (eff-of ids)
  =/  is   (eff-of:nw ids)
  =/  cut
    |=  l=(list ref:sur)
    ^-  json
    %-  pairs:ej
    :~  ['count' (numb:ej (lent l))]
        ['refs' a+(turn (scag 20 l) ref:ej)]
    ==
  ::  a friend's titles are judged too, for a profile, with the same judge
  ::  as the view of a profile (+visible-for). A friend gets nothing from
  ::  this: +visible-to judges our own titles only, since what a friend
  ::  shares with us is not ours to share on. Edits and tags change no title
  ::  of a friend's, so they leave the shelves out.
  =/  shelf-list=(list [s=ship sh=shelf:sur])
    ?:  idle  ~
    ?.  thin  ~(tap by shelves)
    ::  only the friend's titles that were named and what is below them
    %+  murn  ~(tap by shelves)
    |=  [s=ship sh=shelf:sur]
    ^-  (unit [ship shelf:sur])
    =/  roots=(set iid:sur)
      (silt (murn named |=(r=ref:sur ?.(=(ship.r s) ~ `iid.r))))
    ?:  =(~ roots)  ~
    =/  all  (~(gas in roots) (under-in roots items.sh))
    =/  sub
      %+  roll  ~(tap in all)
      |=  [id=iid:sur m=(map iid:sur item:sur)]
      %-  ~(gas by m)
      (turn (chain:pol id items.sh) |=(i=item:sur [iid.i i]))
    `[s sh(items sub)]
  =/  row
    |=  [b=limits:sur n=limits:sur kin=?]
    ^-  (unit json)
    =/  x  (visible:pol b our.bowl was now.bowl)
    =/  y  (visible:pol n our.bowl is now.bowl)
    =/  mine
      |=  l=(set iid:sur)
      ^-  (list ref:sur)
      (turn (sort ~(tap in l) aor) |=(i=iid:sur [our.bowl i]))
    =/  gain=(list ref:sur)  (mine (~(dif in y) x))
    =/  lose=(list ref:sur)  (mine (~(dif in x) y))
    =/  theirs
      |=  [s=ship d=(set iid:sur)]
      ^-  (list ref:sur)
      (turn (sort ~(tap in d) aor) |=(i=iid:sur `ref:sur`[s i]))
    =/  fr=[g=(list ref:sur) l=(list ref:sur)]
      ?.  kin  [~ ~]
      %+  roll  shelf-list
      |=  [[s=ship sh=shelf:sur] a=[g=(list ref:sur) l=(list ref:sur)]]
      ^-  [g=(list ref:sur) l=(list ref:sur)]
      =/  vp  (visible:pol b s items.sh now.bowl)
      =/  vq  (visible:pol n s items.sh now.bowl)
      :-  (weld g.a (theirs s (~(dif in vq) vp)))
      (weld l.a (theirs s (~(dif in vp) vq)))
    =.  gain  (weld gain g.fr)
    =.  lose  (weld lose l.fr)
    ?:  &(?=(~ gain) ?=(~ lose))  ~
    `(pairs:ej ~[['gain' (cut gain)] ['lose' (cut lose)]])
  %-  pairs:ej
  :~  :-  'profiles'
      :-  %o
      %-  malt
      %+  murn  ps
      |=  [p=pid:sur b=limits:sur n=limits:sur]
      ^-  (unit [@t json])
      =/  u  (row b n %.y)
      ?~(u ~ `[p u.u])
      :-  'ships'
      :-  %o
      %-  malt
      %+  murn  ss
      |=  [s=ship b=limits:sur n=limits:sur]
      ^-  (unit [@t json])
      =/  u  (row b n %.n)
      ?~(u ~ `[(scot %p s) u.u])
  ==
::  the titles of a set and every title below them
::
++  reach
  |=  hit=(set iid:sur)
  ^-  (list iid:sur)
  ~(tap in (~(gas in hit) (under hit)))
::  items with the owner's edits on top. +eff-of reads only what the
::  named items need, which is all a poke or a check does.
::
++  eff
  ^-  (map iid:sur item:sur)
  %-  ~(urn by items)
  |=  [k=iid:sur i=item:sur]
  (effective:pol i (~(get by edits) k))
++  eff-of
  |=  ids=(list iid:sur)
  ^-  (map iid:sur item:sur)
  %+  roll  ids
  |=  [id=iid:sur m=(map iid:sur item:sur)]
  %-  ~(gas by m)
  %+  turn  (chain:pol id items)
  |=  i=item:sur
  [iid.i (effective:pol i (~(get by edits) iid.i))]
++  lapsed
  |=  sh=share:sur
  ^-  ?
  &(?=(^ until.limits.sh) (gte now.bowl u.until.limits.sh))
::
::  wires
++  shelf-path  |=(who=ship `path`/shelf/(scot %p who))
++  peer-wire   |=(who=ship `wire`/peer/(scot %p who))
++  until-wire  |=(who=ship `wire`/until/(scot %p who))
++  has-sub
  |=  p=path
  ^-  ?
  (~(any by sup.bowl) |=([s=ship q=path] =(p q)))
++  has-sub-of
  |=  [p=path who=ship]
  ^-  ?
  (~(any by sup.bowl) |=([s=ship q=path] &(=(p q) =(s who))))
::  facts are only given when somebody listens
::
++  tell
  |=  u=update:sur
  ^-  (list card)
  ?.  (has-sub /gateway)  ~
  [%give %fact ~[/gateway] %kinora-update !>(u)]~
++  send
  |=  [who=ship p=peer:sur]
  ^-  card
  [%pass (peer-wire who) %agent [who %kinora] %poke %kinora-peer !>(p)]
++  unsub
  |=  who=ship
  ^-  (list card)
  ?.  (~(has by wex.bowl) [(shelf-path who) who %kinora])  ~
  [%pass (shelf-path who) %agent [who %kinora] %leave ~]~
::  a second watch on a live wire is an error, so leave first
::
++  subscribe
  |=  who=ship
  ^-  (list card)
  %+  snoc  (unsub who)
  [%pass (shelf-path who) %agent [who %kinora] %watch (shelf-path our.bowl)]
++  timer
  |=  [who=ship old=(unit @da) new=(unit @da)]
  ^-  (list card)
  =/  rest=(list card)  ?~(old ~ [%pass (until-wire who) %arvo %b %rest u.old]~)
  =/  wait=(list card)  ?~(new ~ [%pass (until-wire who) %arvo %b %wait u.new]~)
  (weld rest wait)
::
::  checks
::  an id, sid or iid from anywhere: short and plain
::
++  safe
  |=  t=@t
  ^-  ?
  &((gth t 0) (lte (met 3 t) 64) ?=(^ (rush t (star ;~(pose aln hig hep cab)))))
++  ok-op
  |=  o=op:sur
  ^-  ?
  ?-  -.o
    %open   &((safe sid.o) (safe iid.o) (lte (met 3 want.o) max-body))
    %more   &((safe sid.o) (lte (met 3 want.o) max-body))
    %close  (safe sid.o)
    %art    &((lte (lent iids.o) max-art) (levy iids.o safe) (lte (met 3 want.o) max-body))
  ==
++  sid-of
  |=  o=op:sur
  ^-  (unit sid:sur)
  ?-  -.o
    %art    ~
    %open   `sid.o
    %more   `sid.o
    %close  `sid.o
  ==
++  small  |=([n=* max=@ud] (lte (met 3 (jam n)) max))
++  count-for
  |=  [who=ship m=(map [ship @t] *)]
  ^-  @ud
  (lent (skim ~(tap by m) |=([k=[s=ship @t] *] =(s.k who))))
++  open-cap  |=(l=limits:sur (min max-pending (fall streams.l max-pending)))
::  streams that were asked about lately
::
++  live
  ^+  streams
  %-  malt
  %+  skim  ~(tap by streams)
  |=  [* st=stream:sur]
  (lth now.bowl (add last.st lease))
::
::  shelves-we-give
++  libs-of
  |=  vis=(list item:sur)
  ^-  (map lid:sur library:sur)
  %-  malt
  %+  murn  ~(tap in (silt (turn vis |=(i=item:sur lid.i))))
  |=  l=lid:sur
  =/  lb  (~(get by libs) l)
  ?~(lb ~ `[l u.lb])
++  fact-full
  |=  who=ship
  ^-  shelf-fact:sur
  =/  lim  (lim-to who)
  =/  vis=(list item:sur)  (shelve:pol max-shelf ~(val by (for-shelf:pol lim our.bowl eff now.bowl)))
  [%0 %full (libs-of vis) vis downloads.lim height.lim]
::  how many items this friend may see and the shelf cannot hold
::
++  cut-of
  |=  who=ship
  ^-  @ud
  ?:  (lte ~(wyt by items) max-shelf)  0
  =/  n  ~(wyt by (for-shelf:pol (lim-to who) our.bowl eff now.bowl))
  (sub n (min n max-shelf))
::  could this friend's shelf be, or just have been, over the cap, given that
::  k items changed or may have gone hidden? Costs nothing while the catalog is
::  far under it.
::
++  near-cap
  |=  [who=ship k=@ud]
  ^-  ?
  ?:  (lte (add ~(wyt by items) k) max-shelf)  |
  (gth (add k ~(wyt by (for-shelf:pol (lim-to who) our.bowl eff now.bowl))) max-shelf)
++  shelf-card
  |=  [who=ship f=shelf-fact:sur]
  ^-  card
  [%give %fact ~[(shelf-path who)] %kinora-shelf !>(f)]
++  full
  |=  who=ship
  ^-  (list card)
  ?.  (has-sub-of (shelf-path who) who)  ~
  [(shelf-card who (fact-full who))]~
++  full-all
  ^-  (list card)
  (zing (turn ~(tap in ~(key by shares)) full))
::  every item below one of roots, at any depth, also when a parent is gone
::
++  under  |=(roots=(set iid:sur) (under-in roots items))
++  under-in
  |=  [roots=(set iid:sur) m=(map iid:sur item:sur)]
  ^-  (list iid:sur)
  %+  skim  ~(tap in ~(key by m))
  |=  id=iid:sur
  =|  seen=(set iid:sur)
  |-  ^-  ?
  =/  i  (~(get by m) id)
  ?:  |(?=(~ i) ?=(~ parent.u.i) (~(has in seen) id))  |
  ?|  (~(has in roots) u.parent.u.i)
      $(id u.parent.u.i, seen (~(put in seen) id))
  ==
::  what changed for each friend: ids are the items that were set or deleted
::  and everything below them, old is how those were before
::  them or below a del, which inherit from them. The friend gets what it
::  may see, and a del for everything else, which covers an item that went
::  hidden
::
++  part-all
  |=  [ids=(list iid:sur) old=(map iid:sur item:sur)]
  ^-  (list card)
  =/  sub  (eff-of ids)
  %-  zing
  %+  turn  ~(tap in ~(key by shares))
  |=  who=ship
  ^-  (list card)
  ?.  (has-sub-of (shelf-path who) who)  ~
  ::  a shelf that is or was cut takes no delta: it could resurrect or orphan,
  ::  and what was cut earlier may fit now. Send it whole.
  ?:  (near-cap who (lent ids))  [(shelf-card who (fact-full who))]~
  =/  lim  (lim-to who)
  =/  vis  (for-shelf:pol lim our.bowl sub now.bowl)
  =/  mine  (murn ids |=(i=iid:sur (~(get by vis) i)))
  ::  an id is a plain hash of title and year, so a friend hears that one
  ::  went only if they could see it before.
  ::
  =/  had   (for-shelf:pol lim our.bowl old now.bowl)
  =/  gone
    %+  skim  ids
    |=(i=iid:sur &((~(has by had) i) !(~(has by vis) i)))
  ?:  &(?=(~ mine) ?=(~ gone))  ~
  ::  a part cannot take back the name of a library, so when one has lost its
  ::  last visible title the shelf goes whole
  =/  lost
    %+  skip  ~(tap in (~(dif in ~(key by (libs-of ~(val by had)))) ~(key by (libs-of mine))))
    |=  l=lid:sur
    %+  lien  ~(val by items)
    |=(i=item:sur &(=(l lid.i) =(~ (judge:pol lim our.bowl iid.i (eff-of ~[iid.i]) now.bowl %play))))
  ?^  lost  [(shelf-card who (fact-full who))]~
  [(shelf-card who [%0 %part (libs-of mine) mine gone])]~
::  the owner changed the edits of some titles
::
++  edited
  |=  [hit=(set iid:sur) new=_edits]
  ^-  qs
  =/  ids  ~(tap in (~(gas in hit) (under hit)))
  =/  old  (eff-of ids)
  =.  edits  new
  =.  rev  +(rev)
  =/  set  (turn ~(tap in hit) |=(i=iid:sur (effective:pol (~(got by items) i) (~(get by edits) i))))
  [(weld (tell [%catalog rev libs set ~]) (part-all ids old)) state]
::  one edit into the map. It must not make an item too big for a friend's
::  ship, which would drop it without a word.
::
++  put-edit
  |=  [id=iid:sur e=edit:sur m=_edits]
  ^+  edits
  =/  i  (~(got by items) id)
  =/  was  (sz (effective:pol i (~(get by m) id)))
  ?>  (lte (sz (effective:pol i `e)) (max max-item was))
  ?:(=(*edit:sur e) (~(del by m) id) (~(put by m) id e))
::
::  folders-and-groups
++  tell-access  `(list card)`(weld (tell [%access rev]) (tell [%profiles rev]))
::  one of them changed: was is +lims-to before. A friend hears of it only
::  when it reached their limits.
::
++  access
  |=  was=(map ship limits:sur)
  ^-  qs
  =.  rev  +(rev)
  :_  state
  %+  weld  tell-access
  ^-  (list card)
  %-  zing
  %+  turn  ~(tap by lims-to)
  |=  [s=ship l=limits:sur]
  ^-  (list card)
  =/  w  (~(get by was) s)
  ?:(=(`l w) ~ ?~(w (full s) (differ s u.w l)))
::  what a friend may see went from was to now: the change only. The whole
::  shelf when that is over the cap or loses a library, whose name a part
::  cannot take back. No folder and no group changes downloads or height.
::
++  differ
  |=  [who=ship was=limits:sur now=limits:sur]
  ^-  (list card)
  ?.  (has-sub-of (shelf-path who) who)  ~
  =/  all  eff
  =/  had  (for-shelf:pol was our.bowl all now.bowl)
  =/  vis  (for-shelf:pol now our.bowl all now.bowl)
  =/  mine  (skip ~(val by vis) |=(i=item:sur =(`i (~(get by had) iid.i))))
  =/  gone  ~(tap in (~(dif in ~(key by had)) ~(key by vis)))
  ?:  &(?=(~ mine) ?=(~ gone))  ~
  =/  libs-in  |=(m=(map iid:sur item:sur) ~(key by (libs-of ~(val by m))))
  ?:  ?|  (gth (add ~(wyt by vis) (lent gone)) max-shelf)
          !=(~ (~(dif in (libs-in had)) (libs-in vis)))
      ==
    [(shelf-card who (fact-full who))]~
  [(shelf-card who [%0 %part (libs-of mine) mine gone])]~
::  the same change to the own limits of everybody
::
++  each-lim
  |=  f=$-(limits:sur limits:sur)
  ^+  state
  %=  state
    profiles  (~(run by profiles) |=(p=profile:sur p(limits (f limits.p))))
    shares    (~(run by shares) |=(s=share:sur s(limits (f limits.s))))
  ==
::  a folder that is not there is not stored: an old form could bring back
::  the id of one that was dropped
::
++  real      |=(s=(set fid:sur) `(set fid:sur)`(~(int in s) ~(key by folders)))
++  few-labels  |=(s=(set @t) &((lte ~(wyt in s) max-labels) (levy ~(tap in s) is-label:pol)))
++  few         |=(l=limits:sur &((lte ~(wyt in folders.l) max-grants) (few-labels allow.l) (few-labels block.l)))
++  real-lim  |=(l=limits:sur `limits:sur`l(folders (real folders.l)))
::  what a folder can hold: a title that exists, here or on a friend's shelf
::
++  fileable
  |=  r=ref:sur
  ^-  ?
  =/  sh  (~(get by shelves) ship.r)
  =/  i
    ?:  =(ship.r our.bowl)  (~(get by items) iid.r)
    ?~(sh ~ (~(get by items.u.sh) iid.r))
  &(?=(^ i) ?=(?(%movie %show %artist %album) kind.u.i))
::  a title has a new id, because its file was renamed. The new one gets what
::  the old one had, unless it has its own. No shelf changes: the new title
::  is not in the catalog yet.
::
++  moved
  |=  [from=iid:sur to=iid:sur]
  ^-  qs
  ?>  (safe to)
  ?:  |(=(from to) (~(has by items) to))  `state
  =/  [old=ref:sur new=ref:sur]  [[our.bowl from] [our.bowl to]]
  =/  e  (~(get by edits) from)
  =?  edits  &(?=(^ e) !(~(has by edits) to))  (~(put by edits) to u.e)
  =/  add
    |=  s=(set ref:sur)
    ?:((~(has in s) old) (~(put in s) new) s)
  =?  folders  !(lien ~(val by folders) |=(f=folder:sur (~(has in items.f) new)))
    (~(run by folders) |=(f=folder:sur f(items (add items.f))))
  =?  state
      ?!  ?|  (lien ~(val by profiles) |=(p=profile:sur (~(has in items.limits.p) new)))
              (lien ~(val by shares) |=(s=share:sur (~(has in items.limits.s) new)))
          ==
    (each-lim |=(l=limits:sur l(items (add items.l))))
  =^  c1  state
    =/  l  ~(tap by watched)
    =|  caz=(list card)
    |-  ^-  qs
    ?~  l  [caz state]
    =/  [p=pid:sur r=ref:sur]  p.i.l
    ?.  =(r old)  $(l t.l)
    =/  w  (~(gut by watched) [p new] q.i.l)
    =.  watched  (~(put by (~(del by watched) [p old])) [p new] w)
    $(l t.l, caz :(weld caz (tell [%watch p old ~]) (tell [%watch p new `w])))
  ::  the first of two stays, so a list that had both has it once
  =/  swap
    |=  l=(list ref:sur)
    ^-  (list ref:sur)
    ?.  (lien l |=(r=ref:sur =(r old)))  l
    ?:  (lien l |=(r=ref:sur =(r new)))  (skip l |=(r=ref:sur =(r old)))
    (turn l |=(r=ref:sur ?:(=(r old) new r)))
  =/  [l1=_later l2=_lists]  [later lists]
  =.  later  (~(run by later) swap)
  =.  lists
    %-  ~(run by lists)
    |=(m=(map @t playlist:sur) (~(run by m) |=(p=playlist:sur p(items (swap items.p)))))
  =.  rev  +(rev)
  :_  state
  ;:  weld
    c1
    tell-access
    (tell [%shares ~])
    ^-  (list card)
    %-  zing
    %+  turn  ~(tap in ~(key by profiles))
    |=  p=pid:sur
    ^-  (list card)
    ?:  &(=((~(get by l1) p) (~(get by later) p)) =((~(get by l2) p) (~(get by lists) p)))  ~
    (tell [%lists p])
  ==
::
::  the share is over: unshare, leave, or until passed
::
++  drop-share
  |=  [who=ship told=?]
  ^-  qs
  =/  sh  (~(get by shares) who)
  ?~  sh  `state
  =.  shares  (~(del by shares) who)
  =.  streams  (malt (skip ~(tap by streams) |=([k=[s=ship @t] *] =(s.k who))))
  =/  was  groups
  =.  groups  (~(run by groups) |=(g=group:sur g(ships (~(del in ships.g) who))))
  =/  left  !=(was groups)
  =?  rev  left  +(rev)
  =^  c1  state  (lose who)
  :_  state
  ;:  weld
    c1
    ?.(left ~ tell-access)
    ?.(told ~ [(send who [%0 %revoke ~])]~)
    ?.  (has-sub-of (shelf-path who) who)  ~
    [%give %kick ~[(shelf-path who)] `who]~
    (timer who until.limits.u.sh ~)
    (tell [%revoke who &])
    (tell [%shares ~])
  ==
::
::  shelves-we-get
++  kin
  |=  s=ship
  ^-  ?(%pawn %earl %other)
  =/  c  (clan:title s)
  ?:(?=(?(%pawn %earl) c) c %other)
::  the invitations waiting from ships like this one: comets, the moons of
::  one planet, or planets and up
::
++  invited-near
  |=  who=ship
  ^-  @ud
  =/  k  (kin who)
  %+  roll  ~(tap by shelves)
  |=  [[s=ship h=shelf:sur] n=@ud]
  ?.  &(=(%invited state.h) =(k (kin s)))  n
  ?:  &(?=(%earl k) !=((end 5 s) (end 5 who)))  n
  +(n)
++  mark-gone
  |=  who=ship
  ^-  qs
  =/  sh  (~(get by shelves) who)
  ?~  sh  `state
  ::  an invitation that was never accepted leaves nothing behind
  =/  inv  =(%invited state.u.sh)
  =.  shelves
    ?:  inv  (~(del by shelves) who)
    (~(put by shelves) who u.sh(state %gone, libs ~, items ~, bytes 0))
  =^  c1  state  (fail-asks who %revoked)
  =^  c2  state  (lose who)
  :_  state
  ;:  weld
    (unsub who)
    c1
    c2
    (tell [%shelf who ?:(inv ~ `(~(got by shelves) who))])
    (tell [%revoke who |])
  ==
++  fail-asks
  |=  [who=ship why=reason:sur]
  ^-  qs
  =/  mine  |=([* a=[=ship at=@da]] =(ship.a who))
  =/  hit  (skim ~(tap by asking) mine)
  =.  asking  (malt (skip ~(tap by asking) mine))
  :_  state
  (zing (turn hit |=([id=@t *] (tell [%answer id |+why]))))
++  shelf-sign
  |=  [who=ship =sign:agent:gall]
  ^-  qs
  =/  sh  (~(get by shelves) who)
  ?~  sh  `state
  ?-  -.sign
    %poke-ack   `state
    %watch-ack  ?~(p.sign `state (mark-gone who))
  ::  kicked without a revoke: the host restarted, so watch again
    %kick       ?.(=(%live state.u.sh) `state [(subscribe who) state])
    %fact       (take-fact who u.sh cage.sign)
  ==
++  sz  |=(i=item:sur (met 3 (jam i)))
::  one item into a shelf, unless that is too many items or too many bytes
::
++  put-item
  |=  [i=item:sur a=fill]
  ^-  fill
  =/  old  (~(get by m.a) iid.i)
  =/  base  (sub n.a ?~(old 0 (sz u.old)))
  =/  more  (add base (sz i))
  ?:  |(&(?=(~ old) (gte c.a max-shelf)) (gth more max-bytes))  a
  [(~(put by m.a) iid.i i) more ?~(old +(c.a) c.a)]
++  put-all
  |=  [l=(list item:sur) a=fill]
  ^-  fill
  ?~  l  a
  $(l t.l, a (put-item i.l a))
++  del-all
  |=  [l=(list iid:sur) a=fill]
  ^-  fill
  ?~  l  a
  =/  old  (~(get by m.a) i.l)
  $(l t.l, a ?~(old a [(~(del by m.a) i.l) (sub n.a (sz u.old)) (dec c.a)]))
++  take-fact
  |=  [who=ship sh=shelf:sur =cage]
  ^-  qs
  ?.  &(=(%live state.sh) =(%kinora-shelf p.cage))  `state
  =/  r  (mule |.(!<(shelf-fact:sur q.cage)))
  ?:  ?=(%| -.r)  `state
  =/  b  +.p.r
  ::  a number with thousands of digits takes the ship seconds to print
  =/  fits  |=(n=@ (lte (met 3 n) 8))
  =/  ok
    |=  i=item:sur
    ?&  (safe iid.i)
        (small i max-item)
        (levy `(list @)`~[duration.i height.i (fall year.i 0) (fall index.i 0)] fits)
        (lte (met 3 added.i) 16)
    ==
  =/  set  (skim ?-(-.b %full items.b, %part set.b) ok)
  ::  only ids that we have, and each one once
  =/  del=(list iid:sur)
    ?-  -.b
      %full  ~
      %part  ~(tap in (silt (skim del.b ~(has by items.sh))))
    ==
  ::  a part drops first, so that an id in both stays
  =/  new=fill  (put-all set ?-(-.b %full *fill, %part (del-all del [items.sh bytes.sh ~(wyt by items.sh)])))
  =/  ls  ?-(-.b %full libs.b, %part (~(uni by libs.sh) libs.b))
  =.  sh
    %=  sh
      rev        +(rev.sh)
      items      m.new
      bytes      n.new
      libs       ?:((small ls max-libs) ls ?-(-.b %full ~, %part libs.sh))
      downloads  ?-(-.b %full downloads.b, %part downloads.sh)
      height     ?-(-.b %full ?:(&(?=(^ height.b) (fits u.height.b)) height.b ~), %part height.sh)
    ==
  =.  shelves  (~(put by shelves) who sh)
  :_  state
  ?-  -.b
    %full  (tell [%shelf who `sh])
  ::  the gateway gets what was kept, not what was offered
      %part
    =/  kept  (skim set |=(i=item:sur =(`i (~(get by m.new) iid.i))))
    (tell [%shelf-part who rev.sh libs.sh kept del])
  ==
::
::  asks-we-make
++  ask-out
  |=  [id=@t =pid:sur who=ship o=op:sur]
  ^-  qs
  ?>  (~(has by profiles) pid)
  ?>  &((safe id) (ok-op o) !=(who our.bowl))
  ?<  (~(has by asking) id)
  ::  an ask nobody answered for a long time is forgotten
  =.  asking
    %-  malt
    %+  skim  ~(tap by asking)
    |=  [* a=[=ship at=@da]]
    (lth now.bowl (add at.a ask-ttl))
  ::  only the owner learns that something exists but is hidden
  =/  say
    |=  r=reason:sur
    ^-  qs
    [(tell [%answer id |+?:((is-owner pid) r (public:pol r))]) state]
  =/  sh  (~(get by shelves) who)
  ?.  &(?=(^ sh) =(%live state.u.sh))  (say %revoked)
  =/  open  %-  lent
    %+  skim  ~(val by asking)
    |=  a=[=ship at=@da]
    &(=(ship.a who) (lth now.bowl (add at.a ask-wait)))
  ?:  (gte open max-pending)  (say %busy)
  =/  lim  (lim-of pid)
  =/  can
    |=  [i=iid:sur w=?(%play %load)]
    ^-  (unit reason:sur)
    (judge-in lim who u.sh i w)
  =^  why=(unit reason:sur)  o
    ?+  -.o  [~ o]
      %open  [(can iid.o what.o) o]
    ::
        %art
      =/  ok  (skim iids.o |=(i=iid:sur =(~ (can i %play))))
      [?~(ok `%missing ~) o(iids ok)]
    ==
  ?^  why  (say u.why)
  =.  asking  (~(put by asking) id [who now.bowl])
  :_  state
  :_  ~
  :*  %pass  ~[%ask (scot %p who) id]  %agent  [who %kinora]  %poke
      %kinora-peer  !>(`peer:sur`[%0 %ask id o])
  ==
::  an answer to one of them: from the ship we asked, and only once
::
++  answer-in
  |=  [who=ship id=@t res=result:sur]
  ^-  qs
  =/  a  (~(get by asking) id)
  ?>  &(?=(^ a) =(ship.u.a who))
  =.  asking  (~(del by asking) id)
  =?  res  &(?=(%& -.res) (gth (met 3 p.res) max-body))  |+%error
  [(tell [%answer id res]) state]
::
::  asks-we-get
++  refuse
  |=  [who=ship id=@t r=reason:sur]
  ^-  qs
  [[(send who [%0 %answer id |+(public:pol r)])]~ state]
++  ask-in
  |=  [who=ship id=@t o=op:sur]
  ^-  qs
  ?>  (~(has by shares) who)
  ?>  &((safe id) (ok-op o))
  ?<  (~(has by serving) [who id])
  =.  streams  live
  =/  busy  (gte (count-for who serving) max-pending)
  ::  a slot is freed also when our gateway is away or has no time
  ?:  &(?=(%close -.o) |(busy !(has-sub /gateway)))
    =.  streams  (~(del by streams) [who sid.o])
    [[(send who [%0 %answer id &+'{}'])]~ state]
  ?.  (has-sub /gateway)  (refuse who id %offline)
  ?:  busy  (refuse who id %busy)
  =/  lim  (lim-to who)
  ?-  -.o
      %open
    =/  why  (judge:pol lim our.bowl iid.o (eff-of ~[iid.o]) now.bowl what.o)
    ?^  why  (refuse who id u.why)
    =/  old  (~(get by streams) [who sid.o])
    ?:  &(?=(~ old) (gte (count-for who streams) (open-cap lim)))  (refuse who id %streams)
    =.  streams
      %+  ~(put by streams)  [who sid.o]
      [iid.o what.o ?~(old now.bowl since.u.old) now.bowl]
    (pass-on who id o lim)
  ::
      %more
    =/  st  (~(get by streams) [who sid.o])
    ?~  st  (refuse who id %stopped)
    =/  why  (judge:pol lim our.bowl iid.u.st (eff-of ~[iid.u.st]) now.bowl what.u.st)
    ?^  why
      =.  streams  (~(del by streams) [who sid.o])
      =^  c1  state  (refuse who id u.why)
      [(weld c1 (tell [%stop who sid.o u.why])) state]
    =.  streams  (~(put by streams) [who sid.o] u.st(last now.bowl))
    (pass-on who id o lim)
  ::
      %close
    ?.  (~(has by streams) [who sid.o])  [[(send who [%0 %answer id &+'{}'])]~ state]
    =.  streams  (~(del by streams) [who sid.o])
    (pass-on who id o lim)
  ::
      %art
    =/  e  (eff-of iids.o)
    =/  ok  (skim iids.o |=(i=iid:sur =(~ (judge:pol lim our.bowl i e now.bowl %play))))
    ?~  ok  (refuse who id %missing)
    (pass-on who id o(iids ok) lim)
  ==
++  pass-on
  |=  [who=ship id=@t o=op:sur lim=limits:sur]
  ^-  qs
  =.  serving  (~(put by serving) [who id] o)
  ::  the gateway needs the height, and the titles of a folder can be thousands
  [(tell [%serve id who o lim(items ~)]) state]
::  the gateway answered. Judge again, because things change in between.
::
++  recheck
  |=  [who=ship o=op:sur]
  ^-  (unit reason:sur)
  ?.  (~(has by shares) who)  `%revoked
  =/  lim  (lim-to who)
  ?-  -.o
    %close  ~
  ::
      %open
    ?.  (~(has by streams) [who sid.o])  `%stopped
    (judge:pol lim our.bowl iid.o (eff-of ~[iid.o]) now.bowl what.o)
  ::
      %more
    =/  st  (~(get by streams) [who sid.o])
    ?~  st  `%stopped
    (judge:pol lim our.bowl iid.u.st (eff-of ~[iid.u.st]) now.bowl what.u.st)
  ::
      %art
    =/  e  (eff-of iids.o)
    %+  roll  iids.o
    |=  [i=iid:sur w=(unit reason:sur)]
    ?^(w w (judge:pol lim our.bowl i e now.bowl %play))
  ==
++  serve-out
  |=  [id=@t who=ship res=result:sur]
  ^-  qs
  =/  o  (~(get by serving) [who id])
  ?~  o  `state
  =.  serving  (~(del by serving) [who id])
  =?  res  &(?=(%& -.res) (gth (met 3 p.res) max-body))  |+%error
  =/  why  ?:(?=(%| -.res) ~ (recheck who u.o))
  ?:  &(?=(%& -.res) ?=(~ why))
    [[(send who [%0 %answer id res])]~ state]
  ::  refused, by the gateway or by the second look
  =/  r=reason:sur  ?:(?=(%| -.res) p.res (need why))
  =/  sid  (sid-of u.o)
  =?  streams  &(?=(^ sid) |(?=(%open -.u.o) ?=(%& -.res)))
    (~(del by streams) [who u.sid])
  :_  state
  ;:  weld
    [(send who [%0 %answer id |+(public:pol r)])]~
    ?.  ?=(%& -.res)  ~
    ::  the gateway may have made grants for what must not exist
    ?.  (~(has by shares) who)  (tell [%revoke who &])
    ?~(sid ~ (tell [%stop who u.sid r]))
  ==
::
::  pokes
++  act
  |=  a=action:sur
  ^-  qs
  ?-  -.a
      %library
    ?>  (safe lid.a)
    ::  friends hear of a new name, only for what they see in it
    =/  ids=(list iid:sur)
      ?:  =(`library.a (~(get by libs) lid.a))  ~
      %+  murn  ~(tap by items)
      |=([k=iid:sur i=item:sur] ?:(=(lid.a lid.i) `k ~))
    =/  old  (eff-of ids)
    =.  libs  (~(put by libs) lid.a library.a)
    =.  rev  +(rev)
    [(weld (tell [%catalog rev libs ~ ~]) (part-all ids old)) state]
  ::
      %drop-library
    =/  del=(list iid:sur)
      %+  murn  ~(tap by items)
      |=  [k=iid:sur i=item:sur]
      ?:(=(lid.a lid.i) `k ~)
    =.  state  (forget del)
    =/  gone  (silt del)
    =.  edits  (malt (skip ~(tap by edits) |=([k=iid:sur *] (~(has in gone) k))))
    =.  libs  (~(del by libs) lid.a)
    ::  a new library may get this id, and must not be shared by an old limit
    =/  cut
      |=  l=limits:sur
      ^-  limits:sur
      ?~  libs.l  l
      l(libs `(~(del in u.libs.l) [our.bowl lid.a]))
    =.  profiles
      (~(run by profiles) |=(p=profile:sur p(limits (cut limits.p))))
    =.  shares  (~(run by shares) |=(s=share:sur s(limits (cut limits.s))))
    =.  groups
      (~(run by groups) |=(g=group:sur g(libs (~(del in libs.g) [our.bowl lid.a]))))
    ::  the places of the titles go, as their edits do
    =/  held  (silt (turn del |=(i=iid:sur `ref:sur`[our.bowl i])))
    =.  folders
      (~(run by folders) |=(f=folder:sur f(items (~(dif in items.f) held))))
    =.  rev  +(rev)
    :_  state
    ;:  weld
      (tell [%catalog rev libs ~ del])
      tell-access
      (tell [%shares ~])
      full-all
    ==
  ::
      %items
    ?>  &((lte (lent set.a) 200) (lte (lent del.a) 200))
    ?>  (levy set.a |=(i=item:sur &((safe iid.i) (~(has by libs) lid.i))))
    ?:  &(?=(~ set.a) ?=(~ del.a))  `state
    =/  hit  (silt (weld del.a (turn set.a |=(i=item:sur iid.i))))
    ::  a new film has nothing below it, so a scan that only adds films
    ::  need not walk the whole catalog for each one
    =/  ids
      ?:  ?&  ?=(~ del.a)
              (levy set.a |=(i=item:sur &(?=(%movie kind.i) !(~(has by items) iid.i))))
          ==
        ~(tap in hit)
      ~(tap in (~(gas in hit) (under hit)))
    =/  old  (eff-of ids)
    =.  state  (forget del.a)
    =.  items  (~(gas by items) (turn set.a |=(i=item:sur [iid.i i])))
    =.  rev  +(rev)
    =/  new  (turn set.a |=(i=item:sur (effective:pol i (~(get by edits) iid.i))))
    :_  state
    %+  weld  (tell [%catalog rev libs new del.a])
    (part-all ids old)
  ::
      %edit
    =/  e  (amend:pol (~(gut by edits) iid.a *edit:sur) edit.a keys.a)
    ?>  ?=(^ e)
    (edited (sy ~[iid.a]) (put-edit iid.a u.e edits))
  ::
      %tag
    ?>  (lte (lent iids.a) max-set)
    ?>  (levy ~(tap in add.a) is-label:pol)
    =/  hit  (silt iids.a)
    ?:  =(~ hit)  `state
    %+  edited  hit
    %-  ~(rep in hit)
    |=  [i=iid:sur m=_edits]
    =/  e  (~(gut by m) i *edit:sur)
    ::  one in both is kept, because a tag may be what keeps a child out
    =/  tags  (~(uni in (~(dif in tags.e) del.a)) add.a)
    ?>  (lte ~(wyt in tags) max-tags)
    (put-edit i e(tags tags) m)
  ::
      %art
    ::  a tag becomes a file name and part of a URL
    ?>  |(?=(~ tag.a) &((safe u.tag.a) ?=(^ (rush u.tag.a (star ;~(pose low nud))))))
    =/  e  (~(gut by edits) iid.a *edit:sur)
    =.  art.e  ?~(tag.a (~(del by art.e) kind.a) (~(put by art.e) kind.a u.tag.a))
    (edited (sy ~[iid.a]) (put-edit iid.a e edits))
  ::
      %moved  (moved from.a to.a)
  ::
      %folder
    ?>  &((safe fid.a) (is-label:pol name.a))
    =/  was  lims-to
    =/  old  (~(gut by folders) fid.a *folder:sur)
    =.  folders  (~(put by folders) fid.a old(name name.a, parent parent.a))
    ?>  (lte ~(wyt by folders) max-folders)
    ::  all of them, because what is inside moves with it and gets deeper
    ?>  (levy ~(tap in ~(key by folders)) |=(k=fid:sur (rooted:pol k folders)))
    (access was)
  ::
      %folder-items
    =/  f  (~(got by folders) fid.a)
    ?>  (lte (add (lent add.a) (lent del.a)) max-set)
    ?>  (levy add.a |=(r=ref:sur |((~(has in items.f) r) (fileable r))))
    =/  new  (~(gas in (~(dif in items.f) (silt del.a))) add.a)
    ?>  (lte ~(wyt in new) max-filed)
    ?:  =(new items.f)  `state
    =/  was  lims-to
    =.  folders  (~(put by folders) fid.a f(items new))
    (access was)
  ::
      %drop-folder
    =/  f  (~(get by folders) fid.a)
    ?~  f  `state
    =/  was  lims-to
    =.  folders
      %-  ~(run by (~(del by folders) fid.a))
      |=(k=folder:sur ?:(=(`fid.a parent.k) k(parent parent.u.f) k))
    =.  state  (each-lim real-lim)
    =.  groups  (~(run by groups) |=(g=group:sur g(folders (real folders.g))))
    =^  caz  state  (access was)
    [(weld caz (tell [%shares ~])) state]
  ::
      %group
    =/  g  group.a
    ?>  &((safe gid.a) (is-label:pol name.g))
    ?>  (lte (add ~(wyt in pids.g) ~(wyt in ships.g)) max-members)
    ?>  &((lte ~(wyt in folders.g) max-grants) (few-labels block.g))
    ?>  (levy ~(tap in pids.g) |=(p=pid:sur &((~(has by profiles) p) !(is-owner p))))
    ?>  (levy ~(tap in ships.g) ~(has by shares))
    ::  a new library may get the id of an old one, so only one that is there
    =.  libs.g
      %-  silt
      %+  skim  ~(tap in libs.g)
      |=(l=lref:sur |(!=(ship.l our.bowl) (~(has by libs) lid.l)))
    =/  was  lims-to
    =.  groups  (~(put by groups) gid.a g(folders (real folders.g)))
    ?>  (lte ~(wyt by groups) max-groups)
    (access was)
  ::
      %drop-group
    ?.  (~(has by groups) gid.a)  `state
    =/  was  lims-to
    =.  groups  (~(del by groups) gid.a)
    (access was)
  ::
      %profile
    ?>  &((safe pid.a) |(!=(%owner pid.a) owner.profile.a))
    ?>  (few limits.profile.a)
    ::  an owner has no limits, and would come back without those of a group
    ?>  |(!owner.profile.a !(lien ~(val by groups) |=(g=group:sur (~(has in pids.g) pid.a))))
    =/  new  profile.a(limits (real-lim limits.profile.a))
    =.  profiles  (~(put by profiles) pid.a new)
    =.  rev  +(rev)
    [(tell [%profiles rev]) state]
  ::
      %drop-profile
    ?<  =(%owner pid.a)
    =.  profiles  (~(del by profiles) pid.a)
    =.  later  (~(del by later) pid.a)
    =.  lists  (~(del by lists) pid.a)
    =.  watched
      (malt (skip ~(tap by watched) |=([k=[p=pid:sur r=ref:sur] *] =(p.k pid.a))))
    ::  a new profile with this id must start with nothing
    =.  groups  (~(run by groups) |=(g=group:sur g(pids (~(del in pids.g) pid.a))))
    =.  rev  +(rev)
    [tell-access state]
  ::
      %share
    ?<  =(ship.a our.bowl)
    ?>  (few limits.a)
    ::  a comet has no key to lock a grant to, so the owner must say yes
    ?>  |(comet.a !=(%pawn (clan:title ship.a)))
    =/  old  (~(get by shares) ship.a)
    =/  new=share:sur
      [(real-lim limits.a) ?~(old | accepted.u.old) comet.a ?~(old now.bowl since.u.old)]
    =.  shares  (~(put by shares) ship.a new)
    :_  state
    ;:  weld
      (timer ship.a ?~(old ~ until.limits.u.old) until.limits.a)
      [(send ship.a [%0 %invite ~])]~
      (full ship.a)
      (tell [%shares ~])
    ==
  ::
      %unshare  (drop-share ship.a %.y)
  ::
      %accept
    =/  sh  (~(got by shelves) ship.a)
    ?:  =(%live state.sh)  `state
    =.  shelves  (~(put by shelves) ship.a sh(state %live))
    :_  state
    ;:  weld
      [(send ship.a [%0 %accept ~])]~
      (subscribe ship.a)
      (tell [%shelf ship.a `(~(got by shelves) ship.a)])
    ==
  ::
      %leave
    ?.  (~(has by shelves) ship.a)  `state
    =.  shelves  (~(del by shelves) ship.a)
    =^  c1  state  (fail-asks ship.a %revoked)
    =^  c2  state  (lose ship.a)
    :_  state
    ;:  weld
      [(send ship.a [%0 %leave ~])]~
      (unsub ship.a)
      c1
      c2
      (tell [%shelf ship.a ~])
    ==
  ::
      %progress
    ?>  (~(has by profiles) pid.a)
    =/  old  (~(get by watched) [pid.a ref.a])
    =/  was  ?~(old | done.u.old)
    =/  plays  ?~(old 0 plays.u.old)
    ::  past the mark it counts once, and the position is cleared
    =/  fin  &((gth duration.a 0) (gte (mul pos.a 100) (mul duration.a done-pct)))
    =/  new=watch:sur
      ?:  fin  [0 duration.a & ?:(was plays +(plays)) now.bowl]
      [pos.a duration.a was plays now.bowl]
    =.  watched  (~(put by watched) [pid.a ref.a] new)
    [(tell [%watch pid.a ref.a `new]) state]
  ::
      %watched
    ?>  (~(has by profiles) pid.a)
    =/  refs  refs.a
    =|  caz=(list card)
    |-  ^-  qs
    ?~  refs  [caz state]
    =/  k  [pid.a i.refs]
    =/  old  (~(get by watched) k)
    =/  new=(unit watch:sur)
      ?.  done.a  ~
      =/  plays  ?~(old 0 plays.u.old)
      `[0 ?~(old 0 duration.u.old) & ?:(&(?=(^ old) done.u.old) plays +(plays)) now.bowl]
    =.  watched  ?~(new (~(del by watched) k) (~(put by watched) k u.new))
    $(refs t.refs, caz (weld caz (tell [%watch pid.a i.refs new])))
  ::
      %later
    ?>  (~(has by profiles) pid.a)
    =/  rest  (skip (~(gut by later) pid.a ~) |=(r=ref:sur =(r ref.a)))
    =/  new  ?:(on.a [ref.a rest] rest)
    =.  later  ?~(new (~(del by later) pid.a) (~(put by later) pid.a new))
    [(tell [%lists pid.a]) state]
  ::
      %playlist
    ?>  &((~(has by profiles) pid.a) (safe id.a))
    =/  old  (~(gut by lists) pid.a ~)
    ?>  |((~(has by old) id.a) (lth ~(wyt by old) max-lists))
    =.  lists
      (~(put by lists) pid.a (~(put by (~(gut by lists) pid.a ~)) id.a playlist.a))
    [(tell [%lists pid.a]) state]
  ::
      %drop-playlist
    ?>  (~(has by profiles) pid.a)
    =.  lists
      (~(put by lists) pid.a (~(del by (~(gut by lists) pid.a ~)) id.a))
    [(tell [%lists pid.a]) state]
  ::
      %room       (room-start +.a)
      %room-end   (room-end +.a)
      %room-hide  (room-hide +.a)
      %beat       (beat-out +.a)
  ::
      %ask    (ask-out id.a pid.a ship.a op.a)
      %serve  (serve-out id.a ship.a result.a)
  ::
      %stop
    ?.  (~(has by streams) [ship.a sid.a])  `state
    =.  streams  (~(del by streams) [ship.a sid.a])
    :_  state
    [(send ship.a [%0 %stop sid.a %stopped]) (tell [%stop ship.a sid.a %stopped])]
  ==
::
::  watching together, docs/TOGETHER.md. The rules are in lib/kinora-room.
::
::  a live share, in either direction
++  linked
  |=  who=ship
  ^-  ?
  =/  sh  (~(get by shares) who)
  =/  sf  (~(get by shelves) who)
  ?|  &(?=(^ sh) accepted.u.sh !(lapsed u.sh))
      &(?=(^ sf) =(%live state.u.sf))
  ==
::  may this profile play this film
++  can-play
  |=  [=pid:sur r=ref:sur]
  ^-  ?
  ?.  (~(has by profiles) pid)  |
  =/  [why=(unit reason:sur) *]  (may pid ship.r iid.r %play)
  ?=(~ why)
++  view-of
  |=  [id=@t r=room:sur]
  ^-  view:sur
  :*  our.bowl  id  `ref.r  `by.r  open.r  play.r  (pos-at:rm r now.bowl)
      ~(tap by (seats:rm r))  ~(tap in (hold-ships:rm r))
  ==
++  visit-view
  |=  [host=ship id=@t v=visit:sur]
  ^-  view:sur
  :*  host  id  `ref.v  ~  open.v  play.v
      (drift:rm &(play.v =(~ hold.v)) pos.v at.v now.bowl)
      ~(tap by seats.v)  ~(tap in hold.v)
  ==
++  place-msg
  |=  [id=@t r=room:sur]
  ^-  peer:sur
  :*  %0  %place  id  play.r  (pos-at:rm r now.bowl)  open.r
      ~(tap by (seats:rm r))  ~(tap in (hold-ships:rm r))
  ==
::  the rooms that this profile may join. An owner also learns of the films
::  that are not shared with us, without their ref.
::
++  rooms-for
  |=  =pid:sur
  ^-  (list view:sur)
  =/  all=(list view:sur)
    %+  weld
      (turn ~(tap by rooms) |=([id=@t r=room:sur] (view-of id r)))
    (turn ~(tap by visits) |=([k=[s=ship id=@t] v=visit:sur] (visit-view s.k id.k v)))
  %+  murn  all
  |=  v=view:sur
  ?~  ref.v  ~
  =/  w  (may pid ship.u.ref.v iid.u.ref.v %play)
  ?:  ?=(~ -.w)  `v
  ?.((is-owner pid) ~ `v(ref ~))
++  changed
  |=  [a=room:sur b=room:sur]
  ^-  ?
  !=((sig:rm a now.bowl) (sig:rm b now.bowl))
::  a room changed: the gateway and every ship with a seat hear of it
::
++  shout
  |=  [id=@t r=room:sur]
  ^-  (list card)
  %+  weld  (tell [%room (view-of id r)])
  %+  turn  (skip ~(tap in ~(key by (seats:rm r))) |=(s=ship =(s our.bowl)))
  |=(s=ship (send s (place-msg id r)))
++  end-room
  |=  [id=@t r=room:sur]
  ^-  qs
  =.  rooms  (~(del by rooms) id)
  :_  state
  %+  weld  (tell [%room-over our.bowl id])
  (turn ~(tap in ships.r) |=(s=ship (send s [%0 %room-over id])))
::  a device beats on a room of ours: our own, or from a ship in it
::
++  beat-in
  |=  [who=ship id=@t d=dev:sur act=beat-act:sur wait=?]
  ^-  qs
  =/  r  (~(got by rooms) id)
  =/  n  (beat:rm r who d act wait our.bowl now.bowl)
  ?~  n  ~|(%no-beat !!)
  =.  rooms  (~(put by rooms) id u.n)
  :_  state
  ?:  (changed r u.n)  (shout id u.n)
  ?:  =(who our.bowl)  (tell [%room (view-of id u.n)])
  [(send who (place-msg id u.n))]~
++  room-start
  |=  [id=@t =pid:sur d=dev:sur r=ref:sur ships=(set ship) open=?]
  ^-  qs
  =/  pr  (~(got by profiles) pid)
  ?>  &((ok-id:rm id) (ok-dev:rm d) (safe iid.r) (ok-ship:rm ship.r))
  ?<  (~(has by rooms) id)
  ?>  (lth ~(wyt by rooms) max-rooms:rm)
  ?>  |(owner.pr =(~ ships))
  ?>  (lte ~(wyt in ships) max-ships:rm)
  ?>  (levy ~(tap in ships) |=(s=ship &((ok-ship:rm s) !=(s our.bowl) (linked s))))
  ?>  (can-play pid r)
  =/  new  (start:rm r pid d open ships our.bowl now.bowl)
  =.  rooms  (~(put by rooms) id new)
  :_  state
  %+  weld  (tell [%room (view-of id new)])
  (turn ~(tap in ships) |=(s=ship (send s [%0 %room id r])))
++  room-end
  |=  [id=@t =pid:sur d=dev:sur]
  ^-  qs
  =/  r  (~(got by rooms) id)
  ?>  |(=(d by.r) owner:(~(got by profiles) pid))
  (end-room id r)
++  room-hide
  |=  [host=ship id=@t]
  ^-  qs
  ?.  (~(has by visits) [host id])  `state
  =.  visits  (~(del by visits) [host id])
  [(tell [%room-over host id]) state]
::  our own device beats: on a room of ours, or on a visit
::
++  beat-out
  |=  [host=ship id=@t =pid:sur d=dev:sur act=beat-act:sur wait=?]
  ^-  qs
  ?>  &((ok-id:rm id) (ok-dev:rm d) (~(has by profiles) pid))
  ?>  ?|(?=(@ act) (lte pos.act max-pos:rm))
  =/  film=ref:sur
    ?:  =(host our.bowl)  ref:(~(got by rooms) id)
    ref:(~(got by visits) [host id])
  ?>  |(?=(%leave act) (can-play pid film))
  ?:  =(host our.bowl)  (beat-in our.bowl id d act wait)
  ?>  (linked host)
  [[(send host [%0 %beat id d act wait])]~ state]
::  an invitation: at most 8 from a ship and 128 in all, and a repeat is ignored
::
++  invite-in
  |=  [who=ship id=@t r=ref:sur]
  ^-  qs
  ?>  &((linked who) (ok-id:rm id) (safe iid.r) (ok-ship:rm ship.r))
  ?:  (~(has by visits) [who id])  `state
  ?>  (lth (count-for who visits) max-invites:rm)
  ?>  (lth ~(wyt by visits) max-visits:rm)
  =/  v=visit:sur  [r | 0 | ~ ~ now.bowl]
  =.  visits  (~(put by visits) [who id] v)
  [(tell [%room (visit-view who id v)]) state]
++  over-in
  |=  [who=ship id=@t]
  ^-  qs
  (room-hide who id)
::  the place from the room's ship. Only a ship that invited us can send it.
::
++  place-in
  |=  [who=ship id=@t play=? pos=@ud open=? seats=(list [=ship n=@ud]) hold=(list ship)]
  ^-  qs
  =/  v  (~(get by visits) [who id])
  ?.  &(?=(^ v) (linked who))  `state
  ?>  ?&  (lte pos max-pos:rm)
          (lte (lent seats) max-ships:rm)
          (lte (lent hold) max-ships:rm)
          (levy seats |=([s=ship n=@ud] &((ok-ship:rm s) (lte n max-devs:rm))))
          (levy hold ok-ship:rm)
      ==
  =/  new=visit:sur  [ref.u.v play pos open (malt seats) (silt hold) now.bowl]
  =.  visits  (~(put by visits) [who id] new)
  [(tell [%room (visit-view who id new)]) state]
::  a ship is no more a friend: its seats, invitations and visits go
::
++  lose
  |=  who=ship
  ^-  qs
  =/  mine  |=([k=[s=ship @t] *] =(s.k who))
  =/  gone  (skim ~(tap by visits) mine)
  =.  visits  (malt (skip ~(tap by visits) mine))
  =/  l  ~(tap by rooms)
  =/  cards=(list card)
    (zing (turn gone |=([k=[s=ship id=@t] *] (tell [%room-over s.k id.k]))))
  |-  ^-  qs
  ?~  l  [cards state]
  =/  r=room:sur  +.i.l
  =/  n  (drop-ship:rm r who now.bowl)
  =.  rooms  (~(put by rooms) -.i.l n)
  $(l t.l, cards ?.((changed r n) cards (weld cards (shout -.i.l n))))
::  the next moment at which a room ends something by itself
::
++  next-wake
  ^-  (unit @da)
  %+  roll  ~(val by rooms)
  |=  [r=room:sur u=(unit @da)]
  =/  t  (next:rm r)
  ?~(u `t `(min u.u t))
::  a visit that outlives any room: its host lost the room-over
::
++  age-visits
  ^-  qs
  =/  old=(list [ship @t])
    %+  murn  ~(tap by visits)
    |=  [k=[ship @t] v=visit:sur]
    ^-  (unit [ship @t])
    ?:((lte (add at.v live-for:rm) now.bowl) `k ~)
  =.  visits  (malt (skip ~(tap by visits) |=([k=[ship @t] *] ?=(^ (find ~[k] old)))))
  :_  state
  ^-  (list card)
  (zing (turn old |=(k=[ship @t] (tell [%room-over -.k +.k]))))
::  after every event: what is due in a room happens, a room that cannot be
::  played any more ends, and the one timer follows the next deadline. was is
::  the deadline that the timer is set to.
::
++  settle
  |=  [was=(unit @da) q=qs]
  ^-  qs
  =.  state  +.q
  =/  l  ~(tap by rooms)
  =|  cards=(list card)
  |-  ^-  qs
  ?~  l
    =^  aged  state  age-visits
    =/  new  next-wake
    =/  swap=(list card)
      ?:  =(was new)  ~
      %+  weld
        ^-  (list card)  ?~(was ~ [%pass /room %arvo %b %rest u.was]~)
      ^-  (list card)  ?~(new ~ [%pass /room %arvo %b %wait u.new]~)
    :_  state
    :(weld -.q cards aged swap)
  =/  id=@t  -.i.l
  =/  r=room:sur  +.i.l
  =/  n  (tick:rm r now.bowl)
  ?:  |(?=(~ n) !(can-play pid.r ref.r))
    =^  c  state  (end-room id r)
    $(l t.l, cards (weld cards c))
  =.  rooms  (~(put by rooms) id u.n)
  $(l t.l, cards ?.((changed r u.n) cards (weld cards (shout id u.n))))
++  up4
  |=  s=state-3:sur
  ^-  state-4:sur
  :*  %4  rev.s  libs.s  items.s  edits.s  profiles.s  shares.s  shelves.s
      watched.s  later.s  lists.s  streams.s  serving.s  asking.s  ~  ~
  ==
++  up5
  |=  s=state-4:sur
  ^-  state-5:sur
  s(- %5, rooms (~(run by rooms.s) from-4:rm))
::  folders and groups come, and nobody's access changes
::
++  up6
  |=  s=state-5:sur
  ^-  state-6:sur
  =/  lim
    |=  l=limits-5:sur
    ^-  limits:sur
    :*  libs.l  items.l  age.l  unrated.l  allow.l  block.l
        downloads.l  height.l  streams.l  until.l  ~
    ==
  :*  %6  rev.s  libs.s  items.s
      %-  ~(run by edits.s)
      |=  e=edit-5:sur
      ^-  edit:sur
      :*  title.e  sort.e  year.e  rating.e  labels.e  summary.e  genres.e
          collections.e  ~  ~  ~  ~  ~  ~  ~
      ==
      (~(run by profiles.s) |=(p=profile-5:sur `profile:sur`p(limits (lim limits.p))))
      (~(run by shares.s) |=(h=share-5:sur `share:sur`h(limits (lim limits.h))))
      shelves.s  watched.s  later.s  lists.s  streams.s  serving.s  asking.s
      rooms.s  visits.s  ~  ~
  ==
::  the owner's edits stay: a disk that was away comes back with the same
::  ids, and an edit may be the rating that keeps a film from a child
::
++  forget
  |=  del=(list iid:sur)
  ^+  state
  ?~  del  state
  =/  gone  (silt del)
  =.  items  (malt (skip ~(tap by items) |=([k=iid:sur *] (~(has in gone) k))))
  state
::
::  what another ship may tell us
::
++  peer
  |=  [who=ship p=peer:sur]
  ^-  qs
  =/  b  +.p
  ?-  -.b
      %invite
    =/  old  (~(get by shelves) who)
    ?:  &(?=(^ old) !=(%gone state.u.old))  `state
    =/  cap  ?-((kin who) %pawn max-comets, %earl max-moons, %other max-invites)
    ?:  (gte (invited-near who) cap)  ~|(%too-many-invites !!)
    =/  new=shelf:sur  [%invited ~ ~ | ~ now.bowl 0 0]
    =.  shelves  (~(put by shelves) who new)
    [(tell [%shelf who `new]) state]
  ::
      %accept
    =/  sh  (~(got by shares) who)
    ?:  accepted.sh  `state
    =.  shares  (~(put by shares) who sh(accepted &))
    [(tell [%shares ~]) state]
  ::
      %leave   (drop-share who %.n)
      %revoke  (mark-gone who)
      %ask     (ask-in who id.b op.b)
      %answer  (answer-in who id.b result.b)
  ::
      %stop
    ?.  &((~(has by shelves) who) (safe sid.b))  `state
    [(tell [%stop who sid.b why.b]) state]
  ::
      %room       (invite-in who id.b ref.b)
      %room-over  (over-in who id.b)
      %place      (place-in who +.b)
      %beat
    ?>  &((linked who) (ok-id:rm id.b) (ok-dev:rm dev.b))
    (beat-in who id.b dev.b act.b wait.b)
  ==
::  the gateway went away or came back: nobody will answer these
::
++  flush
  |=  why=reason:sur
  ^-  qs
  =/  l  ~(tap by serving)
  =.  serving  ~
  =.  streams
    %-  ~(rep in (silt l))
    |=  [[k=[s=ship id=@t] o=op:sur] out=_streams]
    ?.(?=(%open -.o) out (~(del by out) [s.k sid.o]))
  :_  state
  (turn l |=([k=[s=ship id=@t] *] (send s.k [%0 %answer id.k |+why])))
--
