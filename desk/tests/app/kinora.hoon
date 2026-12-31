::  tests for the agent. No ship is needed.
::
::    Two ships, ~fed (the host) and ~pel (the viewer), each an agent door
::    and a harness bowl. +route carries every card from one to the other
::    the way gall would, so a test reads as the exchange it checks.
::
/-  sur=kinora
/+  *test-agent, pol=kinora-policy, rm=kinora-room, js=kinora-json
/=  agent  /app/kinora
|%
+$  world  (map ship state)
+$  left   (list [from=ship =card])     ::  cards that went nowhere
++  fed  ~fed
++  pel  ~pel
++  nec  ~nec
++  t0   ~2026.6.1
++  lim
  ^-  limits:sur
  =/  l=limits:sur  no-limits:pol
  l(age `13, unrated %.n)
++  lims
  |=  [s=(unit @ud) u=(unit @da)]
  ^-  limits:sur
  =/  l=limits:sur  lim
  l(streams s, until u)
++  mk
  |=  [id=@t rating=(unit @t)]
  ^-  item:sur
  [id %movies %movie ~ ~ id id ~ rating ~ ~ ~ ~ '' '' '' '' 0 1.080 ~2026.1.1 ~]
++  to-r
  ^-  edit:sur
  =/  e=edit:sur  *edit:sur
  e(rating `'R')
::  what version 5 had, for the tests of an upgrade
::
++  old-lim
  |=  l=limits:sur
  ^-  limits-5:sur
  :*  libs.l  items.l  age.l  unrated.l  allow.l  block.l
      downloads.l  height.l  streams.l  until.l
  ==
++  old-edit
  |=  e=edit:sur
  ^-  edit-5:sur
  [title.e sort.e year.e rating.e labels.e summary.e genres.e collections.e]
++  down
  |=  s=state-6:sur
  ^-  state-5:sur
  :*  %5  rev.s  libs.s  items.s  (~(run by edits.s) old-edit)
      (~(run by profiles.s) |=(p=profile:sur `profile-5:sur`p(limits (old-lim limits.p))))
      (~(run by shares.s) |=(h=share:sur `share-5:sur`h(limits (old-lim limits.h))))
      shelves.s  watched.s  later.s  lists.s  streams.s  serving.s  asking.s
      rooms.s  visits.s
  ==
++  ok
  |=  [n=@tas c=?]
  ^-  tang
  ?:(c ~ ~[leaf+"failed: {(trip n)}"])
::  one ship, started
::
++  boot
  |=  who=ship
  ^-  state
  =/  m  (mare ,(list card))
  =/  f=form:m
    ;<  ~  bind:m  (jab-bowl |=(b=bowl b(our who)))
    (do-init %kinora agent)
  =/  r  (f %*(. *state agent skeleton))
  ?>  ?=(%& -.r)
  state.p.r
++  sav
  |=  [w=world who=ship]
  ^-  state-6:sur
  =/  s  (~(got by w) who)
  !<(state-6:sur ~(on-save agent.s bowl.s))
::  one step on one ship. A crash is a ~.
::
++  run
  |=  [w=world who=ship src=ship now=@da f=(form-raw (list card))]
  ^-  (unit [(list card) world])
  =/  s=state  (~(got by w) who)
  =/  r  (f s(bowl bowl.s(src src, now now)))
  ?:  ?=(%| -.r)  ~
  `[out.p.r (~(put by w) who state.p.r)]
++  fan
  |=  [who=ship now=@da r=(unit [(list card) world])]
  ^-  [left world]
  ?~  r  ~|(%crashed !!)
  (route +.u.r who now -.u.r)
++  go
  |=  [w=world who=ship now=@da a=action:sur]
  ^-  [left world]
  (fan who now (run w who who now (do-poke %kinora-action !>(a))))
++  gw
  |=  [w=world who=ship now=@da]
  ^-  [left world]
  (fan who now (run w who who now (do-watch /gateway)))
++  has-sup
  |=  [w=world host=ship pax=path who=ship]
  ^-  ?
  (~(any by sup.bowl:(~(got by w) host)) |=([s=ship q=path] &(=(s who) =(q pax))))
++  has-wex
  |=  [w=world sub=ship =wire host=ship]
  ^-  ?
  (~(has by wex.bowl:(~(got by w) sub)) [wire [host %kinora]])
++  sign
  |=  [w=world sub=ship host=ship now=@da =wire sg=sign:agent:gall]
  ^-  [left world]
  (fan sub now (run w sub host now (do-agent wire [host %kinora] sg)))
++  facts
  |=  [w=world sub=ship host=ship now=@da =wire cs=(list card)]
  ^-  [left world]
  =|  out=left
  |-  ^-  [left world]
  ?~  cs  [out w]
  ?.  ?=([%give %fact ~ *] i.cs)  $(cs t.cs)
  =^  more  w  (sign w sub host now wire [%fact cage.p.i.cs])
  $(cs t.cs, out (weld out more), w w)
::  what gall would do with each card
::
++  route
  |=  [w=world from=ship now=@da cs=(list card)]
  ^-  [left world]
  =|  out=left
  |-  ^-  [left world]
  ?~  cs  [out w]
  =^  more  w  (one w from now i.cs)
  $(cs t.cs, out (weld out more), w w)
++  one
  |=  [w=world from=ship now=@da c=card]
  ^-  [left world]
  ?+  c  [~[[from c]] w]
      [%pass * %agent * %poke *]
    =/  to=ship  ship.q.c
    =/  r  (run w to from now (do-poke p.cage.task.q.c q.cage.task.q.c))
    ?~  r  (sign w from to now p.c [%poke-ack `~[leaf+"nack"]])
    (route +.u.r to now -.u.r)
  ::
      [%pass * %agent * %watch *]
    =/  to=ship  ship.q.c
    =/  r  (run w to from now (do-watch path.task.q.c))
    ?~  r  (sign w from to now p.c [%watch-ack `~[leaf+"nack"]])
    =/  cs=(list card)  -.u.r
    =/  rest  (skip cs |=(x=card ?=([%give %fact ~ *] x)))
    =^  l1  w  (sign +.u.r from to now p.c [%watch-ack ~])
    =^  l2  w  (facts w from to now p.c cs)
    =^  l3  w  (route w to now rest)
    [:(weld l1 l2 l3) w]
  ::
      [%pass * %agent * %leave *]
    =/  to=ship  ship.q.c
    =/  pax=path  [%shelf (scot %p from) ~]
    ?.  (has-sup w to pax from)  [~ w]
    (fan to now (run w to from now (do-leave pax)))
  ::
      [%give %fact [[%shelf @ ~] ~] *]
    =/  sub=ship  (slav %p i.t.i.paths.p.c)
    =/  pax=path  i.paths.p.c
    ?.  (has-sup w from pax sub)  [~ w]
    (sign w sub from now [%shelf (scot %p from) ~] [%fact cage.p.c])
  ::
      [%give %kick *]
    ?~  ship.p.c  [~ w]
    =/  wir=wire  [%shelf (scot %p from) ~]
    ?.  (has-wex w u.ship.p.c wir from)  [~ w]
    (sign w u.ship.p.c from now wir [%kick ~])
  ==
::  what the agents and the gateway saw
::
++  ups-c
  |=  cs=(list card)
  ^-  (list update:sur)
  %+  murn  cs
  |=  c=card
  ?.  ?=([%give %fact *] c)  ~
  ?.  &(=(~[/gateway] paths.p.c) =(%kinora-update p.cage.p.c))  ~
  `!<(update:sur q.cage.p.c)
++  ups
  |=  [l=left who=ship]
  ^-  (list update:sur)
  %-  ups-c
  (murn l |=([f=ship c=card] ?:(=(f who) `c ~)))
++  peers
  |=  cs=(list card)
  ^-  (list [ship peer:sur])
  %+  murn  cs
  |=  c=card
  ?.  ?=([%pass * %agent * %poke *] c)  ~
  ?.  =(%kinora-peer p.cage.task.q.c)  ~
  `[ship.q.c !<(peer:sur q.cage.task.q.c)]
++  peek
  |=  [w=world who=ship src=ship p=path]
  ^-  (unit (unit cage))
  =/  s  (~(got by w) who)
  (~(on-peek agent.s bowl.s(src src)) p)
++  jsn
  |=  [w=world who=ship p=path]
  ^-  json
  =/  r  (peek w who who p)
  ?>  ?=([~ ~ *] r)
  ?>  =(%json p.u.u.r)
  !<(json q.u.u.r)
::  both ships, a library, two films, a shelf for ~pel (age 13 or below)
::  that ~pel accepted, and a gateway on each ship
::
++  mk-base
  |=  gate=?
  ^-  world
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)] [pel (boot pel)]])
  =^  l  w  (go w fed t0 [%library 'movies' ['Movies' %movie]])
  =^  l  w  (go w fed t0 [%items ~[(mk 'a1' `'PG') (mk 'b1' `'R')] ~])
  =^  l  w  ?.(gate [~ w] (gw w fed t0))
  =^  l  w  ?.(gate [~ w] (gw w pel t0))
  =^  l  w  (go w fed t0 [%share pel lim %.n])
  =^  l  w  (go w pel t0 [%accept fed])
  w
++  base  (mk-base %.y)
++  ask1
  ^-  action:sur
  [%ask 'q1' %owner fed [%open 's1' 'a1' %play '{}']]
++  peer-answer
  |=  [id=@t r=result:sur]
  ^-  vase
  !>(`peer:sur`[%0 %answer id r])
::
::  state
::
++  test-init-owner
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  caz=(list card)  bind:m  (do-init %kinora agent)
  ;<  ~                bind:m  (ex-cards caz ~)
  ;<  v=vase           bind:m  get-save
  =/  s  !<(state-6:sur v)
  ;<  ~                bind:m  (ex-equal !>(=(1 ~(wyt by profiles.s))) !>(%.y))
  (ex-equal !>(owner:(~(got by profiles.s) %owner)) !>(%.y))
++  test-upgrade-from-state-0
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  *                bind:m  (do-init %kinora agent)
  ;<  caz=(list card)  bind:m  (do-load agent `!>(`state-0:sur`[%0 4]))
  ;<  ~                bind:m  (ex-cards caz ~)
  ;<  v=vase           bind:m  get-save
  =/  s  !<(state-6:sur v)
  ;<  ~                bind:m  (ex-equal !>(-.s) !>(%6))
  (ex-equal !>((~(has by profiles.s) %owner)) !>(%.y))
++  test-upgrade-from-state-1
  =/  it  (mk 'a1' `'PG')
  =/  old=state-1:sur  *state-1:sur
  =.  shelves.old
    (~(put by shelves.old) fed [%live ~ (~(put by *(map iid:sur item:sur)) 'a1' it) %.y ~ t0])
  =.  rev.old  7
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  *                bind:m  (do-init %kinora agent)
  ;<  caz=(list card)  bind:m  (do-load agent `!>(old))
  ;<  ~                bind:m  (ex-cards caz ~)
  ;<  v=vase           bind:m  get-save
  =/  s  !<(state-6:sur v)
  =/  sh  (~(got by shelves.s) fed)
  ;<  ~                bind:m  (ex-equal !>([-.s rev.s]) !>([%6 7]))
  ;<  ~                bind:m  (ex-equal !>([rev.sh bytes.sh]) !>([0 (met 3 (jam it))]))
  (ex-equal !>(items.sh) !>(items:(~(got by shelves.old) fed)))
++  test-upgrade-from-state-2
  =/  it  (mk 'a1' `'PG')
  =/  old=state-2:sur  *state-2:sur
  =.  rev.old  9
  =.  items.old  (~(put by items.old) 'a1' it)
  =.  libs.old  (~(put by libs.old) 'movies' ['Movies' %movie])
  =.  shelves.old
    (~(put by shelves.old) fed [%live ~ (~(put by *(map iid:sur item:sur)) 'a1' it) %.y ~ t0 5 77])
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  *                bind:m  (do-init %kinora agent)
  ;<  caz=(list card)  bind:m  (do-load agent `!>(old))
  ;<  ~                bind:m  (ex-cards caz ~)
  ;<  v=vase           bind:m  get-save
  =/  s  !<(state-6:sur v)
  ;<  ~                bind:m  (ex-equal !>(-.s) !>(%6))
  ;<  ~                bind:m  (ex-equal !>([rev.s libs.s items.s shelves.s watched.s later.s lists.s streams.s serving.s asking.s]) !>([rev.old libs.old items.old shelves.old watched.old later.old lists.old streams.old serving.old asking.old]))
  ;<  ~                bind:m  (ex-equal !>([rooms.s visits.s]) !>(`[(map @t room:sur) (map [ship @t] visit:sur)]`[~ ~]))
  ::  and a music library is now a library
  ;<  *                bind:m  (do-poke %kinora-action !>(`action:sur`[%library 'tunes' ['Tunes' %music]]))
  ;<  v2=vase          bind:m  get-save
  (ex-equal !>((~(get by libs:!<(state-6:sur v2)) 'tunes')) !>(`(unit library:sur)``['Tunes' %music]))
++  test-save-and-load
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  *                bind:m  (do-init %kinora agent)
  ;<  *                bind:m  (do-poke %kinora-action !>(`action:sur`[%library 'movies' ['Movies' %movie]]))
  ;<  before=vase      bind:m  get-save
  ;<  *                bind:m  (do-load agent ~)
  ;<  after=vase       bind:m  get-save
  (ex-equal after before)
++  test-no-fact-for-nobody
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)]])
  =^  l  w  (go w fed t0 [%library 'movies' ['Movies' %movie]])
  =^  l2  w  (go w fed t0 [%items ~[(mk 'a1' `'PG')] ~])
  (ok %nothing-sent &(?=(~ l) ?=(~ l2)))
::
::  who may do what
::
++  test-foreign-poke-of-an-action
  =/  w  base
  =/  a=action:sur  [%unshare pel]
  (ok %refused ?=(~ (run w fed pel t0 (do-poke %kinora-action !>(a)))))
++  test-unknown-peer-version
  =/  w  base
  =/  r  (run w pel fed t0 (do-poke %kinora-peer !>([%1 %invite ~])))
  (ok %nacked ?=(~ r))
++  test-peer-poke-from-ourselves
  =/  w  base
  =/  p=peer:sur  [%0 %invite ~]
  (ok %refused ?=(~ (run w fed fed t0 (do-poke %kinora-peer !>(p)))))
++  test-foreign-watches
  =/  w  base
  =/  gate  (run w fed pel t0 (do-watch /gateway))
  =/  other  (run w fed pel t0 (do-watch /shelf/'~nec'))
  =/  stranger  (run w fed nec t0 (do-watch /shelf/'~nec'))
  =/  odd  (run w fed pel t0 (do-watch /bogus))
  ;:  weld
    (ok %gateway ?=(~ gate))
    (ok %others-shelf ?=(~ other))
    (ok %no-share ?=(~ stranger))
    (ok %unknown-path ?=(~ odd))
  ==
++  test-foreign-scry
  =/  w  base
  ;:  weld
    (ok %foreign ?=(~ (peek w fed pel /x/state)))
    (ok %ours ?=([~ ~ *] (peek w fed fed /x/state)))
    (ok %unknown ?=(~ (peek w fed fed /x/nothing)))
  ==
++  test-scries-are-json
  =/  w  base
  =/  cat  (jsn w fed /x/catalog)
  ?>  ?=([%o *] cat)
  =/  its  (~(got by p.cat) 'items')
  =/  vis  (jsn w fed /x/visible/owner)
  =/  vis-pel  (jsn w pel /x/visible/owner)
  =/  may  (jsn w fed /x/may/owner/'~fed'/a1/play)
  ;:  weld
    (ok %two-items ?=([%a [* [* ~]]] its))
    (ok %visible ?=([%o *] vis))
    (ok %shelf-seen ?=([%o *] vis-pel))
    (ok %may ?=([%o *] may))
    (ok %no-profile ?=(~ (peek w fed fed /x/visible/nobody)))
    (ok %shelves ?=([%o *] (jsn w pel /x/shelves)))
    (ok %shares ?=([%o *] (jsn w fed /x/shares)))
    (ok %streams ?=([%a *] (jsn w fed /x/streams)))
    (ok %profiles ?=([%o *] (jsn w fed /x/profiles)))
  ==
::
::  a share, an invitation, the shelf
::
++  test-share-and-shelf
  =/  w  base
  =/  h  (sav w fed)
  =/  v  (sav w pel)
  =/  sh  (~(got by shelves.v) fed)
  ;:  weld
    (ok %accepted accepted:(~(got by shares.h) pel))
    (ok %live =(%live state.sh))
    (ok %sees-a1 (~(has by items.sh) 'a1'))
    (ok %not-b1 !(~(has by items.sh) 'b1'))
    (ok %library (~(has by libs.sh) 'movies'))
    (ok %downloads downloads.sh)
    (ok %subscribed (has-sup w fed /shelf/'~pel' pel))
    (ok %our-wire (has-wex w pel /shelf/'~fed' fed))
  ==
++  test-invite-waits-for-accept
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)] [pel (boot pel)]])
  =^  l  w  (go w fed t0 [%share pel lim %.n])
  =/  sh  (~(got by shelves:(sav w pel)) fed)
  ;:  weld
    (ok %invited =(%invited state.sh))
    (ok %empty =(~ items.sh))
    (ok %not-accepted !accepted:(~(got by shares:(sav w fed)) pel))
    (ok %no-watch !(has-sup w fed /shelf/'~pel' pel))
  ==
++  test-comet-needs-the-flag
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)]])
  =/  comet=ship  (add (bex 64) 7)
  =/  a=action:sur  [%share comet lim %.n]
  =/  b=action:sur  [%share comet lim %.y]
  ;:  weld
    (ok %refused ?=(~ (run w fed fed t0 (do-poke %kinora-action !>(a)))))
    (ok %allowed ?=(^ (run w fed fed t0 (do-poke %kinora-action !>(b)))))
  ==
++  test-new-item-and-hidden-item
  =/  w  base
  =^  l  w  (go w fed t0 [%items ~[(mk 'c1' `'PG')] ~])
  =/  s1  (~(got by shelves:(sav w pel)) fed)
  ::  a rescan made it an R: it must go from the friend's shelf
  =^  l  w  (go w fed t0 [%items ~[(mk 'c1' `'R')] ~])
  =/  s2  (~(got by shelves:(sav w pel)) fed)
  =^  l  w  (go w fed t0 [%items ~[(mk 'd1' `'R')] ~])
  =/  s3  (~(got by shelves:(sav w pel)) fed)
  =^  l  w  (go w fed t0 [%items ~ ~['a1']])
  =/  s4  (~(got by shelves:(sav w pel)) fed)
  ;:  weld
    (ok %appears (~(has by items.s1) 'c1'))
    (ok %disappears !(~(has by items.s2) 'c1'))
    (ok %a1-stays (~(has by items.s2) 'a1'))
    (ok %hidden-never-sent !(~(has by items.s3) 'd1'))
    (ok %deleted !(~(has by items.s4) 'a1'))
  ==
