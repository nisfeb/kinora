::  tests for folders, groups, tags and edits in the agent. No ship is needed.
::  The worlds and helpers are those of tests/app/kinora, which hoon-test.conf
::  puts on the test desk as tests/lib/kinora-agent.
::
/-  sur=kinora
/+  *test-agent, pol=kinora-policy
/=  agent  /app/kinora
/=  help   /tests/lib/kinora-agent
=,  help
|%
++  f1  'aaaaaaaaaaa1'
++  f2  'aaaaaaaaaaa2'
++  f3  'aaaaaaaaaaa3'
++  g1  'ggggggggggg1'
++  g2  'ggggggggggg2'
++  wide  ^-(limits:sur no-limits:pol)
++  shut  ^-(limits:sur nothing:pol)
::  no library, but these folders or these titles
++  fold-ers
  |=  l=(list fid:sur)
  ^-  limits:sur
  =/  n=limits:sur  nothing:pol
  n(folders (sy l))
++  titles-of
  |=  l=(list ref:sur)
  ^-  limits:sur
  =/  n=limits:sur  nothing:pol
  n(items (sy l))
::  a ref of ~fed
++  fr  |=(i=@t `ref:sur`[fed i])
++  lab
  |=  [i=item:sur l=(list @t)]
  ^-  item:sur
  i(labels (sy l))
++  grp
  |=  [pids=(list @t) ships=(list ship)]
  ^-  group:sur
  ['Kids' (sy pids) (sy ships) ~ ~ ~ %.y ~]
++  kid
  |=  l=limits:sur
  ^-  action:sur
  [%profile 'kid' ['Kid' '#112233' %.n l]]
::  one good poke at ~fed
++  do
  |=  [w=world a=action:sur]
  ^-  world
  =^  l  w  (go w fed t0 a)
  w
++  dos
  |=  [w=world l=(list action:sur)]
  ^-  world
  ?~  l  w
  $(w (do w i.l), l t.l)
++  no
  |=  [n=@tas w=world a=action:sur]
  ^-  tang
  (ok n ?=(~ (act-at w fed t0 a)))
++  yes
  |=  [n=@tas w=world a=action:sur]
  ^-  tang
  (ok n ?=(^ (act-at w fed t0 a)))
