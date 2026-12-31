::  a random walk of the owner's changes: after each one, what a friend holds
::  is what a new subscription would send. The friend is a real agent here, so
::  the facts take the whole way. scripts/shelf-walks.py runs more seeds, and
::  can lower the cap of a shelf, which only an edit of the source can do.
::
/-  sur=kinora
/+  *test-agent, pol=kinora-policy
/=  agent  /app/kinora
/=  help   /tests/lib/kinora-agent
=,  help
|%
++  from   1
++  seeds  12
++  steps  40
::  what there is to choose from
::
++  films    `(list @t)`~['m1' 'm2' 'm3' 'm4' 'm5']
++  rest     `(list @t)`~['s1' 'n1' 'e1' 'e2' 's2' 'e3']
++  every    (weld films rest)
++  shelves  `(list @t)`~['la' 'lb' 'lc']
++  fids     `(list @t)`~['f1' 'f2' 'f3' 'f4']
++  gids     `(list @t)`~['g1' 'g2']
++  words    `(list @t)`~['x' 'y' 'Gore' 'gore']
++  rates    `(list (unit @t))`~[~ `'G' `'PG-13' `'R' `'NR' `'TV-14']
++  olds     `(list (unit @ud))`~[~ ~ `10 `13 `17]
++  pick     |*([n=@ l=(list)] (snag (mod n (lent l)) l))
::  about one in k of them
++  some
  |=  [n=@ k=@ud l=(list @t)]
  ^-  (list @t)
  ?~  l  ~
  =/  t  $(l t.l, n (div n k))
  ?:(=(0 (mod n k)) [i.l t] t)
++  ref-of  |=(i=@t `ref:sur`[fed i])
++  lib-of  |=(l=@t `lref:sur`[fed l])
::  draw number i of a step, below n
+$  draw  $-([@ud @] @)
::
++  an-item
  |=  [r=draw i=@ud id=@t]
  ^-  item:sur
  =/  =kind:sur
    ?+  id  %movie
      ?(%s1 %s2)      %show
      %n1             %season
      ?(%e1 %e2 %e3)  %episode
    ==
  =/  par=(unit @t)
    ?:  =(0 (r i 12))  `(pick (r +(i) 99) every)
    ?+  id  ~
      %n1         `'s1'
      ?(%e1 %e2)  `'n1'
      %e3         `'s2'
    ==
  =/  t=item:sur  (mk id (pick (r (add 2 i) 99) rates))
  %=  t
    lid     (pick (r (add 3 i) 99) shelves)
    kind    kind
    parent  par
    labels  (sy (some (r (add 4 i) 10.000) 5 words))
    title   (pick (r (add 5 i) 9) `(list @t)`~['One' 'Two'])
  ==
++  a-limit
  |=  [r=draw i=@ud]
  ^-  limits:sur
  =/  l=limits:sur  no-limits:pol
  %=  l
    libs       ?:(=(0 (r i 4)) ~ `(sy (turn (some (r +(i) 10.000) 2 shelves) lib-of)))
    items      (sy (turn (some (r (add 2 i) 10.000.000) 4 every) ref-of))
    age        (pick (r (add 3 i) 99) olds)
    unrated    =(0 (r (add 4 i) 2))
    allow      ?.(=(0 (r (add 5 i) 5)) ~ (sy (some (r (add 6 i) 1.000) 2 words)))
    block      (sy (some (r (add 7 i) 1.000) 5 words))
    downloads  =(0 (r (add 8 i) 2))
    height     ?:(=(0 (r (add 9 i) 2)) ~ `720)
    folders    (sy (some (r (add 10 i) 1.000) 2 fids))
  ==