::  an id is a plain hash of title and year: a friend is told that one went
::  only when they could see it, not that a hidden one came, changed or went
::
++  test-hidden-ids-are-not-told
  =/  told
    |=  [w=world a=action:sur]
    ^-  [(list [set=(list item:sur) del=(list iid:sur)]) world]
    =/  r  (need (run w fed fed t0 (do-poke %kinora-action !>(a))))
    :_  +.r
    %+  murn  -.r
    |=  c=card
    ?.  ?=([%give %fact [[%shelf @ ~] ~] *] c)  ~
    =/  f  !<(shelf-fact:sur q.cage.p.c)
    ?.(?=(%part +<.f) ~ `[set.f del.f])
  =/  w  base
  ::  a second film that pel sees, so the library stays on the shelf
  =^  l0  w  (told w [%items ~[(mk 'z1' `'PG')] ~])
  =^  l1  w  (told w [%items ~[(mk 'd1' `'R')] ~])
  =^  l2  w  (told w [%items ~[(mk 'd1' `'NC-17')] ~])
  =^  l3  w  (told w [%items ~ ~['d1']])
  =^  l4  w  (told w [%items ~[(mk 'e1' `'R')] ~['a1']])
  =^  l5  w  (told w [%items ~[(mk 'c1' `'PG')] ~])
  =^  l6  w  (told w [%items ~[(mk 'c1' `'R')] ~])
  ;:  weld
    (ok %added =(~ l1))
    (ok %changed =(~ l2))
    (ok %deleted =(~ l3))
    (ok %only-the-seen ?=([[~ [%a1 ~]] ~] l4))
    (ok %came ?=([[[* ~] ~] ~] l5))
    (ok %went ?=([[~ [%c1 ~]] ~] l6))
  ==
++  test-edit-hides-an-item
  =/  w  base
  =^  l  w  (go w fed t0 [%edit 'a1' to-r (sy ~['rating'])])
  =/  s1  (~(got by shelves:(sav w pel)) fed)
  =^  l  w  (go w fed t0 [%edit 'a1' *edit:sur (sy ~['rating'])])
  =/  s2  (~(got by shelves:(sav w pel)) fed)
  ;:  weld
    (ok %gone !(~(has by items.s1) 'a1'))
    (ok %back (~(has by items.s2) 'a1'))
    (ok %edits-cleared =(~ edits:(sav w fed)))
  ==
::  F30: an edit or a rename tells a friend what changed, not the whole shelf
::
++  test-edit-and-rename-send-a-delta
  =/  told
    |=  [w=world a=action:sur]
    ^-  [(list @tas) world]
    =/  r  (need (run w fed fed t0 (do-poke %kinora-action !>(a))))
    :_  +.r
    %+  murn  -.r
    |=  c=card
    ?.  ?=([%give %fact [[%shelf @ ~] ~] *] c)  ~
    `+<:!<(shelf-fact:sur q.cage.p.c)
  =/  w  base
  ::  the only film that pel sees goes, and the library's name with it
  =^  k0  w  (told w [%edit 'a1' to-r (sy ~['rating'])])
  =/  w  base
  =^  l  w  (go w fed t0 [%edit 'a1' to-r (sy ~['rating'])])
  =/  gone  (~(got by shelves:(sav w pel)) fed)
  =/  w  base
  =^  l  w  (go w fed t0 [%items ~[(mk 'z1' `'PG')] ~])
  =^  k1  w  (told w [%edit 'a1' to-r (sy ~['rating'])])
  =^  k2  w  (told w [%edit 'a1' *edit:sur (sy ~['rating'])])
  =^  k3  w  (told w [%edit 'b1' to-r (sy ~['rating'])])
  =^  k4  w  (told w [%library 'movies' ['Movies' %movie]])
  =^  k5  w  (told w [%library 'movies' ['Films' %movie]])
  =/  w2  base
  =^  l  w2  (go w2 fed t0 [%library 'movies' ['Films' %movie]])
  =/  s  (~(got by shelves:(sav w2 pel)) fed)
  ;:  weld
    (ok %last-one-is-a-whole-shelf =(~[%full] k0))
    (ok %no-name-without-a-film =(~ libs.gone))
    (ok %hide-is-a-part =(~[%part] k1))
    (ok %show-is-a-part =(~[%part] k2))
    (ok %hidden-edit-is-quiet =(~ k3))
    (ok %same-name-is-quiet =(~ k4))
    (ok %rename-is-a-part =(~[%part] k5))
    (ok %friend-has-the-name =(`['Films' %movie] (~(get by libs.s) 'movies')))
    (ok %friend-keeps-the-film (~(has by items.s) 'a1'))
  ==
::  a rating on an album opens it, and its tracks, for a friend who had nothing
::
++  test-edit-opens-what-is-below
  =/  w  base
  =/  al  (mk 'al' ~)
  =/  tr  (mk 't1' ~)
  =^  l  w  (go w fed t0 [%library 'music' ['Music' %music]])
  =^  l  w
    %^  go  w  fed
    [t0 %items ~[al(lid 'music', kind %album) tr(lid 'music', kind %track, parent `'al')] ~]
  =/  s0  (~(got by shelves:(sav w pel)) fed)
  =/  e=edit:sur  *edit:sur
  =^  l  w  (go w fed t0 [%edit 'al' e(rating `'G') (sy ~['rating'])])
  =/  s1  (~(got by shelves:(sav w pel)) fed)
  =/  told
    %+  lien  (ups l pel)
    |=(u=update:sur &(?=(%shelf-part -.u) =(2 (lent set.u)) (~(has by libs.u) 'music')))
  ;:  weld
    (ok %hidden !(~(has by items.s0) 'al'))
    (ok %album (~(has by items.s1) 'al'))
    (ok %track (~(has by items.s1) 't1'))
    (ok %lib (~(has by libs.s1) 'music'))
    (ok %gateway-told told)
  ==
++  test-edit-outlives-a-disk-that-was-away
  =/  w  base
  =^  l  w  (go w fed t0 [%edit 'a1' to-r (sy ~['rating'])])
  =^  l  w  (go w fed t0 [%items ~ ~['a1']])
  =^  l  w  (go w fed t0 [%items ~[(mk 'a1' `'PG')] ~])
  =/  s  (~(got by shelves:(sav w pel)) fed)
  =/  kept  edits:(sav w fed)
  =^  l  w  (go w fed t0 [%drop-library 'movies'])
  ;:  weld
    (ok %still-hidden !(~(has by items.s) 'a1'))
    (ok %edit-kept (~(has by kept) 'a1'))
    (ok %gone-with-the-library =(~ edits:(sav w fed)))
  ==
::  an edit by hand wins over every later scan, field by field, and so does a
::  rating that was cleared. The scans bring another title, year, summary,
::  labels and rating each time.
::
++  test-edit-survives-a-rescan
  =/  w  base
  =/  e=edit:sur  *edit:sur
  =.  e
    %=  e
      title  `'Mine'  year  `1.999  summary  `'My summary'
      labels  `(sy ~['Mine'])  clear  (sy ~[%rating])
    ==
  =^  l  w  (go w fed t0 [%edit 'a1' e (sy ~['title' 'year' 'summary' 'labels' 'clear'])])
  =^  l  w  (go w fed t0 [%tag ~['a1'] (sy ~['Heist']) ~])
  =^  l  w  (go w fed t0 [%art 'a1' %poster `'abcdef123456'])
  =/  scan
    |=  [t=@t y=@ud r=@t l=@t]
    ^-  item:sur
    =/  i  (mk 'a1' `r)
    i(title t, year `y, summary t, labels (sy ~[l]), studio t, tagline t)
  =/  open=limits:sur  lim
  =^  l  w  (go w fed t0 [%share pel open(unrated %.y) %.n])
  =/  see
    |=  w=world
    (~(got by items:(~(got by shelves:(sav w pel)) fed)) 'a1')
  =^  l  w  (go w fed t0 [%items ~[(scan 'Scanned 2' 2.001 'R' 'Scanned')] ~])
  =/  two  (see w)
  =^  l  w  (go w fed t0 [%items ~[(scan 'Scanned 3' 2.002 'NC-17' 'Third')] ~])
  =/  i  (see w)
  =/  k  (~(got by edits:(sav w fed)) 'a1')
  ::  one field goes back to what the scan found, and the others stay
  =^  l  w  (go w fed t0 [%edit 'a1' e(year ~) (sy ~['year'])])
  =/  back  (see w)
  =/  kb  (~(got by edits:(sav w fed)) 'a1')
  ;:  weld
    (ok %title-2 =('Mine' title.two))
    (ok %year-2 =(`1.999 year.two))
    (ok %studio-follows-scan-2 =('Scanned 2' studio.two))
    (ok %title =('Mine' title.i))
    (ok %year =(`1.999 year.i))
    (ok %summary =('My summary' summary.i))
    (ok %rating =(~ rating.i))
    (ok %labels =((sy ~['Mine' 'Heist']) labels.i))
    (ok %studio-follows-scan =('Scanned 3' studio.i))
    (ok %custom-poster-kept =(`'abcdef123456' (~(get by art.i) 'poster')))
    (ok %tagline-follows-scan =('Scanned 3' tagline.i))
    (ok %edit-kept &(=(`'Mine' title.k) =((sy ~['Heist']) tags.k) =((sy ~[%rating]) clear.k)))
    (ok %undone-year-is-the-newest-scan =(`2.002 year.back))
    (ok %undone-keeps-title =('Mine' title.back))
    (ok %undone-keeps-summary =('My summary' summary.back))
    (ok %undone-keeps-rating =(~ rating.back))
    (ok %undone-keeps-labels =((sy ~['Mine' 'Heist']) labels.back))
    (ok %undone-edit-has-no-year &(?=(~ year.kb) =(`'Mine' title.kb)))
  ==
::  every field that can be edited, edited, and a scan that brings another
::  value for each of them. The edit wins in every field, and the picture
::  that was put there wins over the scanned one.
::
++  test-every-edited-field-wins-over-a-rescan
  =/  w  base
  =/  mine=(list person:sur)  ~[['Ann' 'Mara' 'actor']]
  =/  theirs=(list person:sur)  ~[['Bob' 'Rex' 'director']]
  =/  e=edit:sur  *edit:sur
  =.  e
    %=  e
      title  `'My title'  sort  `'my sort'  year  `1.999  rating  `'G'
      labels  `(sy ~['my-label'])  summary  `'My summary'
      genres  `~['My genre']  collections  `~['My collection']  people  `mine
      studio  `'My studio'  tagline  `'My tagline'  aired  `'1999-12-31'
    ==
  =/  keys  (sy ~['title' 'sort' 'year' 'rating' 'labels' 'summary' 'genres' 'collections' 'people' 'studio' 'tagline' 'aired'])
  =^  l  w  (go w fed t0 [%items ~[(mk 'a1' `'R')] ~])
  =^  l  w  (go w fed t0 [%edit 'a1' e keys])
  =^  l  w  (go w fed t0 [%tag ~['a1'] (sy ~['Heist']) ~])
  =^  l  w  (go w fed t0 [%art 'a1' %poster `'mypostermine'])
  =/  open=limits:sur  lim
  =^  l  w  (go w fed t0 [%share pel open(unrated %.y) %.n])
  =/  scan
    ^-  item:sur
    =/  i  (mk 'a1' `'R')
    %=  i
      title  'Scan title'  sort  'scan sort'  year  `2.001
      labels  (sy ~['scan-label'])  summary  'Scan summary'
      genres  ~['Scan genre']  collections  ~['Scan collection']  people  theirs
      studio  'Scan studio'  tagline  'Scan tagline'  aired  '2001-01-01'
      art  (my ~['poster'^'scanposter' 'backdrop'^'scanback'])
    ==
  =^  l  w  (go w fed t0 [%items ~[scan] ~])
  =^  l  w  (go w fed t0 [%items ~[scan] ~])
  =/  see
    |=  w=world
    (~(got by items:(~(got by shelves:(sav w pel)) fed)) 'a1')
  =/  i  (see w)
  ;:  weld
    (ok %title =('My title' title.i))
    (ok %sort =('my sort' sort.i))
    (ok %year =(`1.999 year.i))
    (ok %rating =(`'G' rating.i))
    (ok %labels =((sy ~['my-label' 'Heist']) labels.i))
    (ok %summary =('My summary' summary.i))
    (ok %genres =(~['My genre'] genres.i))
    (ok %collections =(~['My collection'] collections.i))
    (ok %people =(mine people.i))
    (ok %studio =('My studio' studio.i))
    (ok %tagline =('My tagline' tagline.i))
    (ok %aired =('1999-12-31' aired.i))
    (ok %poster =(`'mypostermine' (~(get by art.i) 'poster')))
    (ok %scanned-backdrop-still-shows =(`'scanback' (~(get by art.i) 'backdrop')))
  ==
::  the scry that says who sees more judges the same pokes and stores nothing
::
++  would-path
  |=  j=@t
  ^-  path
  ~[%x %would (crip (skip (slag 2 (trip (scot %ux j))) |=(c=@ =(c '.'))))]
++  at
  |=  [j=json k=(list @t)]
  ^-  (unit json)
  ?~  k  `j
  ?.  ?=([%o *] j)  ~
  =/  n  (~(get by p.j) i.k)
  ?~  n  ~
  $(j u.n, k t.k)
++  one-gain
  ^-  (unit json)
  (some `json`n+~.1)
::  a profile for a child: age 13 and nothing labelled adult
::
++  with-kid
  |=  w=world
  ^-  world
  =/  l=limits:sur  lim
  =^  x  w  (go w fed t0 [%profile 'kid' ['Kid' '#112233' %.n l(block (sy ~['adult']))]])
  w
++  test-would-a-rating-opens-a-title-to-a-child-profile
  =/  w  (with-kid base)
  =^  l  w  (go w fed t0 [%items ~[(mk 'bbbbbbbb' `'R')] ~])
  =/  j  (jsn w fed (would-path '[{"edit":{"iid":"bbbbbbbb","edit":{"rating":"PG"}}}]'))
  =/  n  (jsn w fed (would-path '[{"edit":{"iid":"bbbbbbbb","edit":{"rating":"R"}}}]'))
  ;:  weld
    (ok %kid-gains =(one-gain (at j ~['profiles' 'kid' 'gain' 'count'])))
    (ok %kid-loses-nothing =((some `json`n+~.0) (at j ~['profiles' 'kid' 'lose' 'count'])))
    (ok %same-rating-nothing =(~ (at n ~['profiles' 'kid'])))
  ==
++  test-would-an-episode-follows-its-show
  =/  w  (with-kid base)
  =^  l  w  (go w fed t0 [%items ~[(mk 'showshow' `'R') (kid 'epiepiep' 'showshow' ~)] ~])
  =/  j  (jsn w fed (would-path '[{"edit":{"iid":"showshow","edit":{"rating":"PG"}}}]'))
  =/  k  (at j ~['profiles' 'kid' 'gain'])
  ?>  ?=(^ k)
  ;:  weld
    (ok %two-titles =((some `json`n+~.2) (at u.k ~['count'])))
    (ok %both-named =((some `json`a+~[s+'~fed:epiepiep' s+'~fed:showshow']) (at u.k ~['refs'])))
  ==
++  test-would-two-actions-are-one-question
  ::  rated R and tagged adult. Each change alone leaves it hidden.
  =/  w  (with-kid base)
  =^  l  w  (go w fed t0 [%items ~[(mk 'bbbbbbbb' `'R')] ~])
  =^  l  w  (go w fed t0 [%tag ~['bbbbbbbb'] (sy ~['adult']) ~])
  =/  e  '{"edit":{"iid":"bbbbbbbb","edit":{"rating":"PG"}}}'
  =/  t  '{"tag":{"iids":["bbbbbbbb"],"add":[],"del":["adult"]}}'
  =/  a  (jsn w fed (would-path (rap 3 '[' e ']' ~)))
  =/  b  (jsn w fed (would-path (rap 3 '[' t ']' ~)))
  =/  c  (jsn w fed (would-path (rap 3 '[' e ',' t ']' ~)))
  =/  d  (jsn w fed (would-path (rap 3 '[' t ',' e ']' ~)))
  ;:  weld
    (ok %rating-alone =(~ (at a ~['profiles' 'kid'])))
    (ok %tag-alone =(~ (at b ~['profiles' 'kid'])))
    (ok %together =(one-gain (at c ~['profiles' 'kid' 'gain' 'count'])))
    (ok %in-either-order =(c d))
  ==
++  test-would-says-who-gains
  =/  w  base
  =^  l  w  (go w fed t0 [%items ~[(mk 'bbbbbbbb' `'R')] ~])
  =/  j  (jsn w fed (would-path '[{"edit":{"iid":"bbbbbbbb","edit":{"rating":"PG"}}}]'))
  ?>  ?=([%o *] j)
  =/  sh  (~(got by p.j) 'ships')
  ?>  ?=([%o *] sh)
  =/  pe  (~(got by p.sh) '~pel')
  ?>  ?=([%o *] pe)
  =/  ga  (~(got by p.pe) 'gain')
  ?>  ?=([%o *] ga)
  =/  bad  (jsn w fed (would-path '[{"tag":{"iids":["zzzzzzzz"],"add":["x"],"del":[]}}]'))
  ?>  ?=([%o *] bad)
  ;:  weld
    (ok %pel-gains =(`json`n+~.1 (~(got by p.ga) 'count')))
    (ok %gain-is-named =(`json`a+~[s+'~fed:bbbbbbbb'] (~(got by p.ga) 'refs')))
    (ok %no-profile =(`json`o+~ (~(got by p.j) 'profiles')))
    (ok %nothing-stored =(~ edits:(sav w fed)))
    (ok %a-crash-is-an-error (~(has by p.bad) 'error'))
  ==
++  test-drop-library-leaves-the-limits
  ::  a later library with the same id is not shared by what was allowed before
  =/  w  base
  =/  l=limits:sur  lim
  =/  two=limits:sur
    l(libs `(sy ~[[fed 'movies'] [fed 'tv'] [pel 'movies']]))
  =/  kid=profile:sur  ['Kid' '#112233' %.n two]
  =^  l  w  (go w fed t0 [%profile 'kid' kid])
  =^  l  w  (go w fed t0 [%share pel two(libs `(sy ~[[fed 'movies']])) %.n])
  =^  l  w  (go w fed t0 [%drop-library 'movies'])
  =/  h  (sav w fed)
  =/  p  (~(got by profiles.h) 'kid')
  =/  s  (~(got by shares.h) pel)
  =/  o  (~(got by profiles.h) %owner)
  ;:  weld
    (ok %profile =(libs.limits.p `(sy ~[[fed 'tv'] [pel 'movies']])))
    (ok %share-has-none =(libs.limits.s `~))
    (ok %every-library-stays =(~ libs.limits.o))
  ==
++  test-drop-library
  =/  w  base
  =^  l  w  (go w fed t0 [%drop-library 'movies'])
  =/  s  (~(got by shelves:(sav w pel)) fed)
  =/  h  (sav w fed)
  ;:  weld
    (ok %items-gone =(~ items.h))
    (ok %shelf-empty =(~ items.s))
  ==
++  test-unshare
  =/  w  base
  =^  l  w  (go w fed t0 [%unshare pel])
  =/  s  (~(got by shelves:(sav w pel)) fed)
  ;:  weld
    (ok %gone =(%gone state.s))
    (ok %emptied =(~ items.s))
    (ok %share-gone !(~(has by shares:(sav w fed)) pel))
    (ok %kicked !(has-sup w fed /shelf/'~pel' pel))
    (ok %left !(has-wex w pel /shelf/'~fed' fed))
  ==
++  test-friend-leaves
  =/  w  base
  =^  l  w  (go w pel t0 [%leave fed])
  ;:  weld
    (ok %share-gone !(~(has by shares:(sav w fed)) pel))
    (ok %shelf-gone !(~(has by shelves:(sav w pel)) fed))
    (ok %unsubscribed !(has-sup w fed /shelf/'~pel' pel))
  ==
++  test-kick-and-watch-again
  =/  w  base
  ::  the host restarted: no subscriber is left on its side
  =/  r  (run w fed pel t0 (do-leave /shelf/'~pel'))
  ?~  r  ~[leaf+"leave failed"]
  =^  l  w  (sign +.u.r pel fed t0 /shelf/'~fed' [%kick ~])
  =/  s  (~(got by shelves:(sav w pel)) fed)
  ;:  weld
    (ok %live =(%live state.s))
    (ok %items (~(has by items.s) 'a1'))
    (ok %watching (has-sup w fed /shelf/'~pel' pel))
    (ok %our-wire (has-wex w pel /shelf/'~fed' fed))
  ==
++  test-until-timer
  =/  w  base
  =/  end  (add t0 ~h1)
  =^  l  w  (go w fed t0 [%share pel (lims ~ `end) %.n])
  =/  timers  (skim l |=([f=ship c=card] ?=([%pass * %arvo %b %wait *] c)))
  =/  early  (fan fed t0 (run w fed fed (add t0 ~m5) (do-arvo /until/'~pel' [%behn %wake ~])))
  =^  l2  w  (fan fed (add t0 ~h2) (run w fed fed (add t0 ~h2) (do-arvo /until/'~pel' [%behn %wake ~])))
  =/  s  (~(got by shelves:(sav w pel)) fed)
  ;:  weld
    (ok %timer-set ?=(^ timers))
    (ok %not-yet =(~ -.early))
    (ok %expired !(~(has by shares:(sav w fed)) pel))
    (ok %pel-told =(%gone state.s))
  ==
++  test-until-passed-refuses-watch
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)] [pel (boot pel)]])
  =^  l  w  (go w fed t0 [%share pel (lims ~ `(add t0 ~h1)) %.n])
  =/  early  (run w fed pel (add t0 ~m5) (do-watch /shelf/'~pel'))
  =/  late  (run w fed pel (add t0 ~h2) (do-watch /shelf/'~pel'))
  ;:  weld
    (ok %early-fine ?=(^ early))
    (ok %late-refused ?=(~ late))
  ==
::
::  asks
::
++  test-ask-serve-answer
  =/  w  base
  =^  l1  w  (go w pel t0 ask1)
  =^  l2  w  (go w fed t0 [%serve 'q1' pel &+'{"x":1}'])
  =/  h  (sav w fed)
  ;:  weld
    %+  ok  %gateway-asked
    =((ups l1 fed) ~[[%serve 'q1' pel [%open 's1' 'a1' %play '{}'] lim]])
    (ok %answered =((ups l2 pel) ~[[%answer 'q1' &+'{"x":1}']]))
    (ok %nothing-waits &(=(~ serving.h) =(~ asking:(sav w pel))))
    (ok %stream-open (~(has by streams.h) [pel 's1']))
  ==
++  test-ask-of-a-hidden-item
  =/  w  base
  =^  l  w  (go w pel t0 [%ask 'q1' %owner fed [%open 's1' 'b1' %play '{}']])
  ;:  weld
    (ok %host-silent =(~ (ups l fed)))
    (ok %refused =((ups l pel) ~[[%answer 'q1' |+%missing]]))
  ==
++  test-ask-without-a-gateway
  =/  w=world  (mk-base %.n)
  =^  l  w  (gw w pel t0)
  =^  l  w  (go w pel t0 ask1)
  (ok %offline =((ups l pel) ~[[%answer 'q1' |+%offline]]))
++  test-ask-from-a-stranger
  =/  w  base
  =/  p=peer:sur  [%0 %ask 'q1' [%close 's1']]
  (ok %nacked ?=(~ (run w fed nec t0 (do-poke %kinora-peer !>(p)))))
++  test-nack-becomes-an-answer
  =/  w  base
  ::  the host forgets the share, the viewer does not know
  =/  r  (run w fed fed t0 (do-poke %kinora-action !>(`action:sur`[%unshare pel])))
  ?~  r  ~[leaf+"unshare failed"]
  =/  w2=world  +.u.r
  =^  l  w2  (go w2 pel t0 ask1)
  (ok %error =((ups l pel) ~[[%answer 'q1' |+%error]]))
++  test-serve-checks-again-after-unshare
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  ::  the host unshares but the viewer is not told
  =/  r  (run w fed fed t0 (do-poke %kinora-action !>(`action:sur`[%unshare pel])))
  ?~  r  ~[leaf+"unshare failed"]
  =/  w2=world  +.u.r
  =/  r2  (run w2 fed fed t0 (do-poke %kinora-action !>(`action:sur`[%serve 'q1' pel &+'secret'])))
  ?~  r2  ~[leaf+"serve failed"]
  =/  pe  (peers -.u.r2)
  ;:  weld
    (ok %refused ?=([[* [%0 %answer * %| *]] ~] pe))
    (ok %gateway-told ?=(^ (skim (ups-c -.u.r2) |=(u=update:sur =([%revoke pel &] u)))))
  ==
++  test-serve-checks-again-after-an-edit
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =^  l1  w  (go w fed t0 [%edit 'a1' to-r (sy ~['rating'])])
  =^  l2  w  (go w fed t0 [%serve 'q1' pel &+'secret'])
  =/  h  (sav w fed)
  ;:  weld
    (ok %viewer-gets-missing =((ups l2 pel) ~[[%answer 'q1' |+%missing]]))
    (ok %gateway-stops =((ups l2 fed) ~[[%stop pel 's1' %rating]]))
    (ok %stream-gone =(~ streams.h))
  ==
++  test-gateway-refuses
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =^  l2  w  (go w fed t0 [%serve 'q1' pel |+%busy])
  (ok %passed-on =((ups l2 pel) ~[[%answer 'q1' |+%busy]]))
++  test-stop-a-stream
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =^  l  w  (go w fed t0 [%serve 'q1' pel &+'{}'])
  =^  l  w  (go w fed t0 [%stop pel 's1'])
  =/  told  (ups l pel)
  =^  l2  w  (go w pel t0 [%ask 'q2' %owner fed [%more 's1' '{}']])
  ;:  weld
    (ok %viewer-told =(told ~[[%stop fed 's1' %stopped]]))
    (ok %stream-gone =(~ streams:(sav w fed)))
    (ok %more-refused =((ups l2 pel) ~[[%answer 'q2' |+%stopped]]))
  ==
++  test-stream-expires-by-time
  =/  w  base
  =^  l  w  (go w fed t0 [%share pel (lims `1 ~) %.n])
  =^  l  w  (go w pel t0 ask1)
  =^  l2  w  (go w pel t0 [%ask 'q2' %owner fed [%open 's2' 'a1' %play '{}']])
  =/  later  (add t0 ~m3)
  =^  l3  w  (go w pel later [%ask 'q3' %owner fed [%open 's2' 'a1' %play '{}']])
  ;:  weld
    (ok %second-refused =((ups l2 pel) ~[[%answer 'q2' |+%streams]]))
    (ok %third-allowed ?=([[%serve *] ~] (ups l3 fed)))
  ==
++  test-more-keeps-a-stream-alive
  =/  w  base
  =^  l  w  (go w fed t0 [%share pel (lims `1 ~) %.n])
  =^  l  w  (go w pel t0 ask1)
  =^  l  w  (go w fed t0 [%serve 'q1' pel &+'{}'])
  =/  t1  (add t0 ~m1)
  =^  l  w  (go w pel t1 [%ask 'q2' %owner fed [%more 's1' '{}']])
  =^  l  w  (go w fed t1 [%serve 'q2' pel &+'{}'])
  =/  t2  (add t0 ~m2)
  =^  l3  w  (go w pel t2 [%ask 'q3' %owner fed [%open 's2' 'a1' %play '{}']])
  (ok %still-full =((ups l3 pel) ~[[%answer 'q3' |+%streams]]))
++  test-art-ask
  =/  w  base
  =^  l  w  (go w pel t0 [%ask 'q1' %owner fed [%art ~['a1' 'b1'] '{}']])
  =^  l2  w  (go w fed t0 [%serve 'q1' pel &+'{}'])
  =/  sv  (ups l fed)
  ?>  ?=([[%serve *] ~] sv)
  =/  o  op.i.sv
  ?>  ?=(%art -.o)
  ;:  weld
    (ok %only-a1 =(~['a1'] iids.o))
    (ok %answered =((ups l2 pel) ~[[%answer 'q1' &+'{}']]))
  ==
::  G21: the second look holds for art too, and a batch of hidden ones is refused
::
++  test-art-second-look
  =/  w  base
  =^  l  w  (go w pel t0 [%ask 'q1' %owner fed [%art ~['a1'] '{}']])
  =^  l  w  (go w fed t0 [%edit 'a1' to-r (sy ~['rating'])])
  =^  l2  w  (go w fed t0 [%serve 'q1' pel &+'{}'])
  (ok %refused =((ups l2 pel) ~[[%answer 'q1' |+%missing]]))
::  the host drops hidden ids itself, whatever the viewer sent
::
++  test-art-host-keeps-only-shown
  =/  w  base
  =/  p=peer:sur  [%0 %ask 'q1' [%art ~['a1' 'b1'] '{}']]
  =/  r  (run w fed pel t0 (do-poke %kinora-peer !>(p)))
  ?~  r  ~[leaf+"crashed"]
  =/  sv  (ups-c -.u.r)
  ?>  ?=([[%serve *] ~] sv)
  =/  o  op.i.sv
  ?>  ?=(%art -.o)
  (ok %only-a1 =(~['a1'] iids.o))
++  test-art-of-hidden-only
  =/  w  base
  =/  p=peer:sur  [%0 %ask 'q1' [%art ~['b1'] '{}']]
  =/  r  (run w fed pel t0 (do-poke %kinora-peer !>(p)))
  ?~  r  ~[leaf+"crashed"]
  ;:  weld
    (ok %no-serve =(~ (ups-c -.u.r)))
    (ok %refused =((peers -.u.r) ~[[pel [%0 %answer 'q1' |+%missing]]]))
  ==
++  test-wrong-ship-answers
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =/  r  (run w pel nec t0 (do-poke %kinora-peer (peer-answer 'q1' &+'forged')))
  (ok %refused ?=(~ r))
++  test-answer-twice
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =^  l  w  (go w fed t0 [%serve 'q1' pel &+'{}'])
  =/  r  (run w pel fed t0 (do-poke %kinora-peer (peer-answer 'q1' &+'{}')))
  (ok %replay-refused ?=(~ r))
++  test-answer-nobody-asked-for
  =/  w  base
  =/  r  (run w pel fed t0 (do-poke %kinora-peer (peer-answer 'zz' &+'{}')))
  (ok %refused ?=(~ r))
++  test-gateway-leaves-with-asks-pending
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =^  l  w  (fan fed t0 (run w fed fed t0 (do-leave /gateway)))
  =^  l2  w  (go w fed t0 [%serve 'q1' pel &+'late'])
  ;:  weld
    (ok %offline =((ups l pel) ~[[%answer 'q1' |+%offline]]))
    (ok %late-answer-ignored =(~ (ups l2 pel)))
    (ok %stream-slot-free =(~ streams:(sav w fed)))
  ==
++  test-close-without-a-gateway
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =^  l  w  (go w fed t0 [%serve 'q1' pel &+'{}'])
  =^  l  w  (fan fed t0 (run w fed fed t0 (do-leave /gateway)))
  =^  l  w  (go w pel t0 [%ask 'q2' %owner fed [%close 's1']])
  ;:  weld
    (ok %answered =((ups l pel) ~[[%answer 'q2' &+'{}']]))
    (ok %slot-free =(~ streams:(sav w fed)))
  ==
++  test-gateway-comes-back-with-asks-pending
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =/  r  (run w fed fed t0 (do-leave /gateway))
  ?~  r  ~[leaf+"leave failed"]
  =^  l  w  (gw +.u.r fed t0)
  (ok %serving-empty =(~ serving:(sav w fed)))
++  test-friend-leaves-with-asks-pending
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =^  l  w  (go w pel t0 [%leave fed])
  =/  rev  |=(u=update:sur ?=(%revoke -.u))
  ;:  weld
    (ok %asks-failed &(=(~ asking:(sav w pel)) =((skim (ups l pel) |=(u=update:sur ?=(%answer -.u))) ~[[%answer 'q1' |+%revoked]])))
    (ok %host-side =(~[[%revoke pel &]] (skim (ups l fed) rev)))
  ==
++  test-each-side-knows-whose-share-ended
  =/  w  base
  =^  l  w  (go w fed t0 [%unshare pel])
  =/  rev  |=(u=update:sur ?=(%revoke -.u))
  ;:  weld
    (ok %host-side =(~[[%revoke pel &]] (skim (ups l fed) rev)))
    (ok %viewer-side =(~[[%revoke fed |]] (skim (ups l pel) rev)))
  ==
::
::  limits on what a stranger can make us hold
::
++  test-invite-cap
  =/  w  base
  =/  n=@ud  1
  |-  ^-  tang
  =/  r  (run w pel (add 70.000 n) t0 (do-poke %kinora-peer !>(`peer:sur`[%0 %invite ~])))
  ?:  (lte n 200)
    ?~  r  ~[leaf+"crashed early"]
    $(w +.u.r, n +(n))
  (ok %capped ?=(~ r))
++  test-ask-cap
  =/  w  base
  =/  n=@ud  1
  |-  ^-  tang
  =/  id  (crip ((d-co:co 1) n))
  =/  p=peer:sur  [%0 %ask id [%art ~['a1'] '{}']]
  =/  r  (run w fed pel t0 (do-poke %kinora-peer !>(p)))
  ?~  r  ~[leaf+"crashed"]
  ?:  (lte n 64)
    $(w +.u.r, n +(n))
  (ok %busy =((peers -.u.r) ~[[pel [%0 %answer id |+%busy]]]))
::  an ask nobody answered for ask-ttl is forgotten by the next ask
++  test-old-asks-are-forgotten
  =/  w  base
  =/  a1=action:sur  [%ask 'x1' %owner fed [%art ~['a1'] '{}']]
  =/  a2=action:sur  [%ask 'x2' %owner fed [%art ~['a1'] '{}']]
  =^  l  w  (go w pel t0 a1)
  =^  l  w  (go w pel (add t0 ~m4) a2)
  =/  k1  ~(key by asking:(sav w pel))
  =^  l  w  (go w pel (add t0 ~m6) [%ask 'x3' %owner fed [%art ~['a1'] '{}']])
  =/  k2  ~(key by asking:(sav w pel))
  ;:  weld
    (ok %kept-young =(k1 (silt `(list @t)`~['x1' 'x2'])))
    (ok %forgot-old =(k2 (silt `(list @t)`~['x2' 'x3'])))
  ==
::  asks that a silent ship never answered do not block new ones for long
++  test-lost-asks-free-their-place
  =/  w  base
  =/  n=@ud  1
  |-  ^-  tang
  =/  id  (crip ((d-co:co 1) n))
  =/  a=action:sur  [%ask id %owner fed [%art ~['a1'] '{}']]
  ?:  (lte n 64)
    =^  l  w  (go w pel t0 a)
    $(n +(n))
  =/  r1  (run w pel pel (add t0 ~s29) (do-poke %kinora-action !>(a)))
  =/  r2  (run w pel pel (add t0 ~s31) (do-poke %kinora-action !>(a)))
  ;:  weld
    (ok %busy &(?=(^ r1) =((ups-c -.u.r1) ~[[%answer id |+%busy]])))
    (ok %free &(?=(^ r2) =(1 (lent (peers -.u.r2)))))
  ==
++  test-big-and-odd-asks
  =/  w  base
  =/  big  (fil 3 262.145 'x')
  =/  fine  (fil 3 262.144 'x')
  =/  many  (reap 101 'a1')
  =/  a1=action:sur  [%ask 'q1' %owner fed [%open 's1' 'a1' %play big]]
  =/  a2=action:sur  [%ask 'q1' %owner fed [%art many '{}']]
  =/  a3=action:sur  [%ask 'bad id' %owner fed [%close 's1']]
  =/  a4=action:sur  [%ask 'q1' %owner fed [%open 's 1' 'a1' %play '{}']]
  =/  a5=action:sur  [%ask 'q1' %owner pel [%close 's1']]
  =/  a6=action:sur  [%ask 'q1' %nobody fed [%close 's1']]
  =/  a7=action:sur  [%ask 'q1' %owner fed [%open 's1' 'a1' %play fine]]
  =/  p1=peer:sur  [%0 %ask 'q1' [%open 's1' 'a1' %play big]]
  =/  p2=peer:sur  [%0 %ask 'q1' [%art many '{}']]
  =/  p3=peer:sur  [%0 %ask 'bad id' [%close 's1']]
  =/  p4=peer:sur  [%0 %ask 'q1' [%open 's1' 'a b' %play '{}']]
  =/  no
    |=  [who=ship src=ship =mark =vase]
    (ok %refused ?=(~ (run w who src t0 (do-poke mark vase))))
  ;:  weld
    (no pel pel %kinora-action !>(a1))
    (no pel pel %kinora-action !>(a2))
    (no pel pel %kinora-action !>(a3))
    (no pel pel %kinora-action !>(a4))
    (no pel pel %kinora-action !>(a5))
    (no pel pel %kinora-action !>(a6))
    (no fed pel %kinora-peer !>(p1))
    (no fed pel %kinora-peer !>(p2))
    (no fed pel %kinora-peer !>(p3))
    (no fed pel %kinora-peer !>(p4))
    (ok %fine-size ?=(^ (run w pel pel t0 (do-poke %kinora-action !>(a7)))))
  ==
++  test-huge-answer-becomes-an-error
  =/  w  base
  =^  l  w  (go w pel t0 ask1)
  =^  l  w  (go w fed t0 [%serve 'q1' pel &+(fil 3 262.145 'x')])
  (ok %error =((ups l pel) ~[[%answer 'q1' |+%error]]))
++  test-shelf-is-bound
  =/  w  base
  =/  its=(list item:sur)
    %+  turn  (gulf 1 50.001)
    |=(n=@ud (mk (crip ((d-co:co 1) n)) `'PG'))
  =/  f=shelf-fact:sur  [%0 %full ~ its %.n ~]
  =^  l  w  (sign w pel fed t0 /shelf/'~fed' [%fact %kinora-shelf !>(f)])
  =/  s  (~(got by shelves:(sav w pel)) fed)
  (ok %capped =(50.000 ~(wyt by items.s)))
++  test-hostile-shelf-facts
  =/  w  base
  =/  bad  (mk 'a b' `'PG')
  =/  f=shelf-fact:sur  [%0 %full ~ ~[bad (mk 'ok1' `'PG')] %.n ~]
  =^  l  w  (sign w pel fed t0 /shelf/'~fed' [%fact %kinora-shelf !>(f)])
  =/  s  (~(got by shelves:(sav w pel)) fed)
  ::  not a shelf at all, and the wrong mark
  =^  l  w  (sign w pel fed t0 /shelf/'~fed' [%fact %kinora-shelf !>(42)])
  =^  l  w  (sign w pel fed t0 /shelf/'~fed' [%fact %noun !>(f)])
  =/  s2  (~(got by shelves:(sav w pel)) fed)
  ;:  weld
    (ok %bad-id-dropped &((~(has by items.s) 'ok1') =(1 ~(wyt by items.s))))
    (ok %junk-ignored =(s s2))
  ==
::  numbers from a friend are bound, and so is what a part may delete
::
++  test-hostile-shelf-numbers
  =/  w  base
  =/  i  (mk 'ok1' `'PG')
  =/  big  (bex 100.000)
  =/  its=(list item:sur)
    :~  i  i(iid 'du', duration big)  i(iid 'he', height big)
        i(iid 'ye', year `big)  i(iid 'in', index `big)  i(iid 'ad', added `@da`big)
        i(iid 'ok2', duration (dec (bex 64)))
    ==
  =^  l  w  (sign w pel fed t0 /shelf/'~fed' [%fact %kinora-shelf !>(`shelf-fact:sur`[%0 %full ~ its %.n `big])])
  =/  s  (~(got by shelves:(sav w pel)) fed)
  =^  l  w  (sign w pel fed t0 /shelf/'~fed' [%fact %kinora-shelf !>(`shelf-fact:sur`[%0 %part ~ ~ ~['ok2' 'ok2' 'none']])])
  ;:  weld
    (ok %only-sane-numbers =((silt `(list @t)`~['ok1' 'ok2']) ~(key by items.s)))
    (ok %height-bound =(~ height.s))
    (ok %del-once (lien (ups l pel) |=(u=update:sur &(?=(%shelf-part -.u) =(~['ok2'] del.u)))))
  ==