++  load
  |=  [w=world v=vase]
  ^-  world
  +:(need (run w fed fed t0 (do-load agent `v)))
::  what a profile, or a ship, may see
++  refs-at
  |=  [w=world p=path]
  ^-  (set @t)
  =/  j  (jsn w fed p)
  ?>  ?=([%o *] j)
  =/  l  (~(got by p.j) 'refs')
  ?>  ?=([%a *] l)
  (sy (turn p.l |=(x=json ?>(?=([%s *] x) p.x))))
++  sees   |=([w=world p=@ta] (refs-at w /x/visible/[p]))
++  shown  |=([w=world s=ship] (refs-at w /x/visible-to/(scot %p s)))
++  shelf  |=(w=world `(set iid:sur)`~(key by items:(~(got by shelves:(sav w pel)) fed)))
::  what ~pel gets when it subscribes again
++  first-shelf
  |=  w=world
  ^-  (list shelf-fact:sur)
  =/  p=path  /shelf/'~pel'
  =/  left  +:(need (run w fed pel t0 (do-leave p)))
  (fact-of -:(need (run left fed pel t0 (do-watch p))))
::  who gets a shelf from these cards
++  told
  |=  cs=(list card)
  ^-  (list path)
  %-  zing
  %+  murn  cs
  |=  c=card
  ?.  ?=([%give %fact * *] c)  ~
  ?.(=(%kinora-shelf p.cage.p.c) ~ `paths.p.c)
++  cards
  |=  [w=world a=action:sur]
  ^-  (list card)
  -:(need (act-at w fed t0 a))
::  is there an %access, and right after it a %profiles with the same rev
++  says-access
  |=  cs=(list card)
  ^-  ?
  =/  l  (ups-c cs)
  |-  ^-  ?
  ?~  l  |
  ?.  ?=(%access -.i.l)  $(l t.l)
  &(?=([[%profiles *] *] t.l) =(rev.i.l rev.i.t.l))
::
::  an upgrade gives nobody more or less
::
++  full-state
  ^-  state-6:sur
  =/  l=limits:sur
    :*  `(sy ~[[fed 'movies']])  (sy ~[(fr 'b1')])  `13  %.n  (sy ~['x'])  (sy ~['gore'])
        %.y  `720  `2  `(add t0 ~d9)  ~
    ==
  =/  e=edit:sur
    =/  n=edit:sur  *edit:sur
    n(title `'T', sort `'t', year `1.999, rating `'R', labels `(sy ~['x']), summary `'s', genres `~['g'], collections `~['c'])
  =/  w
    %+  dos  (mk-base %.n)
    ^-  (list action:sur)
    :~  (kid l)  [%share pel l %.n]  [%edit 'a1' e (sy ~['title' 'sort' 'year' 'rating' 'labels' 'summary' 'genres' 'collections'])]  [%edit 'b1' to-r (sy ~['rating'])]
        [%later 'kid' (fr 'b1') %.y]
        [%progress 'owner' (fr 'a1') 10 100.000]
        [%playlist 'owner' 'p1' ['P' ~[(fr 'a1')] t0]]
        [%room 'aaaaaaaaaaaaaaaa' %owner d1 (fr 'a1') (sy ~[pel]) &]
    ==
  (sav w fed)
++  fresh  `world`(~(gas by *world) ~[[fed (boot fed)]])
++  test-upgrade-from-state-5
  =/  s  full-state
  =/  n  (sav (load fresh !>((down s))) fed)
  ;:  weld
    (ok %has-all &(=(1 ~(wyt by rooms.s)) =(2 ~(wyt by edits.s)) =(1 ~(wyt by shares.s)) =(2 ~(wyt by profiles.s))))
    (ok %same =(n s))
    (ok %same-old =((down n) (down s)))
    (ok %nothing-new &(=(~ folders.n) =(~ groups.n)))
  ==
++  test-upgrade-from-states-1-to-4
  =/  s  full-state
  =/  o  (down s)
  =/  same
    |=  [n=@tas v=vase]
    ^-  tang
    =/  x  (sav (load fresh v) fed)
    (ok n =([profiles.x shares.x edits.x items.x later.x lists.x watched.x] [profiles.s shares.s edits.s items.s later.s lists.s watched.s]))
  ;:  weld
    (same %four !>(`state-4:sur`o(- %4, rooms ~)))
    %+  same  %three
    !>  ^-  state-3:sur
    :*  %3  rev.o  libs.o  items.o  edits.o  profiles.o  shares.o  shelves.o
        watched.o  later.o  lists.o  streams.o  serving.o  asking.o
    ==
    %+  same  %two
    !>  ^-  state-2:sur
    :*  %2  rev.o  libs.o  items.o  edits.o  profiles.o  shares.o  shelves.o
        watched.o  later.o  lists.o  streams.o  serving.o  asking.o
    ==
    %+  same  %one
    !>  ^-  state-1:sur
    :*  %1  rev.o  libs.o  items.o  edits.o  profiles.o  shares.o  ~
        watched.o  later.o  lists.o  streams.o  serving.o  asking.o
    ==
  ==
::  what goes to a friend has the shape that it had before folders came. The
::  types are written out here, so that no later change of sur moves them.
::
+$  old-item
  $:  iid=@t  lid=@t  kind=?(%movie %show %season %episode %artist %album %track)
      parent=(unit @t)  index=(unit @ud)  title=@t  sort=@t  year=(unit @ud)
      rating=(unit @t)  labels=(set @t)  genres=(list @t)  collections=(list @t)
      people=(list [name=@t role=@t job=@t])
      studio=@t  tagline=@t  summary=@t  aired=@t  duration=@ud  height=@ud
      added=@da  art=(map @t @t)
  ==
+$  old-libs  (map @t [name=@t kind=?(%movie %show %music)])
+$  old-shelf
  $:  %0
      $%  [%full libs=old-libs items=(list old-item) downloads=? height=(unit @ud)]
          [%part libs=old-libs set=(list old-item) del=(list @t)]
      ==
  ==
++  test-a-friend-gets-the-old-shape
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  [%folder f1 'Secret Name' ~]  [%folder-items f1 ~[(fr 'b1')] ~]
        [%share pel (fold-ers ~[f1]) %.n]
        [%group g1 (grp ~ ~[pel])]
        [%tag ~['b1'] (sy ~['mine']) ~]
        [%art 'b1' %poster `'9f3c21aa']
    ==
  =/  facts=(list shelf-fact:sur)
    %+  weld  (first-shelf w)
    (fact-of (cards w [%tag ~['b1'] (sy ~['more']) ~]))
  =/  back  (turn facts |=(f=shelf-fact:sur ;;(old-shelf f)))
  ;:  weld
    (ok %a-full-and-a-part ?=([[%0 %full *] [%0 %part *] ~] facts))
    (ok %same-noun =(`*`back `*`facts))
    ::  the title comes, and no name or id of a folder or a group
    (ok %the-title (has-atom facts 'b1'))
    (ok %the-tag (has-atom facts 'mine'))
    (ok %no-folder !(has-atom facts 'Secret Name'))
    (ok %no-fid !(has-atom facts f1))
    (ok %no-group !|((has-atom facts 'Kids') (has-atom facts g1)))
  ==
::
::  folders
::
++  test-a-folder-opens-its-titles
  =/  w  (dos base ~[(kid shut) [%share pel shut %.n]])
  =/  w1  (dos w ~[[%folder f1 'Up' ~] [%folder f2 'In' `f1] [%folder-items f2 ~[(fr 'b1')] ~]])
  =/  w2  (dos w1 ~[(kid (fold-ers ~[f1])) [%share pel (fold-ers ~[f1]) %.n]])
  =/  w3  (do w2 [%folder-items f2 ~[(fr 'a1')] ~[(fr 'b1')]])
  =/  w4  (do w3 [%folder f2 'In' ~])
  ;:  weld
    (ok %nothing-at-first &(=(~ (sees w1 'kid')) =(~ (shelf w1))))
    (ok %kid-has-b1 =((sy ~['~fed:b1']) (sees w2 'kid')))
    (ok %pel-has-b1 &(=((sy ~['b1']) (shelf w2)) =((sy ~['~fed:b1']) (shown w2 pel))))
    (ok %now-a1 &(=((sy ~['~fed:a1']) (sees w3 'kid')) =((sy ~['a1']) (shelf w3))))
    ::  moved out of the folder that was granted
    (ok %moved-out &(=(~ (sees w4 'kid')) =(~ (shelf w4))))
    ::  a grant is a grant for playing too
    (ok %plays =(`json`[%o (my ~[['ok' b+&] ['height' ~]])] (jsn w2 fed /x/may/kid/'~fed'/b1/play)))
    ::  adding by the owner keeps no titles that were not named
    (ok %items =(items:(~(got by folders:(sav w3 fed)) f2) (sy ~[(fr 'a1')])))
    ::  a rename keeps the titles
    (ok %rename =(['New' ~ (sy ~[(fr 'a1')])] (~(got by folders:(sav (do w4 [%folder f2 'New' ~]) fed)) f2)))
  ==
++  test-folder-refusals
  =/  w  (dos base ~[[%folder f1 'Up' ~] [%folder f2 'In' `f1] [%folder f3 'Low' `f2]])
  =/  w  (do w [%items ~[(mk 's1' `'PG') =/(e=item:sur (mk 'e1' `'PG') e(kind %episode, parent `'s1'))] ~])
  =/  n  |=(k=@ud (crip (reap k 'a')))
  ;:  weld
    (no %own-parent w [%folder f1 'Up' `f1])
    (no %into-its-child w [%folder f1 'Up' `f2])
    (no %into-its-grandchild w [%folder f1 'Up' `f3])
    (no %no-such-parent w [%folder f1 'Up' `'aaaaaaaaaaa9'])
    (no %new-in-itself w [%folder 'aaaaaaaaaaa9' 'N' `'aaaaaaaaaaa9'])
    (no %no-name w [%folder f1 '' ~])
    (no %long-name w [%folder f1 (n 101) ~])
    (yes %name w [%folder f1 (n 100) ~])
    (no %bad-id w [%folder '../x' 'N' ~])
    (no %no-folder w [%folder-items 'aaaaaaaaaaa9' ~[(fr 'a1')] ~])
    (no %no-title w [%folder-items f1 ~[(fr 'zz')] ~])
    (no %an-episode w [%folder-items f1 ~[(fr 'e1')] ~])
    (no %a-stranger w [%folder-items f1 ~[[nec 'a1']] ~])
    (no %one-bad-title w [%folder-items f1 ~[(fr 'a1') (fr 'zz')] ~])
    (no %too-many w [%folder-items f1 (reap 201 (fr 'a1')) ~])
    (no %too-many-in-all w [%folder-items f1 (reap 100 (fr 'a1')) (reap 101 (fr 'a1'))])
    (yes %the-most w [%folder-items f1 (reap 100 (fr 'a1')) (reap 100 (fr 'a1'))])
    (yes %delete-anything w [%folder-items f1 ~ ~[(fr 'zz') [nec 'a1']]])
    (ok %foreign ?=(~ (run w fed pel t0 (do-poke %kinora-action !>(`action:sur`[%folder f1 'Mine' ~])))))
  ==
::  8 levels, also for what comes along when a folder moves
::
++  test-folder-depth
  =/  id  |=([p=@t n=@ud] (rap 3 'aaaaaaaaaa' p (scot %ud n) ~))
  =/  chain
    |=  [w=world p=@t n=@ud]
    ^-  world
    %+  dos  w
    %+  turn  (gulf 1 n)
    |=(k=@ud `action:sur`[%folder (id p k) 'N' ?:(=(1 k) ~ `(id p (dec k)))])
  =/  w  (chain (chain fresh 'x' 8) 'y' 3)
  ;:  weld
    (no %nine w [%folder (id 'x' 9) 'N' `(id 'x' 8)])
    (yes %three-below-five w [%folder (id 'y' 1) 'N' `(id 'x' 5)])
    (no %three-below-six w [%folder (id 'y' 1) 'N' `(id 'x' 6)])
  ==
++  test-folder-caps
  =/  s  (sav fresh fed)
  =/  many
    |=  n=@ud
    ^-  (map fid:sur folder:sur)
    (~(gas by *(map fid:sur folder:sur)) (turn (gulf 1 n) |=(k=@ud [(rap 3 'f' (scot %ud k) ~) ['N' ~ ~]])))
  =/  titles
    |=  n=@ud
    ^-  (set ref:sur)
    (~(gas in *(set ref:sur)) (turn (gulf 1 n) |=(k=@ud (fr (rap 3 'i' (scot %ud k) ~)))))
  =/  w1  (load fresh !>(s(folders (many 999))))
  =/  w2  (load fresh !>(s(folders (many 1.000))))
  =.  items.s  (~(put by items.s) 'a1' (mk 'a1' ~))
  =/  w3  (load fresh !>(s(folders (my ~[[f1 ['N' ~ (titles 4.999)]]]))))
  =/  w4  (load fresh !>(s(folders (my ~[[f1 ['N' ~ (titles 5.000)]]]))))
  =/  g  (grp ~ ~)
  =/  groups
    |=  n=@ud
    ^-  (map gid:sur group:sur)
    (~(gas by *(map gid:sur group:sur)) (turn (gulf 1 n) |=(k=@ud [(rap 3 'g' (scot %ud k) ~) g])))
  =/  w5  (load fresh !>(s(groups (groups 99))))
  =/  w6  (load fresh !>(s(groups (groups 100))))
  ;:  weld
    (yes %thousand w1 [%folder f1 'N' ~])
    (no %thousand-and-one w2 [%folder f1 'N' ~])
    (yes %rename-when-full w2 [%folder 'f1' 'M' ~])
    (yes %five-thousand w3 [%folder-items f1 ~[(fr 'a1')] ~])
    (no %one-more w4 [%folder-items f1 ~[(fr 'a1')] ~])
    (yes %one-for-another w4 [%folder-items f1 ~[(fr 'a1')] ~[(fr 'i1')]])
    (yes %hundred-groups w5 [%group g1 g])
    (no %hundred-and-one w6 [%group g1 g])
    (yes %change-when-full w6 [%group 'g1' g])
  ==
::  a title that is away keeps its place, and the form may name it again
::
++  test-a-title-away-keeps-its-place
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    ~[[%folder f1 'F' ~] [%folder-items f1 ~[(fr 'a1')] ~] [%items ~ ~['a1']] (kid (fold-ers ~[f1]))]
  =/  w1  (do w [%items ~[(mk 'a1' `'PG')] ~])
  ;:  weld
    (ok %place =((sy ~[(fr 'a1')]) items:(~(got by folders:(sav w fed)) f1)))
    (ok %not-seen =(~ (sees w 'kid')))
    (ok %back =((sy ~['~fed:a1']) (sees w1 'kid')))
    (yes %again w [%folder-items f1 ~[(fr 'a1') (fr 'b1')] ~])
  ==