++  an-edit
  |=  r=draw
  ^-  [edit:sur (set @t)]
  =/  e=edit:sur  *edit:sur
  =.  clear.e  (sy ?:(=(0 (r 21 3)) ~[%rating] ~))
  :_  (sy (some (r 27 1.000) 2 ~['title' 'rating' 'labels' 'clear']))
  %=  e
    title   (pick (r 22 3) `(list (unit @t))`~[~ `'New' `'Newer'])
    rating  ?^(clear.e ~ (pick (r 23 99) rates))
    labels  ?:(=(0 (r 24 2)) ~ `(sy (some (r 25 1.000) 3 words)))
  ==
++  an-action
  |=  r=draw
  ^-  action:sur
  =/  id=@t   (pick (r 1 99) every)
  =/  fid=@t  (pick (r 2 99) fids)
  =/  lid=@t  (pick (r 3 99) shelves)
  =/  gid=@t  (pick (r 4 99) gids)
  =/  k  (r 0 40)
  ?:  (lth k 9)
    =/  set  (turn (gulf 1 +((r 5 3))) |=(n=@ud (an-item r (mul 100 n) (pick (r (add 50 n) 99) every))))
    [%items set (some (r 6 1.000.000.000) 12 every)]
  ?:  (lth k 13)  [%edit id (an-edit r)]
  ?:  (lth k 16)  [%tag (some (r 7 10.000.000) 4 films) (sy (some (r 8 1.000) 3 words)) (sy (some (r 9 1.000) 2 words))]
  ?:  (lth k 17)  [%art id %poster ?:(=(0 (r 5 2)) ~ `'9f3c')]
  ?:  (lth k 19)  [%moved id (pick (r 5 99) every)]
  ?:  (lth k 22)  [%folder fid 'F' ?:(=(0 (r 5 3)) ~ `(pick (r 6 99) fids))]
  ?:  (lth k 27)
    :^  %folder-items  fid
      (turn ?:(=(0 (r 7 3)) ~[id] (some (r 5 10.000.000) 4 every)) ref-of)
    (turn (some (r 6 10.000.000) 4 every) ref-of)
  ?:  (lth k 28)  [%drop-folder fid]
  ?:  (lth k 32)
    =/  l  (a-limit r 30)
    :+  %group  gid
    :*  'G'  ~  ?:(=(0 (r 5 4)) ~ (sy ~[pel]))  (fall libs.l ~)  folders.l
        age.l  unrated.l  block.l
    ==
  ?:  (lth k 33)  [%drop-group gid]
  ?:  (lth k 36)  [%library lid (pick (r 5 9) `(list @t)`~['Films' 'More']) %movie]
  ?:  (lth k 37)  [%drop-library lid]
  ?:  (lth k 39)  [%share pel (a-limit r 30) |]
  [%unshare pel]
::
::  a shelf without what only counts or dates it
::
+$  held  [libs=(map lid:sur library:sur) items=(map iid:sur item:sur) downloads=? height=(unit @ud)]
++  holds
  |=  w=world
  ^-  held
  =/  s  (~(gut by shelves:(sav w pel)) fed *shelf:sur)
  [libs.s items.s downloads.s height.s]
++  anew
  |=  w=world
  ^-  held
  =/  p=path  /shelf/'~pel'
  =/  left  +:(need (run w fed pel t0 (do-leave p)))
  =/  f  (fact-of -:(need (run left fed pel t0 (do-watch p))))
  ?>  ?=([[%0 %full *] ~] f)
  =/  b  +>.i.f
  [libs.b (~(gas by *(map iid:sur item:sur)) (turn items.b |=(i=item:sur [iid.i i]))) downloads.b height.b]
::  one seed. Ends at the first step where the two differ, or where a friend
::  is told of an id that they did not have.
::
++  walk
  |=  seed=@ud
  ^-  [tang n=@ud]
  =/  w=world  (mk-base %.n)
  =.  w
    =/  l  (turn shelves |=(l=@t `action:sur`[%library l 'Films' %movie]))
    |-  ^-  world
    ?~  l  w
    =^  *  w  (go w fed t0 i.l)
    $(l t.l)
  =|  [i=@ud n=@ud]
  |-  ^-  [tang n=@ud]
  ?:  =(steps i)  [~ n]
  =/  r=draw  |=([k=@ud m=@] (~(rad og (shas %walk (jam [seed i k]))) m))
  =/  a  (an-action r)
  =/  got  (act-at w fed t0 a)
  ?~  got  $(i +(i))
  =/  was  (holds w)
  =/  told=(list iid:sur)
    %-  zing
    %+  turn  (fact-of -.u.got)
    |=(f=shelf-fact:sur ?:(?=(%full +<.f) ~ del.f))
  =.  w  +:(route +.u.got fed t0 -.u.got)
  =/  sh  (~(get by shelves:(sav w pel)) fed)
  =?  w  &(?=(^ sh) ?=(%invited state.u.sh))  +:(go w pel t0 [%accept fed])
  =/  now  (holds w)
  =/  want  ?:((~(has by shares:(sav w fed)) pel) (anew w) now(libs ~, items ~))
  =/  why=tape
    ?.  (levy told ~(has by items.was))  "it names an id that the friend did not have"
    ?.  =(libs.want libs.now)            "libraries {<~(key by libs.now)>}, not {<~(key by libs.want)>}"
    ?.  =(~(key by items.want) ~(key by items.now))
      "items {<~(key by items.now)>}, not {<~(key by items.want)>}"
    ?:(=(want now) "" "an item, a name or a limit is an old one")
  ?~  why  $(i +(i), n +(n))
  [~[leaf+"seed {(a-co:co seed)}, step {(a-co:co i)}: {why}" >a<] n]
::
++  test-a-friend-holds-what-a-new-one-gets
  =/  out=[t=tang n=@ud]
    %+  roll  (gulf from (add from (dec seeds)))
    |=  [s=@ud t=tang n=@ud]
    =/  o  (walk s)
    [(weld t -.o) (add n n.o)]
  ~>  %slog.[0 leaf+"walked {(a-co:co n.out)}"]
  ::  and most steps are not refused, or this would say nothing
  =/  few  (lth (mul 2 n.out) (mul seeds steps))
  ^-  tang
  ?.  few  t.out
  [leaf+"only {(a-co:co n.out)} changes were taken" t.out]
--