::  a stranger cannot crowd out a friend
::
++  inv
  |=  [w=world who=ship]
  ^-  (unit world)
  =/  r  (run w pel who t0 (do-poke %kinora-peer !>(`peer:sur`[%0 %invite ~])))
  ?~(r ~ `+.u.r)
++  many
  |=  [w=world l=(list ship)]
  ^-  (unit world)
  ?~  l  `w
  =/  r  (inv w i.l)
  ?~  r  ~
  $(w u.r, l t.l)
++  moon-of
  |=  [par=@ n=@ud]
  ^-  ship
  (add par (mul n (bex 32)))
++  test-comets-have-their-own-quota
  =/  w=world  (~(gas by *world) ~[[pel (boot pel)]])
  =/  r  (many w (turn (gulf 1 20) |=(n=@ud (add (bex 64) n))))
  ?~  r  ~[leaf+"the first 20 comets must get in"]
  ;:  weld
    (ok %comet-over-quota ?=(~ (inv u.r (add (bex 64) 21))))
    (ok %planet-unaffected ?=(^ (inv u.r `@p`70.001)))
    (ok %star-unaffected ?=(^ (inv u.r `@p`7.000)))
  ==
++  test-moons-have-a-quota-per-parent
  =/  w=world  (~(gas by *world) ~[[pel (boot pel)]])
  =/  r  (many w (turn (gulf 1 5) |=(n=@ud (moon-of 70.000 n))))
  ?~  r  ~[leaf+"the first 5 moons must get in"]
  ;:  weld
    (ok %moon-over-quota ?=(~ (inv u.r (moon-of 70.000 6))))
    (ok %other-parent-ok ?=(^ (inv u.r (moon-of 70.001 1))))
    (ok %planet-unaffected ?=(^ (inv u.r `@p`70.002)))
  ==
++  test-planets-are-not-crowded-by-comets
  =/  w=world  (~(gas by *world) ~[[pel (boot pel)]])
  =/  r  (many w (turn (gulf 1 20) |=(n=@ud (add (bex 64) n))))
  ?~  r  ~[leaf+"comets"]
  =/  r2  (many u.r (turn (gulf 1 200) |=(n=@ud (add 70.000 n))))
  ?~  r2  ~[leaf+"200 planets must still get in"]
  (ok %planet-over-cap ?=(~ (inv u.r2 `@p`80.000)))
++  test-revoked-invitation-leaves-nothing
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)] [pel (boot pel)]])
  =^  l  w  (go w fed t0 [%share pel lim %.n])
  =/  before  (~(has by shelves:(sav w pel)) fed)
  =^  l  w  (go w fed t0 [%unshare pel])
  ;:  weld
    (ok %invited before)
    (ok %deleted !(~(has by shelves:(sav w pel)) fed))
    (ok %gateway-told =((ups l pel) ~))
  ==