::  a folder may hold the title of a friend. A profile here gets it, and
::  another friend does not, also not one of ours with the same id.
::
++  test-a-friends-title-is-not-passed-on
  =/  w  base
  =.  w  (~(put by w) nec (boot nec))
  ::  ~pel has a film with the id a1 as well, and shares with ~nec
  =^  l  w  (go w pel t0 [%library 'own' ['Own' %movie]])
  =^  l  w  (go w pel t0 [%items ~[=/(i=item:sur (mk 'a1' `'PG') i(lid 'own')) =/(i=item:sur (mk 'p1' `'PG') i(lid 'own'))] ~])
  =^  l  w  (go w pel t0 [%folder f1 'Mixed' ~])
  =^  l  w  (go w pel t0 [%folder-items f1 ~[(fr 'a1') [pel 'p1']] ~])
  =^  l  w  (go w pel t0 [%profile 'kid' ['Kid' '#112233' %.n (fold-ers ~[f1])]])
  =^  l  w  (go w pel t0 [%share nec (fold-ers ~[f1]) %.n])
  =^  l  w  (go w nec t0 [%accept pel])
  =/  sh  (~(got by shelves:(sav w nec)) pel)
  =/  j  (jsn w pel /x/visible/kid)
  =/  out  (peers -:(need (run w pel pel t0 (do-poke %kinora-action !>(`action:sur`[%folder f1 'Other' ~])))))
  ;:  weld
    (ok %kid-gets-both &((has-atom j '~fed:a1') (has-atom j '~pel:p1')))
    (ok %nec-gets-ours =((sy ~['p1']) ~(key by items.sh)))
    (ok %nec-has-no-a1 !(has-atom (jsn w pel /x/visible-to/'~nec') '~pel:a1'))
    (ok %nobody-is-told =(~ out))
  ==
::  a friend's film that only a group of ours hides: it is not asked for, and
::  the child does not learn why.
::
++  test-a-group-on-what-we-ask-a-friend
  =/  w  base
  =^  l  w  (go w fed t0 [%share pel =/(l=limits:sur wide l(downloads %.n)) %.n])
  =^  l  w  (go w pel t0 (kid wide))
  =/  ask  |=([id=@t p=@t i=@t what=?(%play %load)] `action:sur`[%ask id p fed [%open 's1' i what '{}']])
  =/  of  |=([w=world a=action:sur] ^-((list card) -:(need (act-at w pel t0 a))))
  =/  b1  (ask 'q1' 'kid' 'b1' %play)
  =/  before  (of w b1)
  =^  l  w  (go w pel t0 [%group g1 =/(g=group:sur (grp ~['kid'] ~) g(age `13))])
  =/  after  (of w b1)
  ;:  weld
    (ok %asked ?=([[@ %0 %ask *] ~] (peers before)))
    (ok %not-asked =(~ (peers after)))
    (ok %not-told-why =(~[[%answer 'q1' |+%missing]] (ups-c after)))
    (ok %still-asks ?=([[@ %0 %ask *] ~] (peers (of w (ask 'q2' 'kid' 'a1' %play)))))
    (ok %public-reason =(~[[%answer 'q3' |+(public:pol %downloads)]] (ups-c (of w (ask 'q3' 'kid' 'a1' %load)))))
  ==
::  the cap counts what a group opens, not what the share itself allows
::
++  test-the-cap-counts-what-a-group-opens
  =/  st  music-host
  =.  shares.st  (~(put by shares.st) pel [(old-lim shut) %.y %.n t0])
  =/  w  (load music-world !>(st))
  =/  w  (do w [%group g1 =/(g=group:sur (grp ~ ~[pel]) g(libs (sy ~[[fed 'music']])))])
  =/  r  (need (run w fed pel t0 (do-watch /shelf/'~pel')))
  =/  f  (fact-of (cards +.r [%items ~[(music-item 'tnew' %track `'al1')] ~]))
  =/  j  (jsn w fed /x/shares)
  ?>  ?=([%o *] j)
  =/  one  (~(got by p.j) '~pel')
  ?>  ?=([%o *] one)
  ;:  weld
    (ok %cut =(`n+'301' (~(get by p.one) 'cut')))
    (ok %sent-whole ?=([[%0 %full *] ~] f))
  ==
::  a group that opens more than a shelf holds sends one shelf, cut as always
::
++  test-a-group-that-opens-too-much-sends-a-shelf
  =/  st  music-host
  =.  shares.st  (~(put by shares.st) pel [(old-lim shut) %.y %.n t0])
  =/  r  (need (run (load music-world !>(st)) fed pel t0 (do-watch /shelf/'~pel')))
  =/  f  (fact-of (cards +.r [%group g1 =/(g=group:sur (grp ~ ~[pel]) g(libs (sy ~[[fed 'music']])))]))
  ?.  ?=([[%0 %full *] ~] f)  (ok %not-one-full %.n)
  =/  its=(list item:sur)  items.+>.i.f
  =/  have  (~(gas in *(set iid:sur)) (turn its |=(i=item:sur iid.i)))
  ;:  weld
    (ok %nothing-before ?=([[%0 %full ~ ~ *] ~] (fact-of -.r)))
    (ok %capped =(50.000 (lent its)))
    (ok %no-orphan =(~ (skim its |=(i=item:sur &(?=(^ parent.i) !(~(has in have) u.parent.i))))))
  ==
++  test-drop-folder-leaves-nothing
  =/  in-group=group:sur  (grp ~['kid'] ~[pel])
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  [%folder f1 'Up' ~]  [%folder f2 'Mid' `f1]  [%folder f3 'Low' `f2]
        [%folder-items f2 ~[(fr 'b1')] ~]  [%folder-items f3 ~[(fr 'a1')] ~]
        (kid (fold-ers ~[f2]))  [%share pel (fold-ers ~[f2 f3]) %.n]
        [%group g1 in-group(folders (sy ~[f2 f1]))]
    ==
  =/  cs  (cards w [%drop-folder f2])
  =/  w1  (do w [%drop-folder f2])
  =/  s  (sav w1 fed)
  =/  w2  (do w1 [%folder f2 'Again' ~])
  =/  w2  (dos w1 ~[[%drop-group g1] [%folder f2 'Again' ~] [%folder-items f2 ~[(fr 'b1')] ~]])
  =/  w3  (do w [%drop-folder f1])
  ;:  weld
    (ok %gone !(~(has by folders.s) f2))
    (ok %no-id-left !(has-atom [folders.s groups.s profiles.s shares.s] f2))
    (ok %child-moves-up =(`f1 parent:(~(got by folders.s) f3)))
    (ok %child-of-the-top =(~ parent:(~(got by folders:(sav w3 fed)) f2)))
    (ok %other-grants-stay &(=((sy ~[f3]) folders.limits:(~(got by shares.s) pel)) =((sy ~[f1]) folders:(~(got by groups.s) g1))))
    (ok %titles-stay =(2 ~(wyt by items.s)))
    (ok %b1-is-away =((sy ~['~fed:a1']) (sees w1 'kid')))
    ::  the same id again opens nothing by itself
    (ok %no-old-grant =(~ (sees w2 'kid')))
    (ok %says-access (says-access cs))
    (ok %says-shares ?=(^ (find ~[`update:sur`[%shares ~]] (ups-c cs))))
    (ok %unknown =(~ (cards w1 [%drop-folder f2])))
    ::  old forms cannot bring it back
    (ok %not-stored =(~ folders.limits:(~(got by profiles:(sav (do w1 (kid (fold-ers ~[f2]))) fed)) 'kid')))
    (ok %not-stored-in-a-share =(~ folders.limits:(~(got by shares:(sav (do w1 [%share pel (fold-ers ~[f2]) %.n]) fed)) pel)))
    (ok %not-stored-in-a-group =((sy ~[f1]) folders:(~(got by groups:(sav (do w1 [%group g1 in-group(folders (sy ~[f2 f1]))]) fed)) g1)))
  ==