::
::  a friend's shelf: libraries, descendants, deltas, size
::
++  kid
  |=  [id=@t par=@t rating=(unit @t)]
  ^-  item:sur
  =/  i  (mk id rating)
  i(parent `par)
++  tv
  |=  id=@t
  ^-  item:sur
  =/  i  (mk id `'PG')
  i(lid 'tv')
++  test-part-carries-libraries-and-is-a-delta
  =/  w  base
  =/  rev0  rev:(~(got by shelves:(sav w pel)) fed)
  =^  l  w  (go w fed t0 [%library 'tv' ['TV' %show]])
  =^  l  w  (go w fed t0 [%items ~[(tv 'c1')] ~])
  =/  s  (~(got by shelves:(sav w pel)) fed)
  =^  l2  w  (go w fed t0 [%items ~[(tv 'c2')] ~])
  =/  s2  (~(got by shelves:(sav w pel)) fed)
  =/  u  (ups l2 pel)
  ;:  weld
    (ok %library-arrived (~(has by libs.s) 'tv'))
    (ok %rev-counts =(rev.s2 +(rev.s)))
    (ok %rev-moved (gth rev.s rev0))
    (ok %one-delta ?=([[%shelf-part *] ~] u))
    (ok %delta-is-exact ?&(?=([[%shelf-part *] ~] u) =(rev.i.u rev.s2) =(1 (lent set.i.u)) (~(has by libs.i.u) 'tv')))
  ==
++  test-descendants-follow-a-changed-parent
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)] [pel (boot pel)]])
  =^  l  w  (go w fed t0 [%library 'movies' ['Movies' %movie]])
  =^  l  w  (go w fed t0 [%items ~[(mk 'sh1' `'PG') (kid 'ep1' 'sh1' ~)] ~])
  =^  l  w  (go w fed t0 [%share pel lim %.n])
  =^  l  w  (go w pel t0 [%accept fed])
  =/  s1  (~(got by shelves:(sav w pel)) fed)
  =^  l  w  (go w fed t0 [%items ~[(mk 'sh1' `'R')] ~])
  =/  s2  (~(got by shelves:(sav w pel)) fed)
  =^  l  w  (go w fed t0 [%items ~[(mk 'sh1' `'PG')] ~])
  =/  s3  (~(got by shelves:(sav w pel)) fed)
  =^  l  w  (go w fed t0 [%items ~ ~['sh1']])
  =/  s4  (~(got by shelves:(sav w pel)) fed)
  ;:  weld
    (ok %both-first &((~(has by items.s1) 'sh1') (~(has by items.s1) 'ep1')))
    (ok %child-hidden-with-parent &(!(~(has by items.s2) 'sh1') !(~(has by items.s2) 'ep1')))
    (ok %child-back-with-parent &((~(has by items.s3) 'sh1') (~(has by items.s3) 'ep1')))
    (ok %orphan-removed =(~ items.s4))
  ==
++  test-items-poke-bounds-del
  =/  w  base
  =/  d  (turn (gulf 1 201) |=(n=@ud (crip ((d-co:co 1) n))))
  =/  ok-a=action:sur  [%items ~ (scag 200 d)]
  =/  bad-a=action:sur  [%items ~ d]
  ;:  weld
    (ok %at-the-cap ?=(^ (run w fed fed t0 (do-poke %kinora-action !>(ok-a)))))
    (ok %over-the-cap ?=(~ (run w fed fed t0 (do-poke %kinora-action !>(bad-a)))))
  ==
++  big
  |=  n=@ud
  ^-  item:sur
  =/  i  (mk (crip ((d-co:co 1) n)) `'PG')
  i(title (fil 3 16.000 'x'))
++  bytes-of
  |=  sh=shelf:sur
  ^-  @ud
  (roll ~(val by items.sh) |=([i=item:sur n=@ud] (add n (met 3 (jam i)))))
++  test-shelf-bytes-are-bound-and-tracked
  =/  w=world  base
  =/  f=shelf-fact:sur  [%0 %full ~ (turn (gulf 1 2.200) big) %.n ~]
  =^  l  w  (sign w pel fed t0 /shelf/'~fed' [%fact %kinora-shelf !>(f)])
  =/  s  (~(got by shelves:(sav w pel)) fed)
  ::  a part cannot add past the limit, and a del makes room again
  =/  p1=shelf-fact:sur  [%0 %part ~ ~[(big 4.000)] ~]
  =^  l1  w  (sign w pel fed t0 /shelf/'~fed' [%fact %kinora-shelf !>(p1)])
  =/  s1  (~(got by shelves:(sav w pel)) fed)
  =/  p2=shelf-fact:sur  [%0 %part ~ ~[(big 4.000)] ~['1' '2']]
  =^  l2  w  (sign w pel fed t0 /shelf/'~fed' [%fact %kinora-shelf !>(p2)])
  =/  s2  (~(got by shelves:(sav w pel)) fed)
  ;:  weld
    (ok %full-is-bound &((lte bytes.s 33.554.432) (lth ~(wyt by items.s) 2.200) (gth ~(wyt by items.s) 2.000)))
    (ok %tracked =(bytes.s (bytes-of s)))
    (ok %part-refused &(!(~(has by items.s1) '4000') =(s s1(rev rev.s))))
    (ok %gateway-told-nothing-was-kept ?=([[%shelf-part * * * ~ *] ~] (ups l1 pel)))
    (ok %del-made-room (~(has by items.s2) '4000'))
    (ok %still-tracked =(bytes.s2 (bytes-of s2)))
  ==
::
::  profiles, watching, lists
::
++  test-profiles
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)]])
  =/  kid=profile:sur  ['Kid' '#aabbcc' %.n lim]
  =^  l  w  (go w fed t0 [%profile %kid kid])
  =/  made  (~(has by profiles:(sav w fed)) %kid)
  =^  l  w  (go w fed t0 [%drop-profile %kid])
  =/  fake=profile:sur  ['Me' '#aabbcc' %.n lim]
  =/  drop-owner=action:sur  [%drop-profile %owner]
  =/  demote=action:sur  [%profile %owner fake]
  ;:  weld
    (ok %made made)
    (ok %dropped !(~(has by profiles:(sav w fed)) %kid))
    (ok %no-drop-owner ?=(~ (run w fed fed t0 (do-poke %kinora-action !>(drop-owner)))))
    (ok %owner-stays-owner ?=(~ (run w fed fed t0 (do-poke %kinora-action !>(demote)))))
  ==
++  test-watch-state
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)]])
  =/  r=ref:sur  [fed 'a1']
  =^  l  w  (go w fed t0 [%progress %owner r 50.000 100.000])
  =/  mid  (~(got by watched:(sav w fed)) [%owner r])
  =^  l  w  (go w fed t0 [%progress %owner r 95.000 100.000])
  =/  fin  (~(got by watched:(sav w fed)) [%owner r])
  =^  l  w  (go w fed t0 [%progress %owner r 99.000 100.000])
  =/  twice  (~(got by watched:(sav w fed)) [%owner r])
  =^  l  w  (go w fed t0 [%progress %owner r 10.000 100.000])
  =/  again  (~(got by watched:(sav w fed)) [%owner r])
  =^  l  w  (go w fed t0 [%watched %owner ~[r] %.n])
  =/  nobody=action:sur  [%progress %nobody r 1 2]
  ;:  weld
    (ok %halfway &(=(50.000 pos.mid) !done.mid =(0 plays.mid)))
    (ok %finished &(=(0 pos.fin) done.fin =(1 plays.fin)))
    (ok %counts-once =(1 plays.twice))
    (ok %rewatch-stays-watched &(done.again =(1 plays.again) =(10.000 pos.again)))
    (ok %unwatched =(~ watched:(sav w fed)))
    (ok %no-profile ?=(~ (run w fed fed t0 (do-poke %kinora-action !>(nobody)))))
  ==
++  test-lists
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)]])
  =/  r=ref:sur  [fed 'a1']
  =^  l  w  (go w fed t0 [%later %owner r %.y])
  =^  l  w  (go w fed t0 [%later %owner r %.y])
  =/  on  (~(got by later:(sav w fed)) %owner)
  =^  l  w  (go w fed t0 [%playlist %owner 'p1' ['Friday' ~[r] t0]])
  =/  js  (jsn w fed /x/lists/owner)
  =^  l  w  (go w fed t0 [%later %owner r %.n])
  =^  l  w  (go w fed t0 [%drop-playlist %owner 'p1'])
  ;:  weld
    (ok %once =(~[r] on))
    (ok %json ?=([%o *] js))
    (ok %off =(~ later:(sav w fed)))
    (ok %playlist-gone =(~ (~(got by lists:(sav w fed)) %owner)))
  ==
++  test-playlists-are-bound
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)]])
  =/  put
    |=  [w=world n=@ud]
    (run w fed fed t0 (do-poke %kinora-action !>(`action:sur`[%playlist %owner (scot %ud n) ['P' ~ t0]])))
  =/  k=@ud  1
  |-  ^-  tang
  =/  r  (need (put w k))
  ?:  (lth k 100)  $(k +(k), w +.r)
  ;:  weld
    (ok %full ?=(~ (put +.r 101)))
    (ok %old-one-can-change ?=(^ (put +.r 7)))
  ==