::  a friend hears what changed and nothing else. After every step their shelf
::  is what they would get if they subscribed now.
::
++  test-a-folder-change-tells-the-change-only
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  [%library 'other' ['Other' %movie]]
        :+  %items
          :~  (mk 's1' `'PG')
              =/(e=item:sur (mk 'e1' `'PG') e(kind %episode, parent `'s1'))
              =/(i=item:sur (mk 'o1' `'PG') i(lid 'other'))
          ==
        ~
        [%folder f1 'F' ~]
        [%share pel =/(l=limits:sur (fold-ers ~[f1]) l(items (sy ~[(fr 'e1')]))) %.n]
    ==
  ::  what one change says: the kind, what is set and what goes
  =/  say
    |=  [w=world a=action:sur]
    ^-  (list [@tas (set iid:sur) (set iid:sur)])
    %+  turn  (fact-of (cards w a))
    |=  f=shelf-fact:sur
    =/  ids  |=(l=(list item:sur) (sy (turn l |=(i=item:sur iid.i))))
    ?-  +<.f
      %full  [%full (ids items.f) ~]
      %part  [%part (ids set.f) (sy del.f)]
    ==
  =/  same
    |=  w=world
    ^-  ?
    =/  l  (first-shelf w)
    ?>  ?=([[%0 %full *] ~] l)
    =/  sh  (~(got by shelves:(sav w pel)) fed)
    &(=(libs.sh libs.i.l) =((sy ~(val by items.sh)) (sy items.i.l)))
  =/  put  |=([add=(list @t) del=(list @t)] `action:sur`[%folder-items f1 (turn add fr) (turn del fr)])
  =/  a1  (put ~['a1'] ~)
  =/  w1  (do w a1)
  =/  a2  (put ~['s1' 'b1'] ~['a1'])
  =/  w2  (do w1 a2)
  =/  a3  (put ~['o1'] ~)
  =/  w3  (do w2 a3)
  =/  a4  (put ~ ~['o1'])
  =/  w4  (do w3 a4)
  =/  a5=action:sur  [%group g1 =/(g=group:sur (grp ~ ~[pel]) g(age `13))]
  =/  w5  (do w4 a5)
  ;:  weld
    (ok %one-more =(~[[%part (sy ~['a1']) ~]] (say w a1)))
    ::  the episode is sent again, because now it has a parent
    (ok %one-for-two =(~[[%part (sy ~['s1' 'b1' 'e1']) (sy ~['a1'])]] (say w1 a2)))
    (ok %new-library =(~[[%part (sy ~['o1']) ~]] (say w2 a3)))
    (ok %library-goes =(~[[%full (sy ~['s1' 'b1' 'e1']) ~]] (say w3 a4)))
    (ok %group =(~[[%part ~ (sy ~['b1'])]] (say w4 a5)))
    (ok %same-title-is-quiet =(~ (say w1 a1)))
    (ok %shelf-is-right &((same w1) (same w2) (same w3) (same w4) (same w5)))
  ==
::
::  groups
::
++  strict
  ^-  group:sur
  =/  g=group:sur  (grp ~['kid'] ~[pel])
  g(age `13, unrated %.n, block (sy ~['gore']))
::  ~pel has every library, and four films: one that a strict group lets
::  through, and one for each thing that it does not
::
++  wide-world
  ^-  world
  %+  dos  base
  ^-  (list action:sur)
  :~  [%items ~[(lab (mk 'c1' `'PG') ~['Gore']) (mk 'n1' ~)] ~]
      [%share pel wide %.n]
      (kid wide)
  ==
::  a folder can hold thousands of titles, and a question can come each second
::
++  test-the-gateway-gets-no-list-of-titles
  =/  w  (dos base ~[[%folder f1 'Kids' ~] [%folder-items f1 ~[(fr 'a1')] ~] [%share pel (fold-ers ~[f1]) %.n]])
  =^  l  w  (go w pel t0 [%ask 'q1' %owner fed %open 's1' 'a1' %play '{}'])
  (ok %no-items =((ups l fed) ~[[%serve 'q1' pel [%open 's1' 'a1' %play '{}'] shut]]))
::
++  test-unrated-and-at-least-pg-on-every-path
  =/  try
    |=  [n=@tas age=@ud unrated=? want=?]
    ^-  tang
    =/  l=limits:sur  wide
    =.  l  l(age `age, unrated unrated)
    =/  w  (dos wide-world ~[[%items ~[(mk 'x1' `'NR / PG')] ~] (kid l) [%share pel l %.n]])
    ;:  weld
      (ok (cat 3 n '-profile') =(want (~(has in (sees w 'kid')) '~fed:x1')))
      (ok (cat 3 n '-share') =(want (~(has in (shown w pel)) '~fed:x1')))
      (ok (cat 3 n '-shelf') =(want (~(has in (shelf w)) 'x1')))
      ::  what the page without a gateway asks on the friend's own ship
      (ok (cat 3 n '-page') =(want (has-atom (jsn w pel /x/visible/owner) '~fed:x1')))
      (ok (cat 3 n '-play') =(want =(`json`[%o (my ~[['ok' b+&] ['height' ~]])] (jsn w pel /x/may/owner/'~fed'/x1/play))))
    ==
  ;:  weld
    (try %no-unrated 18 %.n %.n)
    (try %too-young 9 %.y %.n)
    (try %old-enough 10 %.y %.y)
  ==
::
++  test-a-strict-group-on-every-path
  =/  w  wide-world
  =/  w1  (do w [%group g1 strict])
  =/  full  (first-shelf w1)
  ?>  ?=([[%0 %full *] ~] full)
  =/  part  (cards w1 [%items ~[(mk 'b1' `'NC-17') (lab (mk 'c1' `'PG') ~['gore' 'x'])] ~])
  =/  ask  |=([id=@t o=op:sur] `action:sur`[%ask id %owner fed o])
  =^  l1  w1  (go w1 pel t0 (ask 'q1' [%open 's1' 'b1' %play '{}']))
  =^  l2  w1  (go w1 pel t0 (ask 'q2' [%art ~['a1' 'b1' 'c1' 'n1'] '']))
  =^  l3  w1  (go w1 pel t0 (ask 'q3' [%open 's3' 'a1' %play '{}']))
  =/  want=limits:sur  wide
  =.  want  want(age `13, unrated %.n, block (sy ~['gore']))
  ;:  weld
    (ok %before =(4 ~(wyt in (shelf w))))
    (ok %taken-away =((sy ~['a1']) (shelf w1)))
    (ok %full =(~['a1'] (turn items.+>.i.full |=(i=item:sur iid.i))))
    (ok %part-says-nothing =(~ (told part)))
    (ok %visible-to =((sy ~['~fed:a1']) (shown w1 pel)))
    (ok %visible =((sy ~['~fed:a1']) (sees w1 'kid')))
    (ok %may =(`json`[%o (my ~[['ok' b+|] ['reason' s+'rating']])] (jsn w1 fed /x/may/kid/'~fed'/b1/play)))
    (ok %open =((ups l1 pel) ~[[%answer 'q1' |+%missing]]))
    (ok %art =((ups l2 fed) ~[[%serve 'q2' pel [%art ~['a1'] ''] want]]))
    (ok %limits-that-are-served =((ups l3 fed) ~[[%serve 'q3' pel [%open 's3' 'a1' %play '{}'] want]]))
  ==
::  the group comes while the film runs, or while the gateway works on it
::
++  test-a-group-during-a-stream
  =/  w  wide-world
  =^  l  w  (go w pel t0 [%ask 'q1' %owner fed [%open 's1' 'b1' %play '{}']])
  =/  late  (do w [%group g1 strict])
  =^  l1  late  (go late fed t0 [%serve 'q1' pel &+'secret'])
  =^  l  w  (go w fed t0 [%serve 'q1' pel &+'{}'])
  =^  l2  w  (go w pel t0 [%ask 'q2' %owner fed [%more 's1' '{}']])
  =^  l  w  (go w fed t0 [%serve 'q2' pel &+'{}'])
  =.  w  (do w [%group g1 strict])
  =^  l3  w  (go w pel t0 [%ask 'q3' %owner fed [%more 's1' '{}']])
  ;:  weld
    (ok %served-too-late =((ups l1 pel) ~[[%answer 'q1' |+%missing]]))
    (ok %stream-gone =(~ streams:(sav late fed)))
    (ok %more-before ?=([[%serve *] ~] (ups l2 fed)))
    (ok %more-after ?=([[%answer %q3 %| *] ~] (ups l3 pel)))
    (ok %no-serve =(~ (skim (ups l3 fed) |=(u=update:sur ?=(%serve -.u)))))
  ==
++  test-a-group-gives-libraries-and-folders
  =/  g=group:sur  (grp ~['kid'] ~[pel])
  =/  w  (dos base ~[(kid shut) [%share pel shut %.n] [%folder f1 'F' ~] [%folder-items f1 ~[(fr 'b1')] ~]])
  =/  w1  (do w [%group g1 g(folders (sy ~[f1]))])
  =/  w2  (do w1 [%group g2 g(libs (sy ~[[fed 'movies']]), age `13)])
  =/  w3  (do w2 [%drop-group g2])
  =/  w4  (do w3 [%drop-group g1])
  ;:  weld
    (ok %none &(=(~ (sees w 'kid')) =(~ (shelf w))))
    (ok %folder &(=((sy ~['~fed:b1']) (sees w1 'kid')) =((sy ~['b1']) (shelf w1))))
    ::  the second opens the library, and its age holds for the folder too
    (ok %both &(=((sy ~['~fed:a1']) (sees w2 'kid')) =((sy ~['a1']) (shelf w2))))
    (ok %dropped &(=((sy ~['~fed:b1']) (sees w3 'kid')) =((sy ~['b1']) (shelf w3))))
    (ok %none-again &(=(~ (sees w4 'kid')) =(~ (shelf w4))))
    ::  what is stored in the person stays their own
    (ok %own-part =(shut limits:(~(got by profiles:(sav w2 fed)) 'kid')))
    (ok %owner-sees-all =(2 ~(wyt in (sees w2 'owner'))))
  ==
++  test-group-refusals
  =/  w  (dos base ~[(kid lim) [%profile 'mum' ['Mum' '#112233' %.y wide]]])
  =/  g=group:sur  (grp ~['kid'] ~[pel])
  =/  n  |=(k=@ud (crip (reap k 'a')))
  =/  ids  |=(k=@ud `(set @t)`(sy (turn (gulf 1 k) |=(i=@ud (rap 3 'x' (scot %ud i) ~)))))
  ;:  weld
    (yes %good w [%group g1 g])
    (no %owner w [%group g1 g(pids (sy ~['kid' 'owner']))])
    (no %other-owner w [%group g1 g(pids (sy ~['mum']))])
    (no %nobody w [%group g1 g(pids (sy ~['nobody']))])
    (no %no-share w [%group g1 g(ships (sy ~[nec]))])
    (no %ourselves w [%group g1 g(ships (sy ~[fed]))])
    (no %no-name w [%group g1 g(name '')])
    (no %long-name w [%group g1 g(name (n 101))])
    (no %bad-id w [%group '../x' g])
    (yes %blocked w [%group g1 g(block (ids 100))])
    (no %blocked-too-many w [%group g1 g(block (ids 101))])
    (yes %grants w [%group g1 g(folders (ids 200))])
    (no %grants-too-many w [%group g1 g(folders (ids 201))])
    (yes %long-label w [%group g1 g(block (sy ~[(n 100)]))])
    (no %too-long-label w [%group g1 g(block (sy ~[(n 101)]))])
    (no %empty-label w [%group g1 g(block (sy ~['']))])
    ::  a library that is not there is not kept: a new one could get its id
    %+  ok  %library
    .=  (sy ~[[fed 'movies'] [nec 'tv']])
    libs:(~(got by groups:(sav (do w [%group g1 g(libs (sy ~[[fed 'movies'] [fed 'old'] [nec 'tv']]))]) fed)) g1)
    ::  a member has limits, and an owner has none
    (no %becomes-owner (do w [%group g1 g]) [%profile 'kid' ['Kid' '#112233' %.y wide]])
    (yes %becomes-owner-outside w [%profile 'kid' ['Kid' '#112233' %.y wide]])
    (yes %other-change (do w [%group g1 g]) [%profile 'kid' ['Kim' '#112233' %.n wide]])
    (ok %unknown =(~ (cards w [%drop-group g1])))
  ==
::  the limits of a person have the caps that the gateway has
::
++  test-limits-refusals
  =/  lm=limits:sur  shut
  =/  n  |=(k=@ud (crip (reap k 'a')))
  =/  ids  |=(k=@ud `(set @t)`(sy (turn (gulf 1 k) |=(i=@ud (rap 3 'x' (scot %ud i) ~)))))
  =/  both
    |=  [good=? name=@tas l=limits:sur]
    ^-  tang
    ?:  good  (weld (yes name base (kid l)) (yes name base [%share pel l %.n]))
    (weld (no name base (kid l)) (no name base [%share pel l %.n]))
  ;:  weld
    (both & %most lm(folders (ids 200), allow (ids 100), block (ids 100)))
    (both & %long-label lm(allow (sy ~[(n 100)]), block (sy ~[(n 100)])))
    (both | %folders lm(folders (ids 201)))
    (both | %allow lm(allow (ids 101)))
    (both | %block lm(block (ids 101)))
    (both | %allow-long lm(allow (sy ~[(n 101)])))
    (both | %block-long lm(block (sy ~[(n 101)])))
    (both | %block-empty lm(block (sy ~[''])))
  ==
++  test-group-members
  =/  s  (sav base fed)
  =/  n  |=(k=@ud (rap 3 'x' (scot %ud k) ~))
  =.  profiles.s
    %-  ~(gas by profiles.s)
    (turn (gulf 1 200) |=(k=@ud [(n k) `profile:sur`['P' '#112233' %.n shut]]))
  =/  w  (load base !>(s))
  =/  g=group:sur  (grp (turn (gulf 1 200) n) ~)
  ;:  weld
    (yes %the-most w [%group g1 g])
    (no %with-a-ship w [%group g1 g(ships (sy ~[pel]))])
  ==
::  whoever goes leaves every group, so that the same name starts with nothing
::
++  test-who-goes-leaves-the-groups
  =/  w  (dos base ~[(kid lim) [%group g1 (grp ~['kid'] ~[pel])]])
  =/  gr  |=(w=world (~(got by groups:(sav w fed)) g1))
  =/  c1  (cards w [%drop-profile 'kid'])
  =/  c2  (cards w [%unshare pel])
  =/  w1  (do w [%drop-profile 'kid'])
  =/  w2  (do w [%unshare pel])
  =^  l3  w  (go w pel t0 [%leave fed])
  =/  none  (cards (do base (kid lim)) [%unshare pel])
  ;:  weld
    (ok %profile &(=(~ pids:(gr w1)) =((sy ~[pel]) ships:(gr w1))))
    (ok %unshare &(=(~ ships:(gr w2)) =((sy ~['kid']) pids:(gr w2))))
    (ok %leave =(~ ships:(gr w)))
    (ok %says-1 (says-access c1))
    (ok %says-2 (says-access c2))
    (ok %says-3 ?=(^ (skim (ups l3 fed) |=(u=update:sur ?=(%access -.u)))))
    (ok %not-in-a-group =(~ (skim (ups-c none) |=(u=update:sur ?=(%access -.u)))))
  ==
++  test-an-expired-share-leaves-the-groups
  =/  end  (add t0 ~h1)
  =/  w  (dos base ~[[%share pel (lims ~ `end) %.n] [%group g1 (grp ~ ~[pel])]])
  =^  l  w  (fan fed (add t0 ~h2) (run w fed fed (add t0 ~h2) (do-arvo /until/'~pel' [%behn %wake ~])))
  (ok %out =(~ ships:(~(got by groups:(sav w fed)) g1)))
::  the owner takes a share back after its end, before the timer has fired
::
++  test-unshare-after-the-end
  =/  past  (sub t0 ~h1)
  =/  w  (dos base ~[[%share pel (lims ~ `past) %.n] [%group g1 (grp ~ ~[pel])]])
  =/  s  (sav (do w [%unshare pel]) fed)
  (ok %out &(=(~ shares.s) =(~ ships:(~(got by groups.s) g1))))
++  test-drop-library-leaves-no-old-id
  =/  g=group:sur  (grp ~['kid'] ~)
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  (kid shut)
        [%library 'tv' ['TV' %show]]
        [%items ~[=/(i=item:sur (mk 't1' `'PG') i(lid 'tv'))] ~]
        [%folder f1 'F' ~]
        [%folder-items f1 ~[(fr 'a1') (fr 't1')] ~]
        [%group g1 g(libs (sy ~[[fed 'movies'] [fed 'tv']]))]
    ==
  =/  cs  (cards w [%drop-library 'movies'])
  =/  s  (sav (do w [%drop-library 'movies']) fed)
  ;:  weld
    (ok %group =((sy ~[[fed 'tv']]) libs:(~(got by groups.s) g1)))
    (ok %folder =((sy ~[(fr 't1')]) items:(~(got by folders.s) f1)))
    (ok %says (says-access cs))
  ==
::  only a ship whose limits changed gets a shelf
::
++  test-a-shelf-only-for-whom-it-changed
  =/  w  (more-ships base)
  =/  w  (dos w ~[[%folder f1 'F' ~] [%folder f2 'G' ~] [%share nec (fold-ers ~[f1]) %.n]])
  =/  g=group:sur  (grp ~ ~[pel])
  =/  p=path  /shelf/'~pel'
  =/  n=path  /shelf/'~nec'
  =/  is  |=([t=@tas w=world a=action:sur want=(list path)] (ok t =(want (told (cards w a)))))
  ;:  weld
    (is %nec-only w [%folder-items f1 ~[(fr 'a1')] ~] ~[n])
    (is %nobody w [%folder-items f2 ~[(fr 'a1')] ~] ~)
    (is %rename w [%folder f1 'Other' ~] ~)
    (is %pel-only w [%group g1 g(age `7)] ~[p])
    (is %no-effect w [%group g1 g(age `16)] ~)
    (is %drop-empty w [%drop-folder f1] ~)
    (is %drop-filled (do w [%folder-items f1 ~[(fr 'a1')] ~]) [%drop-folder f1] ~[n])
    (is %drop-group (do w [%group g1 g(age `7)]) [%drop-group g1] ~[p])
    (is %same-again (do w [%folder-items f1 ~[(fr 'a1')] ~]) [%folder-items f1 ~[(fr 'a1')] ~] ~)
  ==
++  test-every-change-says-access
  =/  w  (dos base ~[[%folder f1 'F' ~] [%group g1 (grp ~ ~[pel])]])
  =/  is  |=([t=@tas a=action:sur] (ok t (says-access (cards w a))))
  ;:  weld
    (is %folder [%folder f1 'G' ~])
    (is %items [%folder-items f1 ~[(fr 'a1')] ~])
    (is %drop-folder [%drop-folder f1])
    (is %group [%group g1 (grp ~ ~)])
    (is %drop-group [%drop-group g1])
    (ok %rev =(+(rev:(sav w fed)) rev:(sav (do w [%folder f1 'G' ~]) fed)))
  ==
++  test-a-room-ends-when-a-group-blocks-its-film
  =/  w  (dos base ~[(kid lim) [%room rid 'kid' d1 fa ~ &]])
  =/  g=group:sur  (grp ~['kid'] ~)
  =^  l1  w  (go w fed (sec 5) [%group g1 g(age `13)])
  =/  kept  rooms:(sav w fed)
  =^  l2  w  (go w fed (sec 6) [%group g1 g(age `7)])
  ;:  weld
    (ok %goes-on &(=(1 ~(wyt by kept)) =(~ (rover (ups l1 fed)))))
    (ok %over =(~ rooms:(sav w fed)))
    (ok %told =(~[[fed rid]] (rover (ups l2 fed))))
  ==
::
::  tags, pictures and edits
::
++  ed   |=([w=world i=@t] (~(gut by edits:(sav w fed)) i *edit:sur))
++  test-tags
  =/  w  base
  =/  t  |=([w=world add=(list @t) del=(list @t)] (do w [%tag ~['a1'] (sy add) (sy del)]))
  =/  w1  (t w ~['a' 'b'] ~)
  =/  w2  (t w1 ~['c'] ~['a'])
  =/  w3  (t w2 ~['b'] ~['b'])
  =/  w4  (t w2 ~ ~['b' 'c'])
  =/  many  |=([p=@t n=@ud] (turn (gulf 1 n) |=(k=@ud (rap 3 p (scot %ud k) ~))))
  =/  w5  (t w (many 'x' 50) ~)
  =/  tag  |=([add=(list @t) del=(list @t)] `action:sur`[%tag ~['a1'] (sy add) (sy del)])
  ;:  weld
    (ok %added =((sy ~['a' 'b']) tags:(ed w1 'a1')))
    (ok %changed =((sy ~['b' 'c']) tags:(ed w2 'a1')))
    (ok %in-both-is-kept =((sy ~['b' 'c']) tags:(ed w3 'a1')))
    (ok %no-edit-left !(~(has by edits:(sav w4 fed)) 'a1'))
    (no %fifty-one w5 (tag ~['y'] ~))
    (yes %one-for-another w5 (tag ~['y'] ~['x1']))
    (no %empty w (tag ~[''] ~))
    (no %long w (tag ~[(crip (reap 101 'a'))] ~))
    (no %unknown-title w [%tag ~['a1' 'zz'] (sy ~['a']) ~])
    (no %many-titles w [%tag (reap 201 'a1') (sy ~['a']) ~])
    (yes %the-most-titles w [%tag (reap 200 'a1') (sy ~['a']) ~])
    (ok %nothing =(~ (cards w [%tag ~ (sy ~['a']) ~])))
  ==
::  a tag may be what keeps a child out: for what is below a title too, and
::  also when a scan finds a label for it later
::
++  test-a-tag-protects
  =/  g=limits:sur  wide
  =/  g  g(block (sy ~['scary']))
  =/  show=item:sur  (mk 's1' `'PG')
  =/  ep=item:sur  (mk 'e1' ~)
  =/  its  ~[show(kind %show) ep(kind %episode, parent `'s1')]
  =/  w  (dos base ~[[%items its ~] (kid g) [%share pel g %.n]])
  =/  w1  (do w [%tag ~['s1'] (sy ~['Scary']) ~])
  =/  cs  (cards w [%tag ~['s1'] (sy ~['Scary']) ~])
  =/  w2  (do w1 [%items ~[(lab show(kind %show) ~['drama'])] ~])
  ;:  weld
    (ok %before &((~(has in (sees w 'kid')) '~fed:e1') (~(has in (shelf w)) 'e1')))
    (ok %show !(~(has in (sees w1 'kid')) '~fed:s1'))
    (ok %episode !(~(has in (sees w1 'kid')) '~fed:e1'))
    (ok %shelf =((sy ~['a1' 'b1']) (shelf w1)))
    (ok %after-a-label &(!(~(has in (sees w2 'kid')) '~fed:e1') !(~(has in (shelf w2)) 's1')))
    ::  one catalog fact for the poke, and it has the label
    (ok %catalog ?=([[%catalog * * [* ~] ~] ~] (ups-c cs)))
  ==
++  test-art
  =/  w  (do base [%art 'a1' %poster `'9f3c'])
  =/  art  art:(~(got by items:(~(got by shelves:(sav w pel)) fed)) 'a1')
  ;:  weld
    (ok %kept =((my ~[['poster' '9f3c']]) art:(ed w 'a1')))
    (ok %friend-sees-it =((my ~[['poster' '9f3c']]) art))
    (ok %gone !(~(has by edits:(sav (do w [%art 'a1' %poster ~]) fed)) 'a1'))
    (ok %other-kind-stays =((my ~[['poster' '9f3c']]) art:(ed (do w [%art 'a1' %thumb ~]) 'a1')))
    (no %unknown w [%art 'zz' %poster `'9f3c'])
    (no %upper-case w [%art 'a1' %poster `'9F3C'])
    (no %a-path w [%art 'a1' %poster `'../x'])
    (no %a-dash w [%art 'a1' %poster `'9f-3c'])
    (no %empty w [%art 'a1' %poster `''])
    (no %too-long w [%art 'a1' %poster `(crip (reap 65 'a'))])
    (yes %the-longest w [%art 'a1' %poster `(crip (reap 64 'a'))])
  ==
++  test-an-old-page-does-not-bring-a-rating-back
  =/  new=edit:sur  *edit:sur
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  (kid lim)
        [%edit 'a1' new(clear (sy ~[%rating])) (sy ~['clear'])]
        [%tag ~['a1'] (sy ~['t']) ~]
    ==
  =/  w1  (do w [%edit 'a1' new(title `'New') (sy ~['title' 'rating'])])
  ;:  weld
    ::  with no rating the child does not see it
    (ok %cleared =(~ (sees w 'kid')))
    (ok %stays-cleared =(~ (sees w1 'kid')))
    (ok %stored =(new(title `'New', clear (sy ~[%rating]), tags (sy ~['t'])) (ed w1 'a1')))
    ::  a later save of the labels alone keeps the rating, and the other way
    =/  w2  (dos w ~[[%edit 'a1' to-r (sy ~['rating'])] [%edit 'a1' new(labels `(sy ~['x'])) (sy ~['labels'])]])
    (ok %both-saves =(new(rating `'R', labels `(sy ~['x']), tags (sy ~['t'])) (ed w2 'a1')))
    (no %both w [%edit 'a1' new(rating `'PG', clear (sy ~[%rating])) (sy ~['rating' 'clear'])])
    (no %no-title w [%edit 'a1' new(title `'') (sy ~['title'])])
    (no %unknown w [%edit 'zz' new(title `'x') (sy ~['title'])])
  ==
::  an item that is too big would vanish from a friend's shelf without a word
::
++  test-an-edit-may-not-make-an-item-too-big
  =/  new=edit:sur  *edit:sur
  =/  text  |=(n=@ud (crip (reap n 'a')))
  =/  put  |=(n=@ud `action:sur`[%edit 'a1' new(summary `(text n)) (sy ~['summary'])])
  =/  size  |=(w=world (met 3 (jam (effective:pol (~(got by items:(sav w fed)) 'a1') `(ed w 'a1')))))
  =/  w  (do base (put 16.000))
  =/  room  (sub 16.384 (size w))
  =/  top  (do base (put (add 16.000 room)))
  ;:  weld
    (ok %at-the-size =(16.384 (size top)))
    (ok %friend-has-it (~(has in (shelf top)) 'a1'))
    (no %one-more base (put (add 16.001 room)))
    (no %a-tag top [%tag ~['a1'] (sy ~['a tag that does not fit']) ~])
    (no %a-picture top [%art 'a1' %poster `'9f3c21aa'])
    ::  what was too big from the scan can still be edited down
    =/  big=item:sur  (mk 'a1' `'PG')
    (yes %smaller (do base [%items ~[big(summary (text 20.000))] ~]) (put 10))
  ==
::
::  a renamed file
::
++  test-moved
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  [%edit 'a1' to-r (sy ~['rating'])]
        [%folder f1 'F' ~]  [%folder-items f1 ~[(fr 'a1')] ~]
        (kid (titles-of ~[(fr 'a1')]))
        [%share pel (titles-of ~[(fr 'a1')]) %.n]
        [%progress 'owner' (fr 'a1') 10 100.000]
        [%later 'owner' (fr 'b1') %.y]  [%later 'owner' (fr 'a1') %.y]
        [%playlist 'owner' 'p1' ['P' ~[(fr 'a1') (fr 'b1')] t0]]
    ==
  =/  o  (sav w fed)
  =/  cs  (cards w [%moved 'a1' 'z1'])
  =/  s  (sav (do w [%moved 'a1' 'z1']) fed)
  =/  sw
    |=  l=(list ref:sur)
    (turn l |=(r=ref:sur ?:(=(r (fr 'a1')) (fr 'z1') r)))
  =/  both  (sy ~[(fr 'a1') (fr 'z1')])
  ;:  weld
    (ok %edit &(=(`to-r (~(get by edits.s) 'z1')) =(`to-r (~(get by edits.s) 'a1'))))
    (ok %folder =(both items:(~(got by folders.s) f1)))
    (ok %profile =(both items.limits:(~(got by profiles.s) 'kid')))
    (ok %share =(both items.limits:(~(got by shares.s) pel)))
    (ok %watched &(=((~(get by watched.s) ['owner' (fr 'z1')]) (~(get by watched.o) ['owner' (fr 'a1')])) !(~(has by watched.s) ['owner' (fr 'a1')])))
    (ok %later =((sw (~(got by later.o) 'owner')) (~(got by later.s) 'owner')))
    (ok %list =(~[(fr 'z1') (fr 'b1')] items:(~(got by (~(got by lists.s) 'owner')) 'p1')))
    (ok %says-access (says-access cs))
    (ok %no-shelf =(~ (told cs)))
    (ok %says-lists =(~[[%lists 'owner']] (skim (ups-c cs) |=(u=update:sur ?=(%lists -.u)))))
    (ok %says-watch =(2 (lent (skim (ups-c cs) |=(u=update:sur ?=(%watch -.u))))))
    ::  the title comes, and the child sees it with the rating that was set
    =/  w1  (dos w ~[[%moved 'a1' 'z1'] [%items ~[(mk 'z1' `'PG')] ~['a1']]])
    ;:  weld
      (ok %kid-sees-it =((sy ~['~fed:z1']) (sees w1 'kid')))
      (ok %pel-sees-it =((sy ~['z1']) (shelf w1)))
      (ok %with-the-edit =(`'R' rating:(~(got by items:(~(got by shelves:(sav w1 pel)) fed)) 'z1')))
    ==
  ==
++  test-moved-leaves-what-the-new-one-has
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  [%items ~[(mk 'z1' `'PG')] ~]
        [%edit 'a1' to-r (sy ~['rating'])]
        [%edit 'z1' =/(e=edit:sur *edit:sur e(title `'Own')) (sy ~['title'])]
        [%folder f1 'F' ~]  [%folder-items f1 ~[(fr 'a1')] ~]
        [%folder f2 'G' ~]  [%folder-items f2 ~[(fr 'z1')] ~]
        (kid (titles-of ~[(fr 'a1')]))
        [%share pel (titles-of ~[(fr 'z1')]) %.n]
        [%progress 'owner' (fr 'a1') 10 100.000]
        [%progress 'owner' (fr 'z1') 20 100.000]
        [%playlist 'owner' 'p1' ['P' ~[(fr 'a1') (fr 'z1')] t0]]
    ==
  =/  o  (sav w fed)
  ::  while it is in the catalog nothing happens
  =/  here  (cards w [%moved 'a1' 'z1'])
  =/  w1  (do w [%items ~ ~['z1']])
  =/  s  (sav (do w1 [%moved 'a1' 'z1']) fed)
  ;:  weld
    (ok %nothing =(~ here))
    (ok %same =(o (sav (do w [%moved 'a1' 'z1']) fed)))
    (ok %same-id =(~ (cards w1 [%moved 'q1' 'q1'])))
    (ok %own-edit =(`'Own' title:(~(got by edits.s) 'z1')))
    (ok %own-place &(=((sy ~[(fr 'a1')]) items:(~(got by folders.s) f1)) =((sy ~[(fr 'z1')]) items:(~(got by folders.s) f2))))
    ::  somebody has a grant of the new one, so nobody gets it by a guess
    (ok %own-grants =((sy ~[(fr 'a1')]) items.limits:(~(got by profiles.s) 'kid')))
    (ok %own-history =((~(get by watched.o) ['owner' (fr 'z1')]) (~(get by watched.s) ['owner' (fr 'z1')])))
    (ok %once-in-a-list =(~[(fr 'z1')] items:(~(got by (~(got by lists.s) 'owner')) 'p1')))
    (no %bad-id w1 [%moved 'a1' '../x'])
  ==
::  each profile whose list or whose later changed is told, and no other. A
::  list with nothing else in it moves as well.
::
++  test-moved-tells-whose-list-changed
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  (kid wide)  [%profile 'two' ['Two' '#112233' %.n wide]]
        [%later 'kid' (fr 'a1') %.y]
        [%playlist 'two' 'p1' ['P' ~[(fr 'a1')] t0]]
        [%later 'owner' (fr 'b1') %.y]
    ==
  =/  us  (ups-c (cards w [%moved 'a1' 'z1']))
  =/  s  (sav (do w [%moved 'a1' 'z1']) fed)
  ;:  weld
    (ok %kid ?=(^ (find ~[`update:sur`[%lists 'kid']] us)))
    (ok %two ?=(^ (find ~[`update:sur`[%lists 'two']] us)))
    (ok %not-owner ?=(~ (find ~[`update:sur`[%lists 'owner']] us)))
    (ok %later =(~[(fr 'z1')] (~(got by later.s) 'kid')))
    (ok %list =(~[(fr 'z1')] items:(~(got by (~(got by lists.s) 'two')) 'p1')))
  ==
::
::  scries
::
++  test-may-of-nobody
  =/  w  (do base (kid wide))
  ;:  weld
    (ok %kid ?=(^ (peek w fed fed /x/may/kid/'~fed'/a1/play)))
    (ok %nobody ?=(~ (peek w fed fed /x/may/nobody/'~fed'/a1/play)))
  ==
++  test-access-scry
  =/  g=group:sur  (grp ~['kid'] ~[pel])
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  [%folder f1 'Up' ~]  [%folder f2 'In' `f1]  [%folder-items f2 ~[(fr 'b1')] ~]
        (kid lim)  [%group g1 g(folders (sy ~[f1]), age `7, block (sy ~['x']))]
    ==
  =/  want=limits:sur  lim
  =.  want  want(age `7, block (sy ~['x']), items (sy ~[(fr 'b1')]))
  =/  t
    '{"folders":{"aaaaaaaaaaa1":{"name":"Up","parent":null,"items":[]},"aaaaaaaaaaa2":{"name":"In","parent":"aaaaaaaaaaa1","items":["~fed:b1"]}},"groups":{"ggggggggggg1":{"name":"Kids","pids":["kid"],"ships":["~pel"],"libs":[],"folders":["aaaaaaaaaaa1"],"age":7,"unrated":true,"block":["x"]}}}'
  =/  j  (jsn w fed /x/access)
  ?>  ?=([%o *] j)
  =/  k  (need (de:json:html t))
  ?>  ?=([%o *] k)
  =/  who  |=([a=@t b=@t] =/(o (~(got by p.j) a) ?>(?=([%o *] o) (~(get by p.o) b))))
  =/  l-t
    '{"libs":null,"items":["~fed:b1"],"age":7,"unrated":false,"allow":[],"block":["x"],"downloads":true,"height":null,"streams":null,"until":null,"folders":[]}'
  ;:  weld
    (ok %folders =((~(got by p.j) 'folders') (~(got by p.k) 'folders')))
    (ok %groups =((~(got by p.j) 'groups') (~(got by p.k) 'groups')))
    (ok %kid =((who 'profiles' 'kid') (de:json:html l-t)))
    (ok %pel =((who 'ships' '~pel') (de:json:html l-t)))
    (ok %four-keys =(4 ~(wyt by p.j)))
    (ok %foreign ?=(~ (peek w fed pel /x/access)))
  ==
++  rows-for
  |=  [w=world p=@ta]
  ^-  (map @t json)
  =/  j  (jsn w fed /x/folders-for/[p])
  ?>  ?=([%a *] j)
  %-  ~(gas by *(map @t json))
  %+  turn  p.j
  |=  x=json
  ?>  ?=([%o *] x)
  =/  k  (~(got by p.x) 'fid')
  ?>(?=([%s *] k) [p.k x])
++  test-folders-for-scry
  =/  g=group:sur  (grp ~['kid'] ~)
  =/  w
    %+  dos  base
    ^-  (list action:sur)
    :~  [%folder f1 'Up' ~]  [%folder f2 'In' `f1]  [%folder f3 'Other' ~]
        [%folder-items f1 ~[(fr 'b1')] ~]
        [%folder-items f2 ~[(fr 'a1') (fr 'b1')] ~]  [%folder-items f3 ~[(fr 'a1')] ~]
        ::  every library, and an age that hides b1
        (kid lim)
    ==
  =/  w1  (do w (kid =/(l=limits:sur lim l(folders (sy ~[f2])))))
  =/  w2  (do w [%group g1 g(folders (sy ~[f1]))])
  =/  row  |=(t=@t (de:json:html t))
  ;:  weld
    ::  it may play what is in them, and hears of no folder
    (ok %sees-a1 =((sy ~['~fed:a1']) (sees w 'kid')))
    (ok %none =(~ (rows-for w 'kid')))
    (ok %own =((my ~[[f2 (need (row '{"fid":"aaaaaaaaaaa2","name":"In","parent":null,"refs":["~fed:a1"]}'))]]) (rows-for w1 'kid')))
    ::  by its group. The one above holds nothing that it may see
    %+  ok  %by-group
    .=  (rows-for w2 'kid')
    %-  my
    :~  [f1 (need (row '{"fid":"aaaaaaaaaaa1","name":"Up","parent":null,"refs":[]}'))]
        [f2 (need (row '{"fid":"aaaaaaaaaaa2","name":"In","parent":"aaaaaaaaaaa1","refs":["~fed:a1"]}'))]
    ==
    (ok %owner =((sy ~[f1 f2 f3]) ~(key by (rows-for w 'owner'))))
    (ok %nobody ?=(~ (peek w fed fed /x/folders-for/nobody)))
    (ok %foreign ?=(~ (peek w fed pel /x/folders-for/kid)))
  ==
++  test-item-scry
  =/  w  (do base [%edit 'a1' to-r (sy ~['rating'])])
  =/  get
    |=  [i=@ta a=@t b=@t]
    =/  j  (jsn w fed /x/item/[i])
    ?>  ?=([%o *] j)
    =/  o  (~(got by p.j) a)
    ?>(?=([%o *] o) (~(got by p.o) b))
  ;:  weld
    (ok %as-scanned =(s+'PG' (get 'a1' 'scanned' 'rating')))
    (ok %edit =(s+'R' (get 'a1' 'edit' 'rating')))
    (ok %no-edit =(~ (get 'b1' 'edit' 'rating')))
    (ok %unknown ?=(~ (peek w fed fed /x/item/zz)))
    (ok %foreign ?=(~ (peek w fed pel /x/item/a1)))
  ==
--