++  test-gateway-hears-changes
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)]])
  =^  l0  w  (gw w fed t0)
  =^  l1  w  (go w fed t0 [%library 'movies' ['Movies' %movie]])
  =^  l2  w  (go w fed t0 [%items ~[(mk 'a1' `'PG')] ~])
  =^  l3  w  (go w fed t0 [%progress %owner [fed 'a1'] 1 2])
  ;:  weld
    (ok %library ?=([[%catalog *] ~] (ups l1 fed)))
    (ok %items ?=([[%catalog *] ~] (ups l2 fed)))
    (ok %watch ?=([[%watch *] ~] (ups l3 fed)))
  ==
::
::  the shelf cap. A host with one artist, 300 albums and 50,000 tracks has
::  50,301 items for a friend who may see all. The shelf keeps every
::  container and a track only with its album.
::
++  music-item
  |=  [id=@t k=kind:sur par=(unit iid:sur)]
  ^-  item:sur
  [id %music k par ~ id id ~ `'PG' ~ ~ ~ ~ '' '' '' '' 0 0 ~2026.1.1 ~]
++  music-host
  ^-  state-3:sur
  =/  st=state-3:sur  *state-3:sur
  =.  libs.st  (~(put by *(map lid:sur library:sur)) 'music' ['Music' %music])
  =/  its=(list item:sur)
    :-  (music-item 'ar' %artist ~)
    %+  weld
      (turn (gulf 1 300) |=(n=@ud (music-item (crip "al{((d-co:co 1) n)}") %album `'ar')))
    %+  turn  (gulf 1 50.000)
    |=  n=@ud
    (music-item (crip "t{((d-co:co 1) n)}") %track `(crip "al{((d-co:co 1) +((mod n 300)))}"))
  =.  items.st  (~(gas by *(map iid:sur item:sur)) (turn its |=(i=item:sur [iid.i i])))
  =.  shares.st  (~(put by shares.st) pel [(old-lim no-limits:pol) %.y %.n t0])
  st
++  music-world
  ^-  world
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)] [pel (boot pel)]])
  (need (bind (run w fed fed t0 (do-load agent `!>(music-host))) |=([* x=world] x)))
++  fact-of
  |=  cs=(list card)
  ^-  (list shelf-fact:sur)
  %+  murn  cs
  |=  c=card
  ?.  ?=([%give %fact * *] c)  ~
  ?.  =(%kinora-shelf p.cage.p.c)  ~
  `!<(shelf-fact:sur q.cage.p.c)
++  test-full-cap-keeps-every-container
  =/  w=world  music-world
  =/  r  (need (run w fed pel t0 (do-watch /shelf/'~pel')))
  =/  f  (fact-of -.r)
  ?>  ?=([[%0 %full *] ~] f)
  =/  its=(list item:sur)  items.+>.i.f
  =/  have  (~(gas in *(set iid:sur)) (turn its |=(i=item:sur iid.i)))
  =/  orphans  (skim its |=(i=item:sur &(?=(^ parent.i) !(~(has in have) u.parent.i))))
  ;:  weld
    (ok %capped =(50.000 (lent its)))
    (ok %no-orphan =(~ orphans))
    (ok %all-containers &((~(has in have) 'ar') (levy (gulf 1 300) |=(n=@ud (~(has in have) (crip "al{((d-co:co 1) n)}"))))))
  ==
++  test-owner-learns-the-cut
  =/  w=world  music-world
  =/  j  (jsn w fed /x/shares)
  ?>  ?=([%o *] j)
  =/  one  (~(got by p.j) '~pel')
  ?>  ?=([%o *] one)
  (ok %cut =(`n+'301' (~(get by p.one) 'cut')))
++  test-delta-over-the-cap-is-a-full-shelf
  =/  w=world  music-world
  =/  r  (need (run w fed pel t0 (do-watch /shelf/'~pel')))
  =/  w2=world  +.r
  =/  new  (music-item 'tnew' %track `'al1')
  =/  r2u  (run w2 fed fed t0 (do-poke %kinora-action !>(`action:sur`[%items ~[new] ~])))
  ?~  r2u  (ok %poke-crashed %.n)
  =/  r2  u.r2u
  =/  f  (fact-of -.r2)
  ?.  ?=([[%0 %full *] ~] f)  (ok %not-one-full %.n)
  ::  one fact, a whole shelf, and the cut track is not in it
  ?>  ?=([[%0 %full *] ~] f)
  =/  its=(list item:sur)  items.+>.i.f
  =/  have  (~(gas in *(set iid:sur)) (turn its |=(i=item:sur iid.i)))
  ;:  weld
    (ok %capped =(50.000 (lent its)))
    (ok %no-orphan =(~ (skim its |=(i=item:sur &(?=(^ parent.i) !(~(has in have) u.parent.i))))))
  ==
++  test-delete-back-under-the-cap-is-a-full-shelf
  =/  w=world  music-world
  =/  r  (need (run w fed pel t0 (do-watch /shelf/'~pel')))
  =/  del
    |=  [lo=@ud hi=@ud]
    ^-  action:sur
    [%items ~ (turn (gulf lo hi) |=(n=@ud (crip "t{((d-co:co 1) n)}")))]
  =/  r1  (need (run +.r fed fed t0 (do-poke %kinora-action !>((del 1 200)))))
  =/  r2u  (run +.r1 fed fed t0 (do-poke %kinora-action !>((del 201 400))))
  ?~  r2u  (ok %poke-crashed %.n)
  =/  f  (fact-of -.u.r2u)
  ?.  ?=([[%0 %full *] ~] f)  (ok %not-one-full %.n)
  ::  50,301 less 400, and the shelf holds all of it
  (ok %every-visible-item =(49.901 (lent items.+>.i.f)))
::  three albums go and take 500 tracks out of sight with them, which is what
::  brings the shelf under the cap
::
++  test-hidden-children-count-toward-the-cap
  =/  w=world  music-world
  =/  r  (need (run w fed pel t0 (do-watch /shelf/'~pel')))
  =/  r2u  (run +.r fed fed t0 (do-poke %kinora-action !>(`action:sur`[%items ~ ~['al1' 'al2' 'al3']])))
  ?~  r2u  (ok %poke-crashed %.n)
  =/  f  (fact-of -.u.r2u)
  ?.  ?=([[%0 %full *] ~] f)  (ok %not-one-full %.n)
  (ok %every-visible-item =(49.798 (lent items.+>.i.f)))
::
::  watching together
::
++  rid   'aaaaaaaaaaaaaaaa'
++  d1    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
++  d2    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
++  fa    ^-(ref:sur [fed 'a1'])
++  fb    ^-(ref:sur [fed 'b1'])
++  sec   |=(n=@ud ^-(@da (add t0 (mul n ~s1))))
++  dn    |=(n=@ud ^-(@t (crip (snoc `tape`(reap 31 'e') (snag n "0123456789abcdef")))))
++  begin  ^-(action:sur [%room rid %owner d1 fa (sy ~[pel]) &])
++  beat-a
  |=  [host=ship id=@t pid=@ta d=@t act=beat-act:sur w=?]
  ^-  action:sur
  [%beat host id pid d act w]
++  rview
  |=  l=(list update:sur)
  ^-  (list view:sur)
  (murn l |=(u=update:sur ?:(?=(%room -.u) `view.u ~)))
++  v1
  |=  l=(list view:sur)
  ^-  view:sur
  ?>(?=(^ l) i.l)
++  r1
  |=  l=(list (map @t json))
  ^-  (map @t json)
  ?>(?=(^ l) i.l)
++  rep
  |=  [n=@ud w=world f=$-([@ud world] world)]
  ^-  world
  =/  i  0
  |-  ^-  world
  ?:  =(i n)  w
  $(i +(i), w (f i w))
++  rid-n
  |=  n=@ud
  ^-  @t
  (crip (weld "aaaaaaaaaaaaaaa" (trip (snag n "012345678"))))
++  many-ships
  |=  n=@ud
  ^-  (set ship)
  %-  silt
  %+  turn  (gulf 1 n)
  |=(k=@ud `@p`(add 1.000.000 k))
++  rover
  |=  l=(list update:sur)
  ^-  (list [ship @t])
  (murn l |=(u=update:sur ?:(?=(%room-over -.u) `[host.u id.u] ~)))
++  has-c
  |=  [l=left c=card]
  ^-  ?
  ?=(^ (find ~[c] (turn l |=([* x=card] x))))
++  timers-of
  |=  l=left
  ^-  (list card)
  (skim (turn l |=([* x=card] x)) |=(c=card ?=([%pass * %arvo *] c)))
++  rows
  |=  [w=world who=ship pid=@ta]
  ^-  (list (map @t json))
  =/  j  (jsn w who /x/rooms/[pid])
  ?>  ?=([%a *] j)
  (turn p.j |=(x=json ?>(?=([%o *] x) p.x)))
++  peer-to
  |=  [w=world to=ship from=ship now=@da p=peer:sur]
  ^-  (unit [(list card) world])
  (run w to from now (do-poke %kinora-peer !>(p)))
++  act-at
  |=  [w=world who=ship now=@da a=action:sur]
  ^-  (unit [(list card) world])
  (run w who who now (do-poke %kinora-action !>(a)))
++  has-atom
  |=  [n=* a=@]
  ^-  ?
  ?@(n =(n a) |((has-atom -.n a) (has-atom +.n a)))
++  more-ships
  |=  w=world
  ^-  world
  =.  w  (~(put by w) nec (boot nec))
  =^  l  w  (go w fed t0 [%share nec lim %.n])
  =^  l  w  (go w nec t0 [%accept fed])
  w
::  the world of ~fed with a room, ~pel invited
++  with-room
  ^-  world
  =/  w  base
  =^  l  w  (go w fed t0 begin)
  w
++  test-room-start-and-beat
  =/  w  base
  =^  l1  w  (go w fed t0 begin)
  =^  l2  w  (go w pel (sec 10) (beat-a fed rid %owner d2 ~ |))
  =^  l3  w  (go w fed (sec 20) (beat-a fed rid %owner d1 %play |))
  =/  vf  (rview (ups l1 fed))
  =/  vp  (rview (ups l1 pel))
  =/  v2f  (rview (ups l2 fed))
  =/  v2p  (rview (ups l2 pel))
  =/  v3p  (rview (ups l3 pel))
  ;:  weld
    (ok %fed-view =(`(list view:sur)`~[[fed rid `fa `d1 & | 0 ~[[fed 1]] ~]] vf))
    (ok %pel-view =(`(list view:sur)`~[[fed rid `fa ~ | | 0 ~ ~]] vp))
    (ok %timer-at-30 =(~[[%pass /room %arvo %b %wait (sec 30)]] (timers-of l1)))
    ::  pel is in the room
    (ok %fed-sees-pel =(1 (lent v2f)))
    (ok %seats-of-fed =(1 (lent v2f)))
    (ok %both-seated =((silt seats:(v1 v2f)) (silt `(list [ship @ud])`~[[fed 1] [pel 1]])))
    (ok %pel-sees-room &(=(1 (lent v2p)) =(open:(v1 v2p) &) =(by:(v1 v2p) ~) =(play:(v1 v2p) |)))
    (ok %no-timer-change =(~ (timers-of l2)))
    ::  fed plays: pel sees it, and the timer moves to pel's seat
    (ok %pel-sees-play &(=(1 (lent v3p)) play:(v1 v3p)))
    (ok %timer-moves =(~[[%pass /room %arvo %b %rest (sec 30)] [%pass /room %arvo %b %wait (sec 40)]] (timers-of l3)))
  ==
++  test-room-timers-and-end
  =/  w  with-room
  =^  l2  w  (go w pel (sec 10) `action:sur`[%beat fed rid %owner d2 ~ |])
  ::  every seat is gone at 40, and an empty room lasts five minutes
  =^  l3  w  (fan fed (sec 40) (run w fed fed (sec 40) (do-arvo /room [%behn %wake ~])))
  =/  mid  ~(wyt by rooms:(sav w fed))
  =/  before  (rows w pel %owner)
  =^  l6  w  (fan fed (sec 340) (run w fed fed (sec 340) (do-arvo /room [%behn %wake ~])))
  ;:  weld
    (ok %empty-for-five-minutes =(~[[%pass /room %arvo %b %wait (sec 340)]] (timers-of l3)))
    (ok %still-there =(1 mid))
    (ok %still-listed =(1 (lent before)))
    (ok %over-told-fed =(~[[fed rid]] (rover (ups l6 fed))))
    (ok %over-told-pel =(~[[fed rid]] (rover (ups l6 pel))))
    (ok %gone-on-fed =(~ rooms:(sav w fed)))
    (ok %gone-on-pel =(~ visits:(sav w pel)))
    (ok %no-timer-left =(~ (timers-of l6)))
    (ok %empty-list =(~ (rows w pel %owner)))
  ==
++  test-room-limits-of-the-ship
  =/  w  base
  ::  eight rooms and no more
  =/  w  (rep 8 base |=([i=@ud w=world] (need (bind (act-at w fed t0 [%room (rid-n i) %owner d1 fa ~ &]) |=([* x=world] x)))))
  =/  ninth  (act-at w fed t0 [%room (rid-n 8) %owner d1 fa ~ &])
  =/  again  (act-at w fed t0 [%room (rid-n 0) %owner d1 fa ~ &])
  ;:  weld
    (ok %eight-rooms =(8 ~(wyt by rooms:(sav w fed))))
    (ok %ninth-refused ?=(~ ninth))
    (ok %same-id-refused ?=(~ again))
  ==
++  test-room-refused-actions
  =/  w  (more-ships base)
  =/  w2  (mk-with-kid w)
  =/  run-a  |=(a=action:sur ^-(? ?=(~ (act-at w2 fed t0 a))))
  ;:  weld
    (ok %bad-id (run-a [%room 'short' %owner d1 fa ~ &]))
    (ok %upper-id (run-a [%room 'AAAAAAAAAAAAAAAA' %owner d1 fa ~ &]))
    (ok %bad-dev (run-a [%room rid %owner 'bbbb' fa ~ &]))
    (ok %no-profile (run-a [%room rid 'nobody' d1 fa ~ &]))
    (ok %no-film (run-a [%room rid %owner d1 [fed 'zz9999zz'] ~ &]))
    (ok %stranger (run-a [%room rid %owner d1 fa (sy ~[~bus]) &]))
    (ok %ourselves (run-a [%room rid %owner d1 fa (sy ~[fed]) &]))
    (ok %managed-invites (run-a [%room rid 'kid' d1 fa (sy ~[pel]) &]))
    (ok %seventeen-ships ?=(~ (act-at w2 fed t0 [%room rid %owner d1 fa (many-ships 17) &])))
    (ok %end-unknown (run-a [%room-end rid %owner d1]))
    (ok %beat-unknown (run-a (beat-a fed rid %owner d1 ~ |)))
    (ok %beat-bad-profile (run-a (beat-a pel rid 'nobody' d1 ~ |)))
    (ok %start-ok ?=(^ (act-at w2 fed t0 [%room rid 'kid' d1 fa ~ &])))
  ==
++  mk-with-kid
  |=  w=world
  ^-  world
  =^  l  w  (go w fed t0 [%profile 'kid' ['Kid' '#112233' %.n lim]])
  =^  l  w  (go w pel t0 [%profile 'kid' ['Kid' '#112233' %.n lim]])
  w
++  test-room-end-and-steering
  =/  w  (mk-with-kid with-room)
  =^  l  w  (go w pel (sec 5) (beat-a fed rid 'kid' d2 ~ |))
  ::  a seek past 48 hours refuses the whole beat
  =/  far  (act-at w pel (sec 6) (beat-a fed rid %owner d2 [%seek 172.800.001] |))
  =/  far2  (peer-to w fed pel (sec 6) [%0 %beat rid d2 [%seek 172.800.001] |])
  =/  ok2  (peer-to w fed pel (sec 6) [%0 %beat rid d2 [%seek 172.800.000] |])
  ::  a stranger device that is not the starter's cannot end the room, an owner can
  =/  no  (act-at w fed (sec 6) [%room-end rid 'kid' d2])
  =/  yes  (act-at w fed (sec 6) [%room-end rid 'kid' d1])
  =/  own  (act-at w fed (sec 6) [%room-end rid %owner d2])
  ;:  weld
    (ok %local-seek-refused ?=(~ far))
    (ok %peer-seek-refused ?=(~ far2))
    (ok %max-seek-ok ?=(^ ok2))
    (ok %kid-cannot-end ?=(~ no))
    (ok %starter-ends ?=(^ yes))
    (ok %owner-ends ?=(^ own))
  ==
++  test-room-hostile-peers
  =/  w  (more-ships with-room)
  =/  keep  (sav w fed)
  ::  nec has a share with fed but was not invited
  =/  not-invited  (peer-to w fed nec (sec 5) [%0 %beat rid d2 ~ |])
  ::  a ship with no share at all
  =/  w0  (~(put by with-room) ~bus (boot ~bus))
  =/  no-share  (peer-to w0 fed ~bus (sec 5) [%0 %beat rid d2 ~ |])
  =/  no-invite  (peer-to w0 pel ~bus (sec 5) [%0 %room 'cccccccccccccccc' fa])
  ::  unknown room, bad ids
  =/  unknown  (peer-to w fed pel (sec 5) [%0 %beat 'cccccccccccccccc' d2 ~ |])
  =/  bad-id  (peer-to w fed pel (sec 5) [%0 %beat 'short' d2 ~ |])
  =/  bad-dev  (peer-to w fed pel (sec 5) [%0 %beat rid 'bbbb' ~ |])
  =/  nuke  (run w fed pel (sec 5) (do-poke %kinora-peer !>([%0 %nuke ~])))
  ::  we do not beat on our own room from outside
  =/  self  (run w fed fed (sec 5) (do-poke %kinora-peer !>(`peer:sur`[%0 %beat rid d2 ~ |])))
  =/  fine  (peer-to w fed pel (sec 5) [%0 %beat rid d2 ~ |])
  ;:  weld
    (ok %not-invited ?=(~ not-invited))
    (ok %no-share ?=(~ no-share))
    (ok %no-share-invite ?=(~ no-invite))
    (ok %unknown-room ?=(~ unknown))
    (ok %bad-room-id ?=(~ bad-id))
    (ok %bad-device ?=(~ bad-dev))
    (ok %unknown-tag ?=(~ nuke))
    (ok %self-refused ?=(~ self))
    (ok %invited-fine ?=(^ fine))
    (ok %nothing-changed =(keep (sav w fed)))
  ==
++  test-room-devices-of-one-ship
  =/  w  with-room
  =/  n  0
  =|  oks=(list ?)
  |-  ^-  tang
  ?:  =(n 9)
    ;:  weld
      (ok %eight-devices-fine =(oks (reap 8 %.y)))
    ==
  =/  r  (peer-to w fed pel (sec 5) [%0 %beat rid (dn n) ~ |])
  ?:  =(n 8)
    (weld (ok %ninth-device-refused ?=(~ r)) $(n +(n)))
  ?~  r  (ok %device-refused %.n)
  $(n +(n), w +.u.r, oks [%.y oks])
++  test-room-invitations-are-bounded
  =/  w  base
  =/  w  (rep 8 base |=([i=@ud w=world] (need (bind (peer-to w pel fed t0 [%0 %room (rid-n i) fa]) |=([* x=world] x)))))
  =/  ninth  (peer-to w pel fed t0 [%0 %room (rid-n 8) fa])
  ::  a repeat is no change, and it does not count
  =/  repeat  (peer-to w pel fed t0 [%0 %room (rid-n 0) fb])
  ::  128 in all
  =/  st  (sav w pel)
  =.  visits.st
    =/  i  1
    =/  m=(map [ship @t] visit:sur)  ~
    |-  ^-  (map [ship @t] visit:sur)
    ?:  (gth i 128)  m
    $(i +(i), m (~(put by m) [`@p`(add 1.000.000 i) (scot %ud i)] [fa | 0 | ~ ~ t0]))
  =/  big  (need (run w pel pel t0 (do-load agent `!>(st))))
  =/  w2  +.big
  =/  full  (peer-to w2 pel fed t0 [%0 %room 'cccccccccccccccc' fa])
  ;:  weld
    (ok %eight-invites =(8 ~(wyt by visits:(sav w pel))))
    (ok %ninth-refused ?=(~ ninth))
    (ok %repeat-ignored &(?=(^ repeat) =(ref:(~(got by visits:(sav +.u.repeat pel)) [fed (rid-n 0)]) fa)))
    (ok %over-128-refused ?=(~ full))
  ==
++  test-room-place-is-only-from-the-host
  =/  w  (more-ships with-room)
  =/  keep  (sav w pel)
  =/  st  [%0 %place rid & 5.000 & ~[[pel 1]] ~]
  ::  from a ship that did not invite us, and one we have no share with
  =/  from-nec  (peer-to w pel nec (sec 5) st)
  =/  from-bus  (peer-to (~(put by w) ~bus (boot ~bus)) pel ~bus (sec 5) st)
  ::  for a room we do not know
  =/  unknown  (peer-to w pel fed (sec 5) [%0 %place 'cccccccccccccccc' & 5.000 & ~ ~])
  ::  from the host, but too big
  =/  far  (peer-to w pel fed (sec 5) [%0 %place rid & 172.800.001 & ~ ~])
  =/  many  (peer-to w pel fed (sec 5) [%0 %place rid & 5 & (turn (gulf 1 17) |=(n=@ud [`@p`(add 1.000.000 n) 1])) ~])
  =/  many-h  (peer-to w pel fed (sec 5) [%0 %place rid & 5 & ~ (turn (gulf 1 17) |=(n=@ud `@p`(add 1.000.000 n)))])
  =/  huge  (peer-to w pel fed (sec 5) [%0 %place rid & 5 & ~[[pel 33]] ~])
  =/  big-ship  (peer-to w pel fed (sec 5) [%0 %place rid & 5 & ~[[(bex 128) 1]] ~])
  =/  comet  (peer-to w pel fed (sec 5) [%0 %place rid & 5 & ~[[(bex 80) 1]] ~])
  =/  good  (peer-to w pel fed (sec 5) st)
  ;:  weld
    (ok %nec-dropped &(?=(^ from-nec) =(~ -.u.from-nec) =(keep (sav +.u.from-nec pel))))
    (ok %bus-dropped &(?=(^ from-bus) =(~ -.u.from-bus)))
    (ok %unknown-dropped &(?=(^ unknown) =(keep (sav +.u.unknown pel))))
    (ok %too-far ?=(~ far))
    (ok %too-many-seats ?=(~ many))
    (ok %too-many-holds ?=(~ many-h))
    (ok %too-many-devices ?=(~ huge))
    (ok %ship-too-big ?=(~ big-ship))
    (ok %comet-may-sit ?=(^ comet))
    (ok %host-place ?=(^ good))
    (ok %place-taken =(5.000 pos:(~(got by visits:(sav +:(need good) pel)) [fed rid])))
  ==
++  test-room-hide
  =/  w  with-room
  =^  l  w  (go w pel (sec 1) [%room-hide fed rid])
  =/  late  (peer-to w pel fed (sec 2) [%0 %place rid & 5 & ~ ~])
  =/  gone  (rover (ups l pel))
  ;:  weld
    (ok %told-gateway =(~[[fed rid]] gone))
    (ok %visit-gone =(~ visits:(sav w pel)))
    (ok %late-place-dropped &(?=(^ late) =(~ visits:(sav +.u.late pel))))
  ==
++  test-room-scry-by-profile
  =/  w  (mk-with-kid base)
  =^  l  w  (go w fed t0 [%room rid %owner d1 fa (sy ~[pel]) &])
  =^  l  w  (go w fed t0 [%room 'bbbbbbbbbbbbbbbb' %owner d1 fb (sy ~[pel]) &])
  =/  kid  (rows w pel 'kid')
  =/  own  (rows w pel %owner)
  =/  hidden  (skim own |=(m=(map @t json) =(~ (~(got by m) 'ref'))))
  =/  fed-own  (rows w fed %owner)
  ::  a managed profile of the host that cannot play the film, but an owner can
  =/  w2  (mk-with-kid w)
  =/  nobody  (jsn w pel /x/state)
  ;:  weld
    (ok %kid-sees-only-its-film &(=(1 (lent kid)) =(s+rid (~(got by (r1 kid)) 'id')) =(s+'~fed:a1' (~(got by (r1 kid)) 'ref'))))
    (ok %owner-sees-both =(2 (lent own)))
    (ok %owner-hidden-one &(=(1 (lent hidden)) =(s+'bbbbbbbbbbbbbbbb' (~(got by (r1 hidden)) 'id'))))
    (ok %host-sees-both =(2 (lent fed-own)))
    (ok %no-such-profile =(~ (peek w pel pel /x/rooms/nobody)))
    (ok %version-is-6 =(n+'6' (~(got by ?>(?=(%o -.nobody) p.nobody)) 'version')))
  ==
++  test-room-ends-with-its-starter
  =/  w  (mk-with-kid base)
  =^  l  w  (go w fed t0 [%room rid 'kid' d1 fa ~ &])
  =^  l2  w  (go w fed (sec 5) [%drop-profile 'kid'])
  =/  w3  (mk-with-kid base)
  =^  l3  w3  (go w3 fed t0 [%room rid 'kid' d1 fa ~ &])
  =^  l4  w3  (go w3 fed (sec 5) [%items ~ ~['a1']])
  ;:  weld
    (ok %profile-gone =(~ rooms:(sav w fed)))
    (ok %told-of-profile =(~[[fed rid]] (rover (ups l2 fed))))
    (ok %timer-removed ?=([[%pass * %arvo %b %rest *] ~] (timers-of l2)))
    (ok %film-gone =(~ rooms:(sav w3 fed)))
    (ok %told-of-film =(~[[fed rid]] (rover (ups l4 fed))))
  ==
++  test-room-ends-with-a-share
  =/  w  with-room
  =^  l  w  (go w pel (sec 5) (beat-a fed rid %owner d2 ~ |))
  =/  w2  w
  ::  the host stops sharing
  =^  l2  w  (go w fed (sec 6) [%unshare pel])
  ::  the viewer leaves
  =^  l3  w2  (go w2 pel (sec 6) [%leave fed])
  =/  r2  (~(got by rooms:(sav w fed)) rid)
  =/  r3  (~(got by rooms:(sav w2 fed)) rid)
  ;:  weld
    (ok %pel-visit-gone =(~ visits:(sav w pel)))
    (ok %pel-told =(~[[fed rid]] (rover (ups l2 pel))))
    (ok %fed-seat-gone =(~ (skim ~(tap by devs.r2) |=([k=[s=ship @t] *] =(s.k pel)))))
    (ok %fed-invite-gone !(~(has in ships.r2) pel))
    (ok %leave-clears-visit =(~ visits:(sav w2 pel)))
    (ok %leave-clears-seat =(~ (skim ~(tap by devs.r3) |=([k=[s=ship @t] *] =(s.k pel)))))
    (ok %leave-clears-invite !(~(has in ships.r3) pel))
    ::  and ~pel can no more beat
    (ok %pel-cannot-beat ?=(~ (peer-to w fed pel (sec 7) [%0 %beat rid d2 ~ |])))
  ==
++  test-room-names-stay-home
  =/  w  base
  =^  l  w  (go w fed t0 [%profile 'zed' ['Zaphod Prime' '#7c8aa5' %.y no-limits:pol]])
  =^  l  w  (go w pel t0 [%profile 'tri' ['Trillian Prime' '#7c8aa5' %.y no-limits:pol]])
  =/  it  (mk 'a1' `'PG')
  =^  l  w  (go w fed t0 [%items ~[it(title 'Harbor Lights Secret')] ~])
  =/  s1  (need (act-at w fed t0 [%room rid 'zed' d1 fa (sy ~[pel]) &]))
  =/  s2  (need (peer-to +.s1 pel fed t0 [%0 %room rid fa]))
  =/  s3  (need (act-at +.s2 pel (sec 5) (beat-a fed rid 'tri' d2 ~ |)))
  =/  s4  (need (run +.s3 fed pel (sec 5) (do-poke %kinora-peer !>(`peer:sur`[%0 %beat rid d2 %pause &]))))
  =/  all=(list card)  :(weld -.s1 -.s2 -.s3 -.s4)
  =/  out  (peers all)
  =/  leak
    |=  a=@
    ^-  ?
    (lien out |=([* p=peer:sur] (has-atom p a)))
  ;:  weld
    (ok %sent-something =(3 (lent out)))
    (ok %no-fed-name !(leak 'Zaphod Prime'))
    (ok %no-pel-name !(leak 'Trillian Prime'))
    (ok %no-title !(leak 'Harbor Lights Secret'))
    (ok %no-pid !(leak 'zed'))
  ==
++  test-upgrade-from-state-3-keeps-everything
  =/  it  (mk 'a1' `'PG')
  =/  old=state-3:sur  *state-3:sur
  =.  rev.old  11
  =.  libs.old  (~(put by libs.old) 'movies' ['Movies' %movie])
  =.  items.old  (~(put by items.old) 'a1' it)
  =.  edits.old  (~(put by edits.old) 'z9' (old-edit to-r))
  =.  profiles.old  (~(put by profiles.old) 'kid' ['Kid' '#112233' %.n (old-lim lim)])
  =.  shares.old  (~(put by shares.old) pel [(old-lim lim) %.y %.n t0])
  =.  watched.old  (~(put by watched.old) ['kid' fa] [10 100 %.n 1 t0])
  =.  later.old  (~(put by later.old) 'kid' ~[fa])
  =.  shelves.old
    (~(put by shelves.old) nec [%live ~ (~(put by *(map iid:sur item:sur)) 'a1' it) %.y ~ t0 5 77])
  =/  w=world  (~(gas by *world) ~[[fed (boot fed)]])
  =/  r  (need (run w fed fed t0 (do-load agent `!>(old))))
  =.  w  +.r
  =/  s  (sav w fed)
  ::  and it takes a room
  =/  w2  (need (bind (act-at w fed t0 [%room rid 'kid' d1 fa ~ &]) |=([* x=world] x)))
  ;:  weld
    (ok %no-cards =(~ -.r))
    (ok %tag =(%6 -.s))
    (ok %same-fields =([rev.s libs.s items.s shelves.s watched.s later.s lists.s streams.s serving.s asking.s] [rev.old libs.old items.old shelves.old watched.old later.old lists.old streams.old serving.old asking.old]))
    (ok %same-edits =((my ~[['z9' to-r]]) edits.s))
    (ok %same-kid =(`['Kid' '#112233' %.n lim] (~(get by profiles.s) 'kid')))
    (ok %same-share =((my ~[[pel [lim %.y %.n t0]]]) shares.s))
    (ok %nothing-else =([~ ~ ~ ~] [rooms.s visits.s folders.s groups.s]))
    (ok %room-starts =(1 ~(wyt by rooms:(sav w2 fed))))
  ==
::  a room that is waiting when the upgrade comes
::
++  test-upgrade-from-state-4-keeps-a-hold
  =/  w  with-room
  =/  s  (sav w fed)
  =/  r=room:sur  (~(got by rooms.s) rid)
  =/  was=room-4:sur
    :*  ref.r  pid.r  by.r  open.r  t0  t0  ships.r
        %-  ~(gas by *(map [ship @t] seat-4:sur))
        ~[[[fed d1] [(sec 9) | *@da]] [[pel d2] [(sec 9) & (sec 17)]] [[pel d1] [(sec 9) & (sec 20)]]]
        &  4.000  (sec 9)
    ==
  =/  old=state-4:sur
    =/  s5  (down s)
    s5(- %4, rooms (~(put by *(map @t room-4:sur)) rid was))
  =/  l  (need (run w fed fed (sec 10) (do-load agent `!>(old))))
  =/  n  (sav +.l fed)
  =/  m=room:sur  (~(got by rooms.n) rid)
  ;:  weld
    (ok %no-cards =(~ -.l))
    (ok %tag =(%6 -.n))
    (ok %the-rest =([rev.n libs.n items.n profiles.n shares.n shelves.n visits.n] [rev.s libs.s items.s profiles.s shares.s shelves.s visits.s]))
    (ok %same-room =([ref.was pid.was by.was open.was ships.was play.was pos.was at.was] [ref.m pid.m by.m open.m ships.m play.m pos.m at.m]))
    (ok %same-deadline =((sec 17) (next:rm m)))
    (ok %held =((sy ~[pel]) (hold-ships:rm m)))
    (ok %still-held =((sy ~[pel]) (hold-ships:rm (need (tick:rm m (sec 16))))))
    (ok %let-go =(~ (hold-ships:rm (need (tick:rm m (sec 17))))))
  ==
++  test-room-visit-ages-out
  =/  w  with-room
  =/  poke  |=([w=world now=@da] (fan pel now (peer-to w pel fed now [%0 %room-over 'cccccccccccccccc'])))
  =^  l1  w  (poke w (add t0 (sub ~h12 ~s1)))
  =/  kept  ~(wyt by visits:(sav w pel))
  =^  l2  w  (poke w (add t0 ~h12))
  ;:  weld
    (ok %kept-until-then &(=(1 kept) =(~ (rover (ups l1 pel)))))
    (ok %gone-after =(~ visits:(sav w pel)))
    (ok %told =(~[[fed rid]] (rover (ups l2 pel))))
  ==
++  test-reload-with-a-room-sets-no-second-timer
  =/  w  with-room
  =/  r  (need (run w fed fed (sec 3) (do-load agent ~)))
  (ok %no-cards =(~ -.r))
::  the scry also judges folders, groups, profiles and shares. A new folder
::  has no id until it is poked, so the caller chooses one (12 lowercase
::  letters or digits) and a later action in the same list names it.
::
++  fold-a  'outerouterou'
++  fold-b  'innerinnerin'
::  limits that see only what a folder gives
::
++  folds
  |=  fs=(set fid:sur)
  ^-  limits:sur
  =/  l=limits:sur  lim
  l(libs `~, folders fs)
++  lim-json
  ^-  @t
  '{"libs":[],"items":[],"age":13,"unrated":false,"allow":[],"block":[],"downloads":true,"height":null,"streams":null,"until":null,"folders":["freshfreshfr"]}'
++  with-folders
  ::  a kid who sees only the folder outer, and a title in the folder inner
  |=  w=world
  ^-  world
  =^  l  w  (go w fed t0 [%items ~[(mk 'cccccccc' `'PG')] ~])
  =^  l  w  (go w fed t0 [%folder fold-a 'Outer' ~])
  =^  l  w  (go w fed t0 [%folder fold-b 'Inner' ~])
  =^  l  w  (go w fed t0 [%folder-items fold-b ~[[fed 'cccccccc']] ~])
  =^  l  w  (go w fed t0 [%profile 'kid' ['Kid' '#112233' %.n (folds (sy ~[fold-a]))]])
  w
++  test-would-a-new-folder-is-named-by-its-caller
  ::  make the folder, put the title in it, then give it. All in one list.
  =/  w  (with-kid base)
  =^  l  w  (go w fed t0 [%items ~[(mk 'cccccccc' `'PG')] ~])
  =^  l  w  (go w fed t0 [%profile 'kid' ['Kid' '#112233' %.n (folds ~)]])
  =/  mk-f  '{"folder":{"fid":"freshfreshfr","name":"Fresh","parent":null}}'
  =/  put   '{"folder-items":{"fid":"freshfreshfr","add":["~fed:cccccccc"],"del":[]}}'
  =/  give  (rap 3 '{"profile":{"pid":"kid","profile":{"name":"Kid","color":"#112233","owner":false,"limits":' lim-json '}}}' ~)
  =/  good  (jsn w fed (would-path (rap 3 '[' mk-f ',' put ',' give ']' ~)))
  ::  the grant first names a folder that is not there yet, which is dropped
  =/  late  (jsn w fed (would-path (rap 3 '[' give ',' mk-f ',' put ']' ~)))
  ::  a title that is not in the catalog cannot be filed
  =/  gone  '{"folder-items":{"fid":"freshfreshfr","add":["~fed:zzzzzzzz"],"del":[]}}'
  =/  bad  (jsn w fed (would-path (rap 3 '[' mk-f ',' gone ']' ~)))
  =/  nofolder  (jsn w fed (would-path (rap 3 '[' put ']' ~)))
  =/  k  (at good ~['profiles' 'kid' 'gain'])
  ?>  ?=(^ k)
  ;:  weld
    (ok %kid-gains-the-title =(one-gain (at u.k ~['count'])))
    (ok %named =((some `json`a+~[s+'~fed:cccccccc']) (at u.k ~['refs'])))
    (ok %grant-before-folder-is-nothing =(~ (at late ~['profiles' 'kid'])))
    (ok %unknown-title-refused =((some `json`s+'refused') (at bad ~['error'])))
    (ok %unknown-folder-refused =((some `json`s+'refused') (at nofolder ~['error'])))
    (ok %nothing-stored =(~ (~(get by folders:(sav w fed)) 'freshfreshfr')))
  ==
++  test-would-a-folder-move-grants-and-takes-away
  =/  w  (with-folders base)
  =/  into  '[{"folder":{"fid":"innerinnerin","name":"Inner","parent":"outerouterou"}}]'
  =/  j  (jsn w fed (would-path into))
  ::  and out again, once it is in
  =^  l  w  (go w fed t0 [%folder fold-b 'Inner' `fold-a])
  =/  out  '[{"folder":{"fid":"innerinnerin","name":"Inner","parent":null}}]'
  =/  k  (jsn w fed (would-path out))
  ;:  weld
    (ok %moved-in-gains =(one-gain (at j ~['profiles' 'kid' 'gain' 'count'])))
    (ok %moved-in-names =((some `json`a+~[s+'~fed:cccccccc']) (at j ~['profiles' 'kid' 'gain' 'refs'])))
    (ok %moved-out-loses =(one-gain (at k ~['profiles' 'kid' 'lose' 'count'])))
    (ok %moved-out-gains-nothing =((some `json`n+~.0) (at k ~['profiles' 'kid' 'gain' 'count'])))
  ==
++  test-would-a-group-change-and-delete
  =/  w  (with-folders base)
  =^  l  w  (go w fed t0 [%folder-items fold-a ~[[fed 'cccccccc']] ~])
  ::  the kid is in a group that grants nothing, and then one that grants the folder
  =^  l  w  (go w fed t0 [%profile 'kid' ['Kid' '#112233' %.n (folds ~)]])
  =^  l  w  (go w fed t0 [%group 'groupgroupgr' ['Fam' (sy ~['kid']) ~ ~ ~ ~ %.n ~]])
  =/  grant  '[{"group":{"gid":"groupgroupgr","group":{"name":"Fam","pids":["kid"],"ships":[],"libs":[],"folders":["outerouterou"],"age":null,"unrated":false,"block":[]}}}]'
  =/  j  (jsn w fed (would-path grant))
  =^  l  w  (go w fed t0 [%group 'groupgroupgr' ['Fam' (sy ~['kid']) ~ ~ (sy ~[fold-a]) ~ %.n ~]])
  =/  drop  '[{"drop-group":{"gid":"groupgroupgr"}}]'
  =/  k  (jsn w fed (would-path drop))
  ;:  weld
    (ok %group-grant-gains =(one-gain (at j ~['profiles' 'kid' 'gain' 'count'])))
    (ok %group-delete-loses =(one-gain (at k ~['profiles' 'kid' 'lose' 'count'])))
    (ok %group-delete-names =((some `json`a+~[s+'~fed:cccccccc']) (at k ~['profiles' 'kid' 'lose' 'refs'])))
  ==
++  test-would-a-profile-limits-change
  =/  w  (with-kid base)
  =/  l  '{"libs":null,"items":[],"age":null,"unrated":true,"allow":[],"block":[],"downloads":true,"height":null,"streams":null,"until":null,"folders":[]}'
  =/  open  (rap 3 '[{"profile":{"pid":"kid","profile":{"name":"Kid","color":"#112233","owner":false,"limits":' l '}}}]' ~)
  =/  j  (jsn w fed (would-path open))
  =/  shut  '[{"profile":{"pid":"kid","profile":{"name":"Kid","color":"#112233","owner":false,"limits":{"libs":[],"items":[],"age":13,"unrated":false,"allow":[],"block":[],"downloads":true,"height":null,"streams":null,"until":null,"folders":[]}}}}]'
  =/  k  (jsn w fed (would-path shut))
  ;:  weld
    (ok %opening-gains =(`json`a+~[s+'~fed:b1'] (need (at j ~['profiles' 'kid' 'gain' 'refs']))))
    (ok %opening-loses-nothing =((some `json`n+~.0) (at j ~['profiles' 'kid' 'lose' 'count'])))
    (ok %shutting-gains-nothing =((some `json`n+~.0) (at k ~['profiles' 'kid' 'gain' 'count'])))
    (ok %shutting-loses-the-visible =(`json`a+~[s+'~fed:a1'] (need (at k ~['profiles' 'kid' 'lose' 'refs']))))
  ==
++  test-would-a-share-change
  =/  w  base
  =/  l  '{"libs":null,"items":[],"age":null,"unrated":true,"allow":[],"block":[],"downloads":true,"height":null,"streams":null,"until":null,"folders":[]}'
  =/  open  (rap 3 '[{"share":{"ship":"~pel","limits":' l ',"comet":false}}]' ~)
  =/  j  (jsn w fed (would-path open))
  =/  gone  '[{"unshare":{"ship":"~pel"}}]'
  =/  k  (jsn w fed (would-path gone))
  ;:  weld
    (ok %share-open-gains =(`json`a+~[s+'~fed:b1'] (need (at j ~['ships' '~pel' 'gain' 'refs']))))
    (ok %unshare-loses =(`json`a+~[s+'~fed:a1'] (need (at k ~['ships' '~pel' 'lose' 'refs']))))
    (ok %nothing-stored =(`13 age.limits:(~(got by shares:(sav w fed)) pel)))
  ==
::  a friend's title in a folder. ~pel is the ship asked, and ~fed shares its
::  film a1 with it, so ~pel has that title on its shelf of ~fed. Kid is a
::  profile of ~pel that sees only what a folder gives.
::
++  fr-title  '~fed:ffffffff'
++  fr-world
  |=  grant=(set fid:sur)
  ^-  world
  =/  w  base
  =^  l  w  (go w fed t0 [%items ~[(mk 'ffffffff' `'PG')] ~])
  =^  l  w  (go w pel t0 [%folder fold-a 'Outer' ~])
  =^  l  w  (go w pel t0 [%folder fold-b 'Inner' ~])
  =^  l  w  (go w pel t0 [%profile 'kid' ['Kid' '#112233' %.n (folds grant)]])
  w
++  fr-limits
  |=  fid=@t
  ^-  @t
  (rap 3 '{"libs":[],"items":[],"age":13,"unrated":false,"allow":[],"block":[],"downloads":true,"height":null,"streams":null,"until":null,"folders":["' fid '"]}' ~)
++  fr-kid
  |=  l=@t
  ^-  @t
  (rap 3 '{"profile":{"pid":"kid","profile":{"name":"Kid","color":"#112233","owner":false,"limits":' l '}}}' ~)
++  fr-gain
  |=  j=json
  ^-  [n=(unit json) r=(unit json)]
  [(at j ~['profiles' 'kid' 'gain' 'count']) (at j ~['profiles' 'kid' 'gain' 'refs'])]
++  test-would-names-a-friends-title-filed-into-a-folder
  =/  w  (fr-world (sy ~[fold-a]))
  =/  put  '[{"folder-items":{"fid":"outerouterou","add":["~fed:ffffffff"],"del":[]}}]'
  =/  j  (jsn w pel (would-path put))
  ;:  weld
    (ok %kid-gains-one =(one-gain n:(fr-gain j)))
    (ok %names-it =((some `json`a+~[s+fr-title]) r:(fr-gain j)))
    (ok %friend-gains-nothing =((some `json`[%o ~]) (at j ~['ships'])))
  ==
++  test-would-names-a-friends-title-in-a-folder-given-to-kid
  =/  w  (fr-world ~)
  =^  l  w  (go w pel t0 [%folder-items fold-a ~[[fed 'ffffffff']] ~])
  =/  j  (jsn w pel (would-path (rap 3 '[' (fr-kid (fr-limits 'outerouterou')) ']' ~)))
  ;:  weld
    (ok %kid-gains-one =(one-gain n:(fr-gain j)))
    (ok %names-it =((some `json`a+~[s+fr-title]) r:(fr-gain j)))
  ==
++  test-would-names-a-friends-title-given-by-a-group
  =/  w  (fr-world ~)
  =^  l  w  (go w pel t0 [%folder-items fold-a ~[[fed 'ffffffff']] ~])
  =^  l  w  (go w pel t0 [%group 'groupgroupgr' ['Fam' (sy ~['kid']) ~ ~ ~ ~ %.n ~]])
  =/  grant  '[{"group":{"gid":"groupgroupgr","group":{"name":"Fam","pids":["kid"],"ships":[],"libs":[],"folders":["outerouterou"],"age":null,"unrated":false,"block":[]}}}]'
  =/  j  (jsn w pel (would-path grant))
  ;:  weld
    (ok %kid-gains-one =(one-gain n:(fr-gain j)))
    (ok %names-it =((some `json`a+~[s+fr-title]) r:(fr-gain j)))
  ==
++  test-would-names-a-friends-title-when-a-folder-moves
  =/  w  (fr-world (sy ~[fold-a]))
  =^  l  w  (go w pel t0 [%folder-items fold-b ~[[fed 'ffffffff']] ~])
  =/  into  '[{"folder":{"fid":"innerinnerin","name":"Inner","parent":"outerouterou"}}]'
  =/  j  (jsn w pel (would-path into))
  =^  l  w  (go w pel t0 [%folder fold-b 'Inner' `fold-a])
  =/  out  '[{"folder":{"fid":"innerinnerin","name":"Inner","parent":null}}]'
  =/  k  (jsn w pel (would-path out))
  ;:  weld
    (ok %moved-in-gains =((some `json`a+~[s+fr-title]) r:(fr-gain j)))
    (ok %moved-out-loses =((some `json`a+~[s+fr-title]) (at k ~['profiles' 'kid' 'lose' 'refs'])))
  ==
::  the answer for a profile is the same as the difference of its view
::  (/x/visible/<pid>) before and after, our titles and a friend's
::
++  refset
  |=  u=(unit json)
  ^-  (set @t)
  ?.  ?=([~ %a *] u)  ~
  (silt (murn p.u.u |=(j=json ?.(?=([%s *] j) ~ `p.j))))
++  rl
  |=  [age=(unit @ud) un=? fs=(set fid:sur)]
  ^-  limits:sur
  =/  l=limits:sur  no-limits:pol
  l(age age, unrated un, folders fs)
++  rl-json
  |=  l=limits:sur
  ^-  @t
  %+  rap  3
  :~  '{"libs":null,"items":[],"age":'  ?~(age.l 'null' (crip (a-co:co u.age.l)))
      ',"unrated":'  ?:(unrated.l 'true' 'false')
      ',"allow":[],"block":[],"downloads":true,"height":null,"streams":null,"until":null,"folders":['
      ?:(=(~ folders.l) '' '"outerouterou"')  ']}'
  ==
++  test-would-agrees-with-the-view-of-a-profile
  =/  w0  (fr-world ~)
  =^  l  w0  (go w0 fed t0 [%share pel no-limits:pol %.n])
  =^  l  w0  (go w0 fed t0 [%items ~[(mk 'c1' `'R') (mk 'd1' ~) (mk 'e1' `'G') (mk 'f1' `'PG-13')] ~])
  =^  l  w0  (go w0 pel t0 [%folder-items fold-a ~[[fed 'ffffffff'] [fed 'c1'] [fed 'd1']] ~])
  =/  starts=(list limits:sur)
    ~[(rl ~ %.n ~) (rl `8 %.n ~) (rl `13 %.y (sy ~[fold-a])) (rl `0 %.n (sy ~[fold-a]))]
  =/  goals=(list limits:sur)
    %-  zing
    %+  turn  `(list (unit @ud))`~[~ `0 `8 `13 `17]
    |=  a=(unit @ud)
    ^-  (list limits:sur)
    :~  (rl a %.n ~)  (rl a %.y ~)  (rl a %.n (sy ~[fold-a]))  (rl a %.y (sy ~[fold-a]))
    ==
  %+  roll  starts
  |=  [st=limits:sur acc=tang]
  =^  l  w0  (go w0 pel t0 [%profile 'kid' ['Kid' '#112233' %.n st]])
  =/  w1  w0
  %+  weld  acc
  %+  roll  goals
  |=  [goal=limits:sur out=tang]
  =/  was  (refset (at (jsn w1 pel /x/visible/kid) ~['refs']))
  =/  j  (jsn w1 pel (would-path (rap 3 '[' (fr-kid (rl-json goal)) ']' ~)))
  =/  w2  +:(go w1 pel t0 [%profile 'kid' ['Kid' '#112233' %.n goal]])
  =/  now  (refset (at (jsn w2 pel /x/visible/kid) ~['refs']))
  =/  gain  (refset (at j ~['profiles' 'kid' 'gain' 'refs']))
  =/  lose  (refset (at j ~['profiles' 'kid' 'lose' 'refs']))
  ;:  weld
    out
    (ok %gain-is-the-difference =(gain (~(dif in now) was)))
    (ok %lose-is-the-difference =(lose (~(dif in was) now)))
  ==
++  test-would-names-a-single-title-given-directly
  ::  a share and a profile can be given one title that no library gives
  =/  w  (fr-world ~)
  =^  x  w  (go w fed t0 [%items ~[(mk 'rrrrrrrr' `'R')] ~])
  =/  l  '{"libs":[],"items":["~fed:rrrrrrrr"],"age":null,"unrated":true,"allow":[],"block":[],"downloads":true,"height":null,"streams":null,"until":null,"folders":[]}'
  =/  j  (jsn w fed (would-path (rap 3 '[{"share":{"ship":"~pel","limits":' l ',"comet":false}}]' ~)))
  =/  m  '{"libs":[],"items":["~fed:ffffffff"],"age":null,"unrated":true,"allow":[],"block":[],"downloads":true,"height":null,"streams":null,"until":null,"folders":[]}'
  =/  k  (jsn w pel (would-path (rap 3 '[' (fr-kid m) ']' ~)))
  ;:  weld
    (ok %share-names-it =((some `json`a+~[s+'~fed:rrrrrrrr']) (at j ~['ships' '~pel' 'gain' 'refs'])))
    (ok %profile-names-friends-title =((some `json`a+~[s+fr-title]) r:(fr-gain k)))
  ==
::  +would against the full judge. The old judge below looks at every title
::  of everybody, with the real actions applied one after the other by +go
::  to a copy of the world. The scry must say the same, to the byte.
::
++  fold-c  'thirdthirdth'
++  o-own
  |=  [s=state-6:sur =pid:sur]
  ^-  limits:sur
  =/  pr  (~(get by profiles.s) pid)
  ?~  pr  nothing:pol
  ?:  owner.u.pr  no-limits:pol
  %+  combine:pol  limits.u.pr
  (skim ~(val by groups.s) |=(g=group:sur (~(has in pids.g) pid)))
++  o-lim
  |=  [s=state-6:sur =pid:sur]
  ^-  limits:sur
  (expand:pol (o-own s pid) folders.s)
++  o-lim-to
  |=  [s=state-6:sur who=ship]
  ^-  limits:sur
  =/  sh  (~(get by shares.s) who)
  ?~  sh  nothing:pol
  =/  gs  (skim ~(val by groups.s) |=(g=group:sur (~(has in ships.g) who)))
  (expand:pol (combine:pol limits.u.sh gs) folders.s)
++  o-eff
  |=  [s=state-6:sur ids=(list iid:sur)]
  ^-  (map iid:sur item:sur)
  %+  roll  ids
  |=  [id=iid:sur m=(map iid:sur item:sur)]
  %-  ~(gas by m)
  %+  turn  (chain:pol id items.s)
  |=  i=item:sur
  [iid.i (effective:pol i (~(get by edits.s) iid.i))]
++  o-owner
  |=  [s=state-6:sur =pid:sur]
  ^-  ?
  =/  pr  (~(get by profiles.s) pid)
  &(?=(^ pr) owner.u.pr)
++  old-would
  |=  [w=world who=ship as=(list action:sur)]
  ^-  json
  =/  b  (sav w who)
  =/  now  now.bowl:(~(got by w) who)
  =/  r
    %-  mule  |.
    |-  ^-  world
    ?~  as  w
    =^  l  w  (go w who now i.as)
    $(as t.as)
  ?:  ?=(%| -.r)  (pairs:enjs:format ~[['error' s+'refused']])
  =/  a  (sav p.r who)
  =/  ids=(list iid:sur)  ~(tap in (~(uni in ~(key by items.b)) ~(key by items.a)))
  =/  was  (o-eff b ids)
  =/  is   (o-eff a ids)
  =/  rf  |=([s=ship i=iid:sur] `json`s+(rap 3 (scot %p s) ':' i ~))
  =/  cut
    |=  l=(list [ship iid:sur])
    ^-  json
    %-  pairs:enjs:format
    :~  ['count' (numb:enjs:format (lent l))]
        ['refs' a+(turn (scag 20 l) |=([s=ship i=iid:sur] (rf s i)))]
    ==
  =/  row
    |=  [lb=limits:sur ln=limits:sur kin=?]
    ^-  (unit json)
    =/  x  (visible:pol lb who was now)
    =/  y  (visible:pol ln who is now)
    =/  mine
      |=  l=(set iid:sur)
      ^-  (list [ship iid:sur])
      (turn (sort ~(tap in l) aor) |=(i=iid:sur [who i]))
    =/  gain  (mine (~(dif in y) x))
    =/  lose  (mine (~(dif in x) y))
    =/  fr=[g=(list [ship iid:sur]) l=(list [ship iid:sur])]
      ?.  kin  [~ ~]
      %+  roll  ~(tap by shelves.b)
      |=  [[s=ship sh=shelf:sur] z=[g=(list [ship iid:sur]) l=(list [ship iid:sur])]]
      =/  vp  (visible:pol lb s items.sh now)
      =/  vq  (visible:pol ln s items.sh now)
      =/  th
        |=  d=(set iid:sur)
        ^-  (list [ship iid:sur])
        (turn (sort ~(tap in d) aor) |=(i=iid:sur [s i]))
      [(weld g.z (th (~(dif in vq) vp))) (weld l.z (th (~(dif in vp) vq)))]
    =.  gain  (weld gain g.fr)
    =.  lose  (weld lose l.fr)
    ?:  &(?=(~ gain) ?=(~ lose))  ~
    `(pairs:enjs:format ~[['gain' (cut gain)] ['lose' (cut lose)]])
  %-  pairs:enjs:format
  :~  :-  'profiles'
      :-  %o
      %-  malt
      %+  murn  ~(tap in (~(uni in ~(key by profiles.b)) ~(key by profiles.a)))
      |=  p=pid:sur
      ^-  (unit [@t json])
      ?:  |((o-owner b p) (o-owner a p))  ~
      =/  u  (row (o-lim b p) (o-lim a p) %.y)
      ?~(u ~ `[p u.u])
      :-  'ships'
      :-  %o
      %-  malt
      %+  murn  ~(tap in (~(uni in ~(key by shares.b)) ~(key by shares.a)))
      |=  s=ship
      ^-  (unit [@t json])
      =/  u  (row (o-lim-to b s) (o-lim-to a s) %.n)
      ?~(u ~ `[(scot %p s) u.u])
  ==
::  a small deterministic dice: choice k of n for a seed
::
++  pk
  |=  [sd=@ k=@ n=@ud]
  ^-  @ud
  (mod (mug (add (mul sd 7.919) (mul k 104.729))) n)
++  pick
  |*  [sd=@ k=@ l=(list)]
  ^+  (snag 0 l)
  (snag (pk sd k (lent l)) l)
++  g-ratings  ^-  (list (unit @t))  ~[~ `'G' `'PG' `'PG-13' `'R' `'TV-MA']
++  g-labels   ^-  (list (set @t))  ~[~ ~ (sy ~['adult']) (sy ~['scary']) (sy ~['kids']) (sy ~['adult' 'kids'])]
::  the titles of one ship: shows with seasons and episodes, movies, an orphan
::
++  g-shape
  |=  x=@t
  ^-  (list [id=@t par=(unit @t) kind=kind:sur])
  =/  i  |=(t=@t (cat 3 x t))
  :~  [(i 'showa01') ~ %show]
      [(i 'showb02') ~ %show]
      [(i 'seaa1001') `(i 'showa01') %season]
      [(i 'seaa2002') `(i 'showa01') %season]
      [(i 'seab1003') `(i 'showb02') %season]
      [(i 'epia1101') `(i 'seaa1001') %episode]
      [(i 'epia1102') `(i 'seaa1001') %episode]
      [(i 'epia2201') `(i 'seaa2002') %episode]
      [(i 'epib1301') `(i 'seab1003') %episode]
      [(i 'movie001') ~ %movie]
      [(i 'movie002') ~ %movie]
      [(i 'movie003') ~ %movie]
      [(i 'movie004') ~ %movie]
      [(i 'orphan01') `(i 'nothere1') %episode]
  ==
++  g-items
  |=  [sd=@ x=@t]
  ^-  (list item:sur)
  %+  turn  (g-shape x)
  |=  [id=@t par=(unit @t) kind=kind:sur]
  =/  k  (mug id)
  =/  i  (mk id (pick sd k g-ratings))
  %=  i
    parent  par
    kind    kind
    lid     ?:(=(%movie kind) 'movies' 'tv')
    labels  (pick sd (add k 1) g-labels)
    height  (pick sd (add k 2) `(list @ud)`~[720 1.080 2.160])
  ==
++  g-refs
  ^-  (list ref:sur)
  =/  f  |=([s=ship x=@t] (turn (g-shape x) |=([id=@t *] [s id])))
  (weld (f fed 'f') (f pel 'p'))
++  g-ref  |=([sd=@ k=@] (pick sd k g-refs))
::  only a movie or a show can be filed
::
++  g-frefs
  ^-  (list ref:sur)
  =/  f
    |=  [s=ship x=@t]
    ^-  (list ref:sur)
    (murn (g-shape x) |=([id=@t par=(unit @t) kind=kind:sur] ?.(?=(?(%show %movie) kind) ~ `[s id])))
  (weld (f fed 'f') (f pel 'p'))
++  g-fref  |=([sd=@ k=@] (pick sd k g-frefs))
++  g-fids  ^-  (list @t)  ~[fold-a fold-b fold-c]
++  g-rt
  |=  [sd=@ k=@]
  ^-  @t
  =/  r=ref:sur  (g-fref sd k)
  (rap 3 (scot %p ship.r) ':' iid.r ~)
++  g-id
  |=  [sd=@ k=@]
  ^-  @t
  =/  r=ref:sur  (g-ref sd k)
  iid.r
++  g-fid   |=([sd=@ k=@] (pick sd k g-fids))
++  g-fset
  |=  [sd=@ k=@]
  ^-  (set fid:sur)
  %-  silt
  %+  skim  g-fids
  |=(f=@t =(0 (pk sd (add k (mug f)) 3)))
++  g-lim
  |=  [sd=@ k=@]
  ^-  limits:sur
  =/  l=limits:sur  no-limits:pol
  %=  l
    libs     ?:  (lth (pk sd k 10) 6)  ~
             (pick sd (add k 8) `(list (unit (set lref:sur)))`~[`(sy ~[[fed 'movies'] [pel 'movies']]) `(sy ~[[fed 'tv']]) `(sy ~[[pel 'tv']]) `~])
    items    (silt (turn `(list @)`~[0 1] |=(n=@ ?:(=(0 (pk sd (add k n) 3)) (g-ref sd (add k n)) (g-ref sd (add k 9))))))
    age      (pick sd (add k 2) `(list (unit @ud))`~[~ `0 `8 `13 `17])
    unrated  =(0 (pk sd (add k 3) 2))
    allow    ?:((lth (pk sd (add k 4) 10) 8) ~ (sy ~['kids']))
    block    (pick sd (add k 5) `(list (set @t))`~[~ ~ (sy ~['adult']) (sy ~['scary']) (sy ~['adult' 'scary'])])
    height   ?:(=(0 (pk sd (add k 6) 6)) `720 ~)
    folders  (g-fset sd (add k 7))
  ==
++  g-pids  ^-  (list @t)  ~['kida' 'kidb' 'kidc']
++  g-group
  |=  [sd=@ k=@ other=ship]
  ^-  group:sur
  :*  'Fam'
      (silt (skim g-pids |=(p=@t =(0 (pk sd (add k (mug p)) 2)))))
      ?:(=(0 (pk sd (add k 1) 2)) (sy ~[other]) ~)
      ?:(=(0 (pk sd (add k 2) 3)) (sy ~[[fed 'movies']]) ~)
      (g-fset sd (add k 3))
      (pick sd (add k 4) `(list (unit @ud))`~[~ `8 `13])
      =(0 (pk sd (add k 5) 2))
      (pick sd (add k 6) `(list (set @t))`~[~ (sy ~['adult']) (sy ~['scary'])])
  ==
++  try-go
  |=  [w=world who=ship a=action:sur]
  ^-  world
  =/  r  (mule |.((go w who t0 a)))
  ?:(?=(%| -.r) w +.p.r)
++  try-all
  |=  [w=world who=ship as=(list action:sur)]
  ^-  world
  ?~  as  w
  $(as t.as, w (try-go w who i.as))
++  gen-world
  |=  sd=@
  ^-  world
  =/  w  (mk-base %.y)
  =.  w  (try-go w pel [%library 'movies' ['Movies' %movie]])
  =.  w  (try-go w fed [%library 'tv' ['TV' %show]])
  =.  w  (try-go w pel [%library 'tv' ['TV' %show]])
  =.  w  (try-go w fed [%items (g-items sd 'f') ~])
  =.  w  (try-go w pel [%items (g-items sd 'p') ~])
  =.  w  (try-go w fed [%share pel no-limits:pol %.n])
  =.  w  (try-go w pel [%share fed no-limits:pol %.n])
  =.  w  (try-go w fed [%accept pel])
  =/  pre
    |=  [w=world who=ship other=ship k=@]
    ^-  world
    =.  w  (try-go w who [%folder fold-a 'A' ~])
    =.  w  (try-go w who [%folder fold-b 'B' `fold-a])
    =.  w  (try-go w who [%folder fold-c 'C' ~])
    =.  w
      %^  try-all  w  who
      (turn g-pids |=(p=@t [%profile p ['Kid' '#112233' %.n (g-lim sd (add k (mug p)))]]))
    =.  w  (try-go w who [%group 'groupgroupgr' (g-group sd (add k 50) other)])
    =/  file
      |=  [w=world f=@t n=@]
      ^-  world
      %^  try-all  w  who
      %+  turn  (scag n `(list @)`~[0 1 2 3 4 5 6 7])
      |=(j=@ [%folder-items f ~[(g-fref sd (add k (add (mul j 7) (mug f))))] ~])
    =.  w  (file w fold-a 5)
    =.  w  (file w fold-b 6)
    (file w fold-c 3)
  =.  w  (pre w fed pel 100)
  (pre w pel fed 300)
::  the same list of actions as the gateway writes it
::
++  lim-t
  |=  l=limits:sur
  ^-  @t
  =/  strs  strs-t
  =/  rfs  |=(r=ref:sur (rap 3 (scot %p ship.r) ':' iid.r ~))
  =/  num  |=(u=(unit @ud) ^-(@t ?~(u 'null' (crip (a-co:co u.u)))))
  =/  yes  |=(f=? ^-(@t ?:(f 'true' 'false')))
  %+  rap  3
  :~  '{"libs":'
      ?~  libs.l  'null'
      (strs (turn ~(tap in u.libs.l) |=(r=lref:sur (rap 3 (scot %p ship.r) ':' lid.r ~))))
      ',"items":'  (strs (turn ~(tap in items.l) rfs))
      ',"age":'  (num age.l)
      ',"unrated":'  (yes unrated.l)
      ',"allow":'  (strs ~(tap in allow.l))
      ',"block":'  (strs ~(tap in block.l))
      ',"downloads":'  (yes downloads.l)
      ',"height":'  (num height.l)
      ',"streams":null,"until":null,"folders":'  (strs ~(tap in folders.l))
      '}'
  ==
++  strs-t
  |=  c=(list @t)
  ^-  @t
  =/  q  (turn c |=(t=@t (rap 3 '"' t '"' ~)))
  =/  b=(list @t)
    %+  roll  q
    |=  [t=@t b=(list @t)]
    ?~(b ~[t] (weld b ~[',' t]))
  (rap 3 '[' (rap 3 b) ']' ~)
::  one action for a ship, as json text. k picks which and what
::
++  g-act
  |=  [sd=@ k=@ who=ship other=ship kind=@ud]
  ^-  @t
  =/  rs
    |=  [n=@ud m=@ud]
    ^-  @t
    %-  strs-t
    (turn (scag n `(list @)`~[0 1 2]) |=(j=@ (g-rt sd (add (add k (mul j 31)) m))))
  =/  mine
    |=  m=@
    ^-  @t
    id:(snag (pk sd (add k m) 14) (g-shape ?:(=(who fed) 'f' 'p')))
  ?+  kind  ''
      %0
    (rap 3 '{"folder-items":{"fid":"' (g-fid sd k) '","add":' (rs +((pk sd (add k 1) 3)) 1) ',"del":' (rs (pk sd (add k 2) 3) 2) '}}' ~)
  ::
      %1
    (rap 3 '{"edit":{"iid":"' (mine 3) '","edit":{"rating":"' (pick sd (add k 4) `(list @t)`~['G' 'PG' 'PG-13' 'R']) '"}}}' ~)
  ::
      %2
    (rap 3 '{"edit":{"iid":"' (mine 5) '","edit":{"labels":' (strs-t ~(tap in (pick sd (add k 6) g-labels))) '}}}' ~)
  ::
      %3
    (rap 3 '{"tag":{"iids":["' (mine 7) '","' (mine 8) '"],"add":' (strs-t ~(tap in (pick sd (add k 9) g-labels))) ',"del":' (strs-t ~(tap in (pick sd (add k 10) g-labels))) '}}' ~)
  ::
      %4
    (rap 3 '{"profile":{"pid":"' (pick sd (add k 11) g-pids) '","profile":{"name":"Kid","color":"#112233","owner":false,"limits":' (lim-t (g-lim sd (add k 12))) '}}}' ~)
  ::
      %5
    =/  g  (g-group sd (add k 13) other)
    %+  rap  3
    :~  '{"group":{"gid":"groupgroupgr","group":{"name":"Fam","pids":'  (strs-t ~(tap in pids.g))
        ',"ships":'  (strs-t (turn ~(tap in ships.g) |=(s=ship (scot %p s))))
        ',"libs":'  (strs-t (turn ~(tap in libs.g) |=(r=lref:sur (rap 3 (scot %p ship.r) ':' lid.r ~))))
        ',"folders":'  (strs-t ~(tap in folders.g))
        ',"age":'  ?~(age.g 'null' (crip (a-co:co u.age.g)))
        ',"unrated":'  ?:(unrated.g 'true' 'false')
        ',"block":'  (strs-t ~(tap in block.g))  '}}}'
    ==
  ::
      %6
    (rap 3 '{"folder":{"fid":"' (g-fid sd (add k 14)) '","name":"F","parent":' (pick sd (add k 15) `(list @t)`~['null' '"outerouterou"' '"innerinnerin"' '"thirdthirdth"']) '}}' ~)
  ::
      %7
    (rap 3 '{"share":{"ship":"' (scot %p other) '","limits":' (lim-t (g-lim sd (add k 16))) ',"comet":false}}' ~)
  ::
      %8
    (rap 3 '{"drop-folder":{"fid":"' (g-fid sd (add k 17)) '"}}' ~)
  ::
      %9
    (rap 3 '{"drop-library":{"lid":"' (pick sd (add k 18) `(list @t)`~['tv' 'movies']) '"}}' ~)
  ::
      %11
    =/  of  |=(m=@ ^-(@t (rap 3 '"' (scot %p other) ':' id:(snag (pk sd (add k m) 2) (g-shape ?:(=(other fed) 'f' 'p'))) '"' ~)))
    (rap 3 '{"folder-items":{"fid":"' (g-fid sd k) '","add":[' (of 1) ',' (of 2) '],"del":[' (of 3) ']}}' ~)
  ::
      %10
    (rap 3 '{"unshare":{"ship":"' (scot %p other) '"}}' ~)
  ==
::  a list of actions: style 0 is filings with edits and tags among them,
::  1 is edits and tags, 2 is anything
::
++  g-list
  |=  [sd=@ k=@ who=ship other=ship style=@ud]
  ^-  @t
  =/  n  +((pk sd k 3))
  =/  kinds=(list @ud)
    ?:  =(0 style)  ~[0 11 1 11 0 3 11 2]
    ?:  =(1 style)  ~[1 2 3]
    ~[0 1 2 3 4 5 6 7 8 9 10 0 4 5 11 11]
  =/  one
    |=  j=@
    (g-act sd (add (mul k 977) (mul j 13)) who other (pick sd (add k j) kinds))
  =/  parts  (skip (turn (scag n `(list @)`~[0 1 2 3]) one) |=(t=@t =('' t)))
  =/  b=(list @t)
    %+  roll  parts
    |=  [t=@t b=(list @t)]
    ?~(b ~[t] (weld b ~[',' t]))
  (rap 3 '[' (rap 3 b) ']' ~)
::  one list against the full judge: the failure, and what it said
::
++  acts-of
  |=  txt=@t
  ^-  (list action:sur)
  =/  j  (de:json:html txt)
  ?>  ?=([~ %a *] j)
  (turn p.u.j action:dejs:js)
++  cmp
  |=  [w=world who=ship tag=@t txt=@t]
  ^-  [t=tang kind=?(%none %some %friend %refused %bad)]
  =/  d  (mule |.((acts-of txt)))
  ?:  ?=(%| -.d)  [~[leaf+"bad list {(trip tag)} {(trip txt)}"] %bad]
  =/  want  (old-would w who p.d)
  =/  got  (jsn w who (would-path txt))
  =/  wt  (trip (en:json:html want))
  =/  other  ?:(=(who fed) "~pel:" "~fed:")
  :-  ?:  =(want got)  ~
      :~  leaf+"differs: {(trip tag)}"  leaf+(trip txt)
          leaf+"old judge: {wt}"  leaf+"new: {(trip (en:json:html got))}"
      ==
  ?:  !=(~ (find "error" wt))  %refused
  ?:  !=(~ (find other wt))  %friend
  ?:  =(wt "\{\"profiles\":\{},\"ships\":\{}}")  %none
  %some
++  judge-seeds
  |=  seeds=(list @)
  ^-  [t=tang n=@ud some=@ud friend=@ud refused=@ud]
  =|  acc=[t=tang n=@ud some=@ud friend=@ud refused=@ud]
  |-  ^-  [t=tang n=@ud some=@ud friend=@ud refused=@ud]
  ?~  seeds  acc
  =/  sd  i.seeds
  =/  w  (gen-world sd)
  =/  cases=(list [who=ship k=@])
    %-  zing
    %+  turn  `(list ship)`~[fed pel]
    |=  who=ship
    (turn `(list @)`~[0 1 2 3 4 5] |=(k=@ [who k]))
  =.  acc
    |-  ^-  [t=tang n=@ud some=@ud friend=@ud refused=@ud]
    ?~  cases  acc
    =/  who  who.i.cases
    =/  k  k.i.cases
    =/  other  ?:(=(who fed) pel fed)
    =/  style  (pick sd k `(list @ud)`~[0 0 1 2 0 2])
    =/  r  (cmp w who (rap 3 'seed ' (scot %ud sd) ' ' (scot %p who) ' list ' (scot %ud k) ~) (g-list sd (add k (mul 8 (mug who))) who other style))
    %=  $
      cases       t.cases
      t.acc       (weld t.acc t.r)
      n.acc       +(n.acc)
      some.acc    ?:(=(%some kind.r) +(some.acc) some.acc)
      friend.acc  ?:(=(%friend kind.r) +(friend.acc) friend.acc)
      refused.acc  ?:(?=(?(%refused %bad) kind.r) +(refused.acc) refused.acc)
    ==
  $(seeds t.seeds)
++  judged
  |=  seeds=(list @)
  ^-  tang
  =/  r  (judge-seeds seeds)
  =/  bad=tang
    ;:  weld
      t.r
      (ok %enough-lists (gth n.r 10))
      (ok %some-answers (gth (add some.r friend.r) 3))
      (ok %friends-named (gth friend.r 1))
      (ok %not-all-refused (lth (mul refused.r 3) (mul n.r 2)))
    ==
  ?:  =(~ bad)  ~
  %+  weld  bad
  ^-  tang
  ~[leaf+"lists={(a-co:co n.r)} some={(a-co:co some.r)} friend={(a-co:co friend.r)} refused={(a-co:co refused.r)}"]
++  test-would-is-the-full-judge-a  (judged `(list @)`~[1 2 3])
++  test-would-is-the-full-judge-b  (judged `(list @)`~[4 5 6])
++  test-would-is-the-full-judge-c  (judged `(list @)`~[7 8 9])
--
