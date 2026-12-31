::  tests for lib/kinora-policy: ratings, inheritance, every rule on both
::  sides of its boundary, shares, expiry, and a property check of
::  +visible and +for-shelf against a slow oracle built from +chain.
::
/-  *kinora
/+  *test, *kinora-policy
|%
++  me   ~zod
++  now  ~2026.6.1
::  helpers
::
++  mk
  |=  [id=@t par=(unit @t) k=kind rat=(unit @t) labs=(list @t)]
  ^-  item
  [id 'a' k par ~ id id ~ rat (sy labs) ~ ~ ~ '' '' '' '' 0 0 ~2026.1.1 ~]
++  cat
  |=  l=(list item)
  ^-  (map iid item)
  (~(gas by *(map iid item)) (turn l |=(i=item [iid.i i])))
::  a show with a season and two episodes, and movies of every kind
::
++  world
  ^-  (map iid item)
  =/  mb=item  (mk 'm-b' ~ %movie `'G' ~)
  =.  lid.mb  'b'
  %-  cat
  :~  (mk 'show' ~ %show `'TV-MA' ~['gore'])
      (mk 'season' `'show' %season ~ ~['dark'])
      (mk 'ep1' `'season' %episode ~ ~)
      (mk 'ep2' `'season' %episode `'TV-14' ~)
      (mk 'kids' ~ %show `'TV-Y' ~)
      (mk 'kidep' `'kids' %episode ~ ~)
      (mk 'm-g' ~ %movie `'G' ~)
      (mk 'm-pg' ~ %movie `'PG' ~)
      (mk 'm-r' ~ %movie `'R' ~['gore'])
      (mk 'm-nr' ~ %movie `'NR' ~)
      (mk 'm-none' ~ %movie ~ ~)
      mb
  ==
::  rows: [name limits id what want]
::
++  rows
  |=  [l=(list [@t limits iid ?(%play %load) (unit reason)])]
  ^-  tang
  %-  zing
  %+  turn  l
  |=  [n=@t lim=limits id=iid w=?(%play %load) want=(unit reason)]
  (category (trip n) (expect-eq !>(want) !>((judge lim me id world now w))))
::
++  ages-ok
  |=  l=(list [@t @ud])
  ^-  tang
  %-  zing
  %+  turn  l
  |=  [c=@t n=@ud]
  (category (trip c) (expect-eq !>(`(unit @ud)``n) !>((age-of c))))
::
++  ages-no
  |=  l=(list @t)
  ^-  tang
  %-  zing
  %+  turn  l
  |=  c=@t
  (category (trip c) (expect-eq !>(`(unit @ud)`~) !>((age-of c))))
::
++  test-age-us
  %-  ages-ok
  :~  ['G' 0]  ['PG' 10]  ['PG-13' 13]  ['R' 17]  ['NC-17' 18]  ['X' 18]
      ['TV-Y' 0]  ['TV-Y7' 7]  ['TV-Y7-FV' 7]  ['TV-G' 0]  ['TV-PG' 10]
      ['TV-14' 14]  ['TV-MA' 17]  ['tv14' 14]  ['TV MA' 17]
  ==
::
++  test-age-europe
  %-  ages-ok
  :~  ['U' 0]  ['12A' 12]  ['15' 15]  ['18' 18]  ['R18' 18]  ['12' 12]
      ['0' 0]  ['6' 6]  ['16' 16]  ['FSK 0' 0]  ['FSK 6' 6]  ['FSK 12' 12]
      ['FSK16' 16]  ['FSK-18' 18]  ['fsk ab 12' 12]  ['ab 16' 16]
      ['-10' 10]  ['-12' 12]  ['-16' 16]  ['-18' 18]  ['TP' 0]
      ['Tous publics' 0]  ['+7' 7]  ['AL' 0]  ['9' 9]  ['14' 14]
      ['Btl' 0]  ['11' 11]  ['K12' 12]  ['K18' 18]  ['15A' 15]
  ==
::
++  test-age-prefixes-and-conflicts
  %-  ages-ok
  :~  ['pg-13' 13]  ['  PG-13  ' 13]  ['Rated PG-13' 13]  ['rated r' 17]
      ['US:PG-13' 13]  ['us:TV-14' 14]  ['gb:15' 15]  ['de:12' 12]
      ['DE:FSK 16' 16]  ['Germany:FSK 12' 12]
      ['PG-13 / R' 17]  ['de:12, us:PG' 12]  ['TV-14 | 12A' 14]
      ['12 / 0' 12]  ['nz:PG' 10]  [(rap 3 'PG' 9 ~) 10]
      ['abcdefghijklmnopqrstuvwx:PG' 10]
  ==
::
++  test-age-unknown
  %-  ages-no
  :~  'NR'  'Unrated'  'Not Rated'  ''  '   '  'bogus'  'PG-14'  'TV-'
      'A'  'S'  '13'  '17'  '21'  '5'  'FSK'  'Rated'  'x:'  ':12'
      'PG-13 / bogus'  'NR / R'  '/'  'us:'  'a country with a very long name:PG'
      '06'  'TV-MA-X'  'N/A'  '1:PG'  '{:PG'
      'abcdefghijklmnopqrstuvwxy:PG'
  ==
::
++  test-edit-and-inherit-parts
  ^-  tang
  =/  i  (mk 'x' ~ %movie `'R' ~['a'])
  =/  e=edit  [`'T' `'t' `1.999 `'G' `(sy ~['b']) `'s' `~['g'] `~['c'] ~ ~ ~ ~ ~ ~ ~]
  =/  j  (effective i `e)
  ;:  weld
    (expect-eq !>(i) !>((effective i ~)))
    (expect-eq !>(i) !>((effective i `*edit)))
    (expect-eq !>([`'G' ~['b'] 'T' 't' `1.999 's' ~['g'] ~['c']]) !>([rating.j ~(tap in labels.j) title.j sort.j year.j summary.j genres.j collections.j]))
    (expect-eq !>(`(set @t)`~) !>(labels:(effective i `[~ ~ ~ ~ `~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~])))
  ==
::
++  test-chain
  ^-  tang
  =/  w=(map iid item)
    (cat ~[(mk 'a' ~ %show ~ ~) (mk 'b' `'a' %season ~ ~) (mk 'c' `'b' %episode ~ ~) (mk 'x' `'nope' %episode ~ ~) (mk 'p' `'q' %show ~ ~) (mk 'q' `'p' %show ~ ~) (mk 's' `'s' %show ~ ~)])
  ;:  weld
    (expect-eq !>(`(list @t)`~['c' 'b' 'a']) !>((turn (chain 'c' w) |=(i=item iid.i))))
    (expect-eq !>(`(list @t)`~['a']) !>((turn (chain 'a' w) |=(i=item iid.i))))
    (expect-eq !>(`(list item)`~) !>((chain 'x' w)))
    (expect-eq !>(`(list item)`~) !>((chain 'none' w)))
    (expect-eq !>(`(list item)`~) !>((chain 'p' w)))
    (expect-eq !>(`(list item)`~) !>((chain 's' w)))
  ==
::
++  test-rating-labels-in
  ^-  tang
  =/  l=(list item)
    ~[(mk 'e' ~ %episode ~ ~['x']) (mk 's' ~ %season `'NR' ~['y']) (mk 'h' ~ %show `'TV-14' ~['x' 'z']) (mk 'r' ~ %show `'R' ~)]
  ;:  weld
    ::  NR stays beside what it inherits, and a known one replaces all
    (expect-eq !>(`(unit @t)``'TV-14 / NR') !>((rating-in l)))
    (expect-eq !>(`(unit @t)``'NR') !>((rating-in ~[(mk 'e' ~ %episode `'NR' ~)])))
    (expect-eq !>(`(unit @t)``'G') !>((rating-in [(mk 'e' ~ %episode `'G' ~) l])))
    (expect-eq !>(`(unit @t)`~) !>((rating-in ~)))
    (expect-eq !>(`(set @t)`(sy ~['x' 'y' 'z'])) !>((labels-in l)))
    (expect-eq !>(`(set @t)`~) !>((labels-in ~)))
  ==
::  "not rated" under a rated show: never milder than either
::
++  test-not-rated-under-rated
  ^-  tang
  =/  w=(map iid item)
    (cat ~[(mk 'g' ~ %show `'G' ~) (mk 'gnr' `'g' %episode `'NR' ~) (mk 'ma' ~ %show `'TV-MA' ~) (mk 'manr' `'ma' %episode `'NR' ~) (mk 'mag' `'ma' %episode `'G' ~) (mk 'mix' ~ %movie `'NR / PG' ~)])
  =/  l=limits  no-limits
  =.  age.l  `13
  =/  no  l(unrated %.n)
  =/  one=limits  l(age ~, libs `~, items (sy ~[[me 'manr']]))
  =/  see  |=([l=limits id=iid] (judge l me id w now %play))
  ;:  weld
    (expect-eq !>(`(unit reason)``%unrated) !>((see no 'gnr')))
    (expect-eq !>(`(unit reason)`~) !>((see l 'gnr')))
    (expect-eq !>(`(unit reason)``%rating) !>((see l 'manr')))
    (expect-eq !>(`(unit reason)``%rating) !>((see no 'manr')))
    (expect-eq !>(`(unit reason)`~) !>((see no 'mag')))
    (expect-eq !>(`(unit reason)`~) !>((see l(age `17) 'manr')))
    ::  one rating that says both: unrated, and at least PG
    (expect-eq !>(`(unit reason)``%unrated) !>((see no 'mix')))
    (expect-eq !>(`(unit reason)``%rating) !>((see l(age `9) 'mix')))
    (expect-eq !>(`(unit reason)`~) !>((see l(age `10) 'mix')))
    ::  its show is hidden, and the friend's own limits still see both
    %+  expect-eq  !>(`(unit @t)``'TV-MA / NR')
    !>(rating:(~(got by (for-shelf one me w now)) 'manr'))
  ==
::
++  test-public
  ^-  tang
  =/  all=(list reason)
    ~[%library %rating %unrated %label %expired %missing %streams %downloads %revoked %offline %busy %stopped %error]
  =/  hid=(list reason)  ~[%library %rating %unrated %label %expired]
  %-  zing
  %+  turn  all
  |=  r=reason
  (category (trip r) (expect-eq !>(?:((lien hid |=(x=reason =(x r))) %missing r)) !>((public r))))
::
++  test-no-limits-and-nothing
  ^-  tang
  =/  n  nothing
  =/  l  no-limits
  =/  every  ~(key by world)
  ;:  weld
    (expect-eq !>(every) !>((visible no-limits me world now)))
    (expect-eq !>(world) !>((for-shelf no-limits me world now)))
    (expect-eq !>([%.y %.y]) !>([unrated.l downloads.l]))
    (expect-eq !>(`(set iid)`~) !>((visible nothing me world now)))
    (expect-eq !>(`(unit (set lref))`[~ ~]) !>(libs.n))
    ::  nothing plus one item
    (expect-eq !>((sy ~['m-g'])) !>((visible n(items (sy ~[[me 'm-g']])) me world now)))
  ==
::  each rule, both sides of its boundary
::
++  test-rules
  ^-  tang
  =/  n=limits  no-limits
  %-  rows
  :~  ['missing item' n 'nope' %play `%missing]
      ['present' n 'm-g' %play ~]
      ::  until: exact time is expired, one tick before is not
      ['until after' n(until `(add now 1)) 'm-g' %play ~]
      ['until exact' n(until `now) 'm-g' %play `%expired]
      ['until past' n(until `(sub now 1)) 'm-g' %play `%expired]
      ::  libraries
      ['libs all' n 'm-g' %play ~]
      ['libs has' n(libs `(sy ~[[me 'a']])) 'm-g' %play ~]
      ['libs other' n(libs `(sy ~[[me 'b']])) 'm-g' %play `%library]
      ['libs other ship' n(libs `(sy ~[[~nec 'a']])) 'm-g' %play `%library]
      ['libs none' n(libs `~) 'm-g' %play `%library]
      ['libs b item' n(libs `(sy ~[[me 'b']])) 'm-b' %play ~]
      ['item listed' n(libs `~, items (sy ~[[me 'm-g']])) 'm-g' %play ~]
      ['item listed, other' n(libs `~, items (sy ~[[me 'm-g']])) 'm-pg' %play `%library]
      ['item other ship' n(libs `~, items (sy ~[[~nec 'm-g']])) 'm-g' %play `%library]
      ::  labels
      ['block hit' n(block (sy ~['gore'])) 'm-r' %play `%label]
      ['block, other case' n(block (sy ~['GoRe'])) 'm-r' %play `%label]
      ['allow, other case' n(allow (sy ~['GoRe'])) 'm-r' %play ~]
      ['block miss' n(block (sy ~['gore'])) 'm-g' %play ~]
      ['allow hit' n(allow (sy ~['gore'])) 'm-r' %play ~]
      ['allow miss' n(allow (sy ~['gore'])) 'm-g' %play `%label]
      ['allow one of' n(allow (sy ~['gore' 'x'])) 'm-r' %play ~]
      ['block beats allow' n(allow (sy ~['gore']), block (sy ~['gore'])) 'm-r' %play `%label]
      ::  rating: 10 is the age of PG
      ['age equal' n(age `10) 'm-pg' %play ~]
      ['age over' n(age `9) 'm-pg' %play `%rating]
      ['age under' n(age `11) 'm-pg' %play ~]
      ['age 0 G' n(age `0) 'm-g' %play ~]
      ['age 0 PG' n(age `0) 'm-pg' %play `%rating]
      ['age 17 R' n(age `17) 'm-r' %play ~]
      ['age 16 R' n(age `16) 'm-r' %play `%rating]
      ['no age limit, NR' n 'm-nr' %play ~]
      ['unrated NR allowed' n(age `18, unrated %.y) 'm-nr' %play ~]
      ['unrated NR refused' n(age `18, unrated %.n) 'm-nr' %play `%unrated]
      ['unrated none allowed' n(age `18, unrated %.y) 'm-none' %play ~]
      ['unrated none refused' n(age `18, unrated %.n) 'm-none' %play `%unrated]
      ['unrated flag, rated item' n(age `18, unrated %.n) 'm-r' %play ~]
      ::  downloads
      ['load allowed' n 'm-g' %load ~]
      ['load refused' n(downloads %.n) 'm-g' %load `%downloads]
      ['play without downloads' n(downloads %.n) 'm-g' %play ~]
      ::  order: until, library, label, rating, downloads
      ['expired beats library' n(until `now, libs `~) 'm-g' %play `%expired]
      ['library beats label' n(libs `~, block (sy ~['gore'])) 'm-r' %play `%library]
      ['label beats rating' n(age `1, block (sy ~['gore'])) 'm-r' %play `%label]
      ['rating beats downloads' n(age `1, downloads %.n) 'm-r' %load `%rating]
      ['missing beats expired' n(until `now) 'nope' %load `%missing]
  ==
::  a season's rules come from its show
::
++  test-inheritance
  ^-  tang
  =/  n=limits  no-limits
  %-  rows
  :~  ['episode inherits show rating' n(age `16) 'ep1' %play `%rating]
      ['episode at show rating' n(age `17) 'ep1' %play ~]
      ['nearest rating wins' n(age `14) 'ep2' %play ~]
      ['nearest rating wins, over' n(age `13) 'ep2' %play `%rating]
      ['season inherits' n(age `16) 'season' %play `%rating]
      ['show itself' n(age `17) 'show' %play ~]
      ['kid episode' n(age `0) 'kidep' %play ~]
      ['labels from show' n(block (sy ~['gore'])) 'ep1' %play `%label]
      ['labels from season' n(block (sy ~['dark'])) 'ep1' %play `%label]
      ['season label not on show' n(block (sy ~['dark'])) 'show' %play ~]
      ['allow label from show' n(allow (sy ~['gore'])) 'ep1' %play ~]
      ['allow label other show' n(allow (sy ~['gore'])) 'kidep' %play `%label]
      ['library is own' n(libs `(sy ~[[me 'a']])) 'ep1' %play ~]
      ::  one item of a show covers its descendants only
      ['show share covers episode' n(libs `~, items (sy ~[[me 'show']])) 'ep1' %play ~]
      ['show share covers season' n(libs `~, items (sy ~[[me 'show']])) 'season' %play ~]
      ['show share, other show' n(libs `~, items (sy ~[[me 'show']])) 'kidep' %play `%library]
      ['season share covers episode' n(libs `~, items (sy ~[[me 'season']])) 'ep2' %play ~]
      ['season share not show' n(libs `~, items (sy ~[[me 'season']])) 'show' %play `%library]
      ['episode share alone' n(libs `~, items (sy ~[[me 'ep1']])) 'ep1' %play ~]
      ['episode share not sibling' n(libs `~, items (sy ~[[me 'ep1']])) 'ep2' %play `%library]
      ['episode share not season' n(libs `~, items (sy ~[[me 'ep1']])) 'season' %play `%library]
      ['single episode still rated' n(libs `~, items (sy ~[[me 'ep1']]), age `10) 'ep1' %play `%rating]
      ['single episode still labelled' n(libs `~, items (sy ~[[me 'ep1']]), block (sy ~['gore'])) 'ep1' %play `%label]
  ==
::
++  test-broken-chains
  ^-  tang
  =/  w=(map iid item)
    (cat ~[(mk 'ok' ~ %show `'G' ~) (mk 'orph' `'gone' %episode `'G' ~) (mk 'p' `'q' %show `'G' ~) (mk 'q' `'p' %show `'G' ~) (mk 's' `'s' %show `'G' ~) (mk 'kid' `'orph' %episode `'G' ~)])
  =/  n=limits  no-limits
  ;:  weld
    (expect-eq !>(`(unit reason)``%missing) !>((judge n me 'orph' w now %play)))
    (expect-eq !>(`(unit reason)``%missing) !>((judge n me 'kid' w now %play)))
    (expect-eq !>(`(unit reason)``%missing) !>((judge n me 'p' w now %play)))
    (expect-eq !>(`(unit reason)``%missing) !>((judge n me 's' w now %play)))
    (expect-eq !>(`(unit reason)`~) !>((judge n me 'ok' w now %play)))
    (expect-eq !>((sy ~['ok'])) !>((visible n me w now)))
    (expect-eq !>(`(set iid)`(sy ~['ok'])) !>(~(key by (for-shelf n me w now))))
  ==
::
++  test-deep-chain
  ^-  tang
  =/  top=@ud  5.000
  =/  w=(map iid item)  (chain-of top)
  =/  n=limits  no-limits
  =/  deep  (crip "d{(a-co:co top)}")
  ;:  weld
    (expect-eq !>(`(unit reason)`~) !>((judge n me deep w now %play)))
    (expect-eq !>(`(unit reason)``%rating) !>((judge n(age `16) me deep w now %play)))
    (expect-eq !>(+(top)) !>(~(wyt in (visible n me w now))))
    (expect-eq !>(0) !>(~(wyt in (visible n(age `16) me w now))))
    (expect-eq !>(+(top)) !>(~(wyt by (for-shelf n me w now))))
    ::  a loop at the far end hides everything below it
    (expect-eq !>(0) !>(~(wyt in (visible n me (~(put by w) 'd0' (mk 'd0' `deep %show `'G' ~)) now))))
  ==
::  a friend's chain of unknown ratings may not grow without end
::
++  test-deep-chain-of-unknown
  ^-  tang
  =/  top=@ud  5.000
  =/  w=(map iid item)
    (~(run by (chain-of top)) |=(i=item i(rating ?~(parent.i `'PG' `'NR'))))
  =/  n=limits  no-limits
  =/  deep  (crip "d{(a-co:co top)}")
  =/  got  (for-shelf n me w now)
  ;:  weld
    (expect-eq !>(%.y) !>((levy ~(val by got) |=(i=item (lte (met 3 (fall rating.i '')) 256)))))
    ::  allowed where unrated is, but not under a lower age
    (expect-eq !>(`(unit reason)`~) !>((judge n(age `18) me deep w now %play)))
    (expect-eq !>(`(unit reason)``%rating) !>((judge n(age `17) me deep w now %play)))
    (expect-eq !>(`(unit reason)``%unrated) !>((judge n(age `18, unrated %.n) me deep w now %play)))
    ::  a short chain keeps its parent's age
    (expect-eq !>(`(unit reason)`~) !>((judge n(age `10) me 'd3' w now %play)))
  ==
::  the longest pair that is still kept as it is, and one byte more
::
++  test-join-limit
  ^-  tang
  =/  i=item  (mk 'a' ~ %movie `'NR' ~)
  =/  up  |=(n=@ud `(unit @t)``(crip (reap n 'x')))
  ;:  weld
    (expect-eq !>(`(unit @t)``(rap 3 (need (up 254)) ' / NR' ~)) !>((join (up 254) i)))
    (expect-eq !>(`(unit @t)``'NR / 18') !>((join (up 255) i)))
  ==
::  d0 is the root, d1 its child and so on
::
++  chain-of
  |=  top=@ud
  ^-  (map iid item)
  =|  m=(map iid item)
  =/  k=@ud  0
  |-  ^-  (map iid item)
  ?:  (gth k top)  m
  =/  id  (crip "d{(a-co:co k)}")
  =/  par=(unit @t)  ?:(=(0 k) ~ `(crip "d{(a-co:co (dec k))}"))
  $(k +(k), m (~(put by m) id (mk id par %episode ?:(=(0 k) `'TV-MA' ~) ~)))
::  shelves
::
++  test-for-shelf
  ^-  tang
  =/  n=limits  no-limits
  ::  an episode shared alone loses its parent and keeps what it inherited
  =/  only=limits  n(libs `~, items (sy ~[[me 'ep1']]))
  =/  shelf  (for-shelf only me world now)
  =/  e1  (~(got by shelf) 'ep1')
  ::  a whole show keeps the tree
  =/  tree  (for-shelf n(libs `~, items (sy ~[[me 'show']])) me world now)
  ;:  weld
    (expect-eq !>((sy ~['ep1'])) !>(~(key by shelf)))
    (expect-eq !>(*(unit iid)) !>(parent.e1))
    (expect-eq !>(`(unit @t)``'TV-MA') !>(rating.e1))
    (expect-eq !>(`(set @t)`(sy ~['gore' 'dark'])) !>(labels.e1))
    (expect-eq !>((sy ~['show' 'season' 'ep1' 'ep2'])) !>(~(key by tree)))
    (expect-eq !>(`(unit iid)``'season') !>(parent:(~(got by tree) 'ep1')))
    (expect-eq !>(`(unit @t)``'TV-MA') !>(rating:(~(got by tree) 'show')))
    ::  the friend's own age limit still holds for the episode
    (expect-eq !>(`(set iid)`~) !>((visible n(age `16) me shelf now)))
    (expect-eq !>(`(set iid)`(sy ~['ep1'])) !>((visible n(age `17) me shelf now)))
    (expect-eq !>(`(set iid)`~) !>((visible n(block (sy ~['dark'])) me shelf now)))
    ::  an item's own known rating beats the inherited one
    (expect-eq !>(`(unit @t)``'TV-14') !>(rating:(~(got by (for-shelf n(libs `~, items (sy ~[[me 'ep2']])) me world now)) 'ep2')))
    ::  an unknown rating is kept beside the inherited known one
    (expect-eq !>(`(unit @t)``'TV-MA / NR') !>(rating:(~(got by (for-shelf n(libs `~, items (sy ~[[me 'ep2']])) me (~(put by world) 'ep2' (mk 'ep2' `'season' %episode `'NR' ~)) now)) 'ep2')))
    (expect-eq !>(`(map iid item)`~) !>((for-shelf n(until `now) me world now)))
  ==
::  +near: from the item up to the first rating that is known, the ages of
::  the known parts, and whether anything on the way said it had none
::
++  near
  |=  c=(list item)
  ^-  [ages=(list @ud) odd=? any=?]
  =|  out=[ages=(list @ud) odd=? any=?]
  =.  odd.out  %.n
  =.  any.out  %.n
  |-  ^-  [ages=(list @ud) odd=? any=?]
  ?~  c  out
  ?~  rating.i.c  $(c t.c)
  =/  a  (age-of u.rating.i.c)
  ?^  a  out(ages [u.a ages.out], any %.y)
  $(c t.c, odd.out %.y, any.out %.y)
::  the oracle is built from +chain, +near and +labels-in, and none
::  of the memo walking
::
++  oracle
  |=  [lim=limits id=iid items=(map iid item) w=?(%play %load)]
  ^-  (unit reason)
  =/  c  (chain id items)
  ?:  =(~ c)  `%missing
  =/  top=item  (snag 0 c)
  =/  labs  (labels-in c)
  =/  rat  (near c)
  =/  cover  (lien c |=(i=item (~(has in items.lim) [me iid.i])))
  ?:  &(!=(~ until.lim) (gte now (need until.lim)))  `%expired
  ?:  ?&  !=(~ libs.lim)
          !cover
          !(~(has in (need libs.lim)) [me lid.top])
      ==
    `%library
  ?:  &(!=(~ allow.lim) =(~ (~(int in allow.lim) labs)))  `%label
  ?:  !=(~ (~(int in block.lim) labs))  `%label
  ?:  &(!=(~ age.lim) (lien ages.rat |=(a=@ud (gth a (need age.lim)))))  `%rating
  ?:  &(!=(~ age.lim) !unrated.lim |(odd.rat !any.rat))  `%unrated
  ?:  &(?=(%load w) !downloads.lim)  `%downloads
  ~
::
++  test-property
  ^-  tang
  =/  seed=@ud  1
  =|  out=tang
  |-  ^-  tang
  ?:  =(seed 80)  out
  =/  [lim=limits items=(map iid item)]  (gen seed)
  =/  vis  (visible lim me items now)
  =/  shelf  (for-shelf lim me items now)
  =/  want  (sy (murn ~(tap by items) |=([k=iid *] ?~((oracle lim k items %play) `k ~))))
  =/  judged  (turn ~(tap by items) |=([k=iid *] [k (judge lim me k items now %play) (oracle lim k items %play)]))
  =/  bad  (skip judged |=([* a=(unit reason) b=(unit reason)] =(a b)))
  =/  loads  (skip ~(tap by items) |=([k=iid *] =((judge lim me k items now %load) (oracle lim k items %load))))
  =.  out
    ;:  weld
      out
      (category "seed {(a-co:co seed)} visible" (expect-eq !>(want) !>(vis)))
      (category "seed {(a-co:co seed)} judge" (expect-eq !>(`(list [@t (unit reason) (unit reason)])`~) !>(bad)))
      (category "seed {(a-co:co seed)} load" (expect-eq !>(`(list [@t item])`~) !>(loads)))
      (category "seed {(a-co:co seed)} shelf keys" (expect-eq !>(want) !>(~(key by shelf))))
    ==
  ?^  out  out
  $(seed +(seed))
::  a random catalog with gaps, loops, and a random set of limits
::
++  gen
  |=  seed=@
  ^-  [limits (map iid item)]
  =/  rng  ~(. og seed)
  =|  items=(map iid item)
  =/  total=@ud  40
  =/  k=@ud  0
  |-  ^-  [limits (map iid item)]
  ?:  =(k total)
    =^  lim  rng  (gen-limits rng total)
    [lim items]
  =^  pr  rng  (rads:rng 6)
  =^  pk  rng  (rads:rng (add total 3))
  =^  rr  rng  (rads:rng 10)
  =^  la  rng  (rads:rng 8)
  =^  lb  rng  (rads:rng 3)
  =/  par=(unit @t)
    ?:  |(=(0 k) (lth pr 2))  ~
    ?:  (lth pr 5)  `(nm (mod pk k))
    `(nm pk)
  =/  rat=(unit @t)  (snag rr `(list (unit @t))`~[~ `'G' `'PG-13' `'R' `'TV-MA' `'NR' `'' `'FSK 12' `'bogus' `'TV-Y7'])
  =/  labs=(list @t)  (snag la `(list (list @t))`~[~ ~['a'] ~['b'] ~['c'] ~['a' 'b'] ~['b' 'c'] ~ ~['a']])
  =/  i  (mk (nm k) par %episode rat labs)
  $(k +(k), items (~(put by items) (nm k) i(lid (snag lb `(list @t)`~['a' 'b' 'c']))))
::
++  nm  |=(k=@ud (crip "i{(a-co:co k)}"))
::
++  gen-limits
  |=  [rng=_og total=@ud]
  ^-  [limits _og]
  =^  a  rng  (rads:rng 4)
  =^  b  rng  (rads:rng 8)
  =^  c  rng  (rads:rng 6)
  =^  d  rng  (rads:rng 2)
  =^  e  rng  (rads:rng 3)
  =^  f  rng  (rads:rng 3)
  =^  g  rng  (rads:rng 2)
  =^  h  rng  (rads:rng 4)
  =^  r1  rng  (rads:rng total)
  =^  r2  rng  (rads:rng total)
  =^  r3  rng  (rads:rng 3)
  =/  libs=(unit (set lref))
    ?:  =(0 a)  ~
    `(sy (scag a `(list lref)`~[[me 'a'] [me 'b'] [~nec 'c'] [me 'c']]))
  =/  its=(set ref)
    ?:  =(0 b)  ~
    (sy ~[[me (nm r1)] [?:(=(1 r3) ~nec me) (nm r2)]])
  =/  age=(unit @ud)  (snag c `(list (unit @ud))`~[~ `0 `10 `13 `17 `18])
  =/  until=(unit @da)  (snag h `(list (unit @da))`~[~ `(sub now 1) `now `(add now 1)])
  :_  rng
  :*  libs  its  age  =(0 d)
      ?:(=(0 e) ~ (sy ~['a']))
      ?:(=(0 f) ~ (sy ~['b']))
      =(0 g)  ~  ~  until  ~
  ==
::  10,000 items must not take a pass over the map each
::
++  test-ten-thousand
  ^-  tang
  =/  w=(map iid item)
    =|  m=(map iid item)
    =/  k=@ud  0
    |-  ^-  (map iid item)
    ?:  =(k 10.000)  m
    =/  sh  (crip "s{(a-co:co (div k 100))}")
    =/  i  ?:  =(0 (mod k 100))
          (mk sh ~ %show `'TV-14' ~)
        (mk (nm k) `sh %episode ~ ~['x'])
    $(k +(k), m (~(put by m) iid.i i))
  =/  n=limits  no-limits
  ;:  weld
    (expect-eq !>(10.000) !>(~(wyt in (visible n me w now))))
    (expect-eq !>(10.000) !>(~(wyt by (for-shelf n me w now))))
    (expect-eq !>(9.999) !>(~(wyt in (visible n(age `14, block (sy ~['y'])) me (~(del by w) 'i1') now))))
  ==
::  the cut at a full shelf: containers before leaves, never an orphan
::
++  ladder
  ^-  (list item)
  :~  (mk 't1' `'b' %track ~ ~)
      (mk 'e1' `'ss' %episode ~ ~)
      (mk 't2' `'b' %track ~ ~)
      (mk 'b' `'a' %album ~ ~)
      (mk 'e2' `'ss' %episode ~ ~)
      (mk 'ss' `'s' %season ~ ~)
      (mk 't3' `'b' %track ~ ~)
      (mk 'm' ~ %movie ~ ~)
      (mk 'a' ~ %artist ~ ~)
      (mk 's' ~ %show ~ ~)
  ==
++  ids  |=(l=(list item) `(set iid)`(sy (turn l |=(i=item iid.i))))
++  test-shelve-keeps-containers-first
  =/  all=(set iid)  (ids ladder)
  =/  caps=(list @ud)  (gulf 0 12)
  %-  zing
  %+  turn  caps
  |=  max=@ud
  =/  got  (shelve max ladder)
  =/  kept  (ids got)
  =/  orphan
    %+  skim  got
    |=(i=item &(?=(^ parent.i) (~(has in all) u.parent.i) !(~(has in kept) u.parent.i)))
  ;:  weld
    (category "size {(a-co:co max)}" (expect-eq !>((min max 10)) !>(~(wyt in kept))))
    (category "orphans {(a-co:co max)}" (expect-eq !>(~) !>(orphan)))
    ::  a track stays only when every film, show, season, episode, artist and album did
    %+  category  "order {(a-co:co max)}"
    %+  expect-eq  !>(%.y)
    !>(|(!(~(has in kept) 't1') (levy `(list @t)`~['m' 's' 'a' 'ss' 'b' 'e1' 'e2'] ~(has in kept))))
  ==
++  test-shelve-leaves-a-small-shelf-alone
  (expect-eq !>(ladder) !>((shelve 10 ladder)))
::  a friend can send a deep chain with labels on every step. Going over all
::  inherited labels again for each item took minutes here, with the ship stuck.
::
++  test-a-deep-chain-with-labels-is-cheap
  =/  deep=(map iid item)
    %-  cat
    %+  turn  (gulf 0 1.199)
    |=  k=@ud
    =/  labs=(list @t)
      (turn (gulf 1 40) |=(j=@ud (rap 3 'x' (scot %ud k) 'y' (scot %ud j) ~)))
    %:  mk  (scot %ud k)  ?:(=(0 k) ~ `(scot %ud (dec k)))  %movie  `'G'
      ?:(=(600 k) ['Gore' labs] labs)
    ==
  =/  lim=limits  no-limits
  =.  block.lim  (sy ~['gore'])
  (expect-eq !>(600) !>(~(wyt in (visible lim me deep now))))
::
::  groups
::
++  a-lim
  ^-  limits
  :*  `(sy ~[[me 'a']])  (sy ~[[me 'm-r']])  `13  %.y  (sy ~['fine'])  (sy ~['gore'])
      %.n  `720  `2  `~2027.1.1  (sy ~['f1'])
  ==
++  a-group
  ^-  group
  ['Kids' (sy ~['kid']) (sy ~[~pel]) (sy ~[[me 'b']]) (sy ~['f2']) `10 %.y (sy ~['dark'])]
++  test-combine-table
  ^-  tang
  =/  al=limits  a-lim
  =/  g  a-group
  =/  c  (combine a-lim ~[g])
  ;:  weld
    ::  what opens adds up
    (category "libs" (expect-eq !>(`(sy ~[[me 'a'] [me 'b']])) !>(libs.c)))
    (category "every library" (expect-eq !>(`(unit (set lref))`~) !>(libs:(combine al(libs ~) ~[g]))))
    (category "no library" (expect-eq !>(`(sy ~[[me 'b']])) !>(libs:(combine al(libs `~) ~[g]))))
    (category "folders" (expect-eq !>((sy ~['f1' 'f2'])) !>(folders.c)))
    ::  what restricts takes the strictest
    (category "age" (expect-eq !>(`(unit @ud)``10) !>(age.c)))
    (category "own age is lower" (expect-eq !>(`(unit @ud)``13) !>(age:(combine a-lim ~[g(age `16)]))))
    (category "only the group has an age" (expect-eq !>(`(unit @ud)``10) !>(age:(combine al(age ~) ~[g]))))
    (category "only the person has an age" (expect-eq !>(`(unit @ud)``13) !>(age:(combine a-lim ~[g(age ~)]))))
    (category "nobody has an age" (expect-eq !>(`(unit @ud)`~) !>(age:(combine al(age ~) ~[g(age ~)]))))
    (category "block" (expect-eq !>((sy ~['gore' 'dark'])) !>(block.c)))
    ::  and the rest is the person's own
    (category "the rest" (expect-eq !>(a-lim) !>(c(libs libs:a-lim, folders folders:a-lim, age age:a-lim, block block:a-lim))))
    (category "no group" (expect-eq !>(a-lim) !>((combine a-lim ~))))
  ==
::  rows: own age, own unrated, the group's age, its unrated, and the answer
::
++  test-combine-unrated
  ^-  tang
  =/  al=limits  a-lim
  =/  ag=group  a-group
  %-  zing
  %+  turn
    ^-  (list [(unit @ud) ? (unit @ud) ? ?])
    :~  [`13 & `10 & &]  [`13 & `10 | |]  [`13 | `10 & |]  [`13 | `10 | |]
        ::  a source with no age has no say, whatever its unrated is
        [`13 & ~ | &]  [`13 | ~ & |]  [~ | `10 & &]  [~ & `10 | |]
    ==
  |=  [a=(unit @ud) u=? b=(unit @ud) v=? want=?]
  %+  category  "{<[a u b v]>}"
  (expect-eq !>(want) !>(unrated:(combine al(age a, unrated u) ~[ag(age b, unrated v)])))
++  test-combine-two-groups
  ^-  tang
  =/  al=limits  a-lim
  =/  ag=group  a-group
  =/  g=group  ag(age ~, unrated |)
  =/  h=group  ['Two' ~ ~ (sy ~[[~pel 'x']]) (sy ~['f3']) `7 | (sy ~['loud'])]
  =/  own  al(age `13, unrated &)
  =/  c  (combine own ~[g h])
  ;:  weld
    (expect-eq !>(c) !>((combine own ~[h g])))
    (expect-eq !>(`(sy ~[[me 'a'] [me 'b'] [~pel 'x']])) !>(libs.c))
    (expect-eq !>((sy ~['f1' 'f2' 'f3'])) !>(folders.c))
    (expect-eq !>((sy ~['gore' 'dark' 'loud'])) !>(block.c))
    (expect-eq !>([`(unit @ud)``7 |]) !>([age.c unrated.c]))
    ::  the first has no age, so the second decides for a person without one
    (expect-eq !>([`(unit @ud)``7 &]) !>(=/(d (combine own(age ~, unrated |) ~[g h(unrated &)]) [age.d unrated.d])))
  ==
::
::  folders
::
++  fold-er
  |=  [par=(unit fid) l=(list iid)]
  ^-  folder
  ['F' par (sy (turn l |=(i=iid `ref`[me i])))]
::  top holds mid holds low. side stands alone. a and b are on a loop, one is
::  its own parent, and lost has a parent that is not there.
::
++  tree
  ^-  (map fid folder)
  %-  my
  :~  ['top' (fold-er ~ ~['m-g'])]
      ['mid' (fold-er `'top' ~['m-pg' 'm-r'])]
      ['low' (fold-er `'mid' ~['kids'])]
      ['side' (fold-er ~ ~['m-r' 'm-nr'])]
      ['a' (fold-er `'b' ~['x1'])]
      ['b' (fold-er `'a' ~['x2'])]
      ['one' (fold-er `'one' ~['x3'])]
      ['lost' (fold-er `'gone' ~['x4'])]
  ==
::  d1 at the top, d2 in it, and so on
::
++  tower
  |=  n=@ud
  ^-  (map fid folder)
  %-  ~(gas by *(map fid folder))
  %+  turn  (gulf 1 n)
  |=  k=@ud
  :-  (scot %ud k)
  (fold-er ?:(=(1 k) ~ `(scot %ud (dec k))) ~[(rap 3 'i' (scot %ud k) ~)])
++  got
  |=  [l=(list fid) f=(map fid folder)]
  ^-  (set iid)
  =/  lim=limits  nothing
  (~(run in items:(expand lim(folders (sy l)) f)) |=(r=ref iid.r))
++  test-expand
  ^-  tang
  =/  al=limits  a-lim
  =/  e  |=([w=(list iid) l=(list fid)] (category "{<l>}" (expect-eq !>(`(set iid)`(sy w)) !>((got l tree)))))
  ;:  weld
    (e ~[%m-g %m-pg %m-r %kids] ~['top'])
    (e ~[%m-pg %m-r %kids] ~['mid'])
    (e ~[%kids] ~['low'])
    (e ~[%m-r %m-nr] ~['side'])
    (e ~[%m-r %m-nr %kids] ~['side' 'low'])
    (e ~[%x1 %x2] ~['a'])
    (e ~[%x3] ~['one'])
    (e ~[%x4] ~['lost'])
    ::  a deleted folder gives nothing, also to one that names it as parent
    (e ~ ~['gone'])
    (e ~ ~)
    ::  single titles stay, the ids go, and nothing else changes
    =/  l=limits  al(folders (sy ~['low']))
    %+  expect-eq  !>(l(folders ~, items (sy ~[[me 'm-r'] [me 'kids']])))
    !>((expand l tree))
    (expect-eq !>(al(folders ~)) !>((expand a-lim ~)))
  ==
++  test-expand-depth
  ^-  tang
  ;:  weld
    (expect-eq !>(8) !>(~(wyt in (got ~['1'] (tower 8)))))
    ::  the ninth is out of reach of the first
    (expect-eq !>(8) !>(~(wyt in (got ~['1'] (tower 9)))))
    (expect-eq !>(8) !>(~(wyt in (got ~['2'] (tower 9)))))
  ==
++  test-rooted
  ^-  tang
  =/  r  |=([w=? k=fid] (category (trip k) (expect-eq !>(w) !>((rooted k tree)))))
  ;:  weld
    (r & 'top')  (r & 'mid')  (r & 'low')
    (r | 'a')  (r | 'one')  (r | 'lost')  (r | 'gone')
    (expect-eq !>(&) !>((rooted '8' (tower 8))))
    (expect-eq !>(|) !>((rooted '9' (tower 9))))
  ==
++  test-line
  ^-  tang
  ;:  weld
    (expect-eq !>(`(list fid)`~['low' 'mid' 'top']) !>((line 'low' tree)))
    (expect-eq !>(`(list fid)`~['lost']) !>((line 'lost' tree)))
    (expect-eq !>(`(list fid)`~) !>((line 'gone' tree)))
    (expect-eq !>(`(list fid)`~['a' 'b' 'a' 'b' 'a' 'b' 'a' 'b']) !>((line 'a' tree)))
  ==
::  a folder opens the library and nothing else: each thing that refuses
::  still refuses, whichever way the folder was granted
::
++  test-a-folder-grant-opens-only-the-library
  ^-  tang
  =/  ag=group  a-group
  =/  fs=(map fid folder)
    %-  my
    :~  ['up' (fold-er ~ ~)]
        ['in' (fold-er `'up' ~['show' 'm-g' 'm-r' 'm-nr' 'm-none'])]
    ==
  =/  base=limits  nothing
  =.  base  base(unrated &, downloads |)
  =/  gone=group  ag(libs ~, folders ~, age ~, block ~)
  %-  zing
  %+  turn
    ^-  (list [limits (list group)])
    :~  [base(folders (sy ~['in'])) ~]
        [base(folders (sy ~['up'])) ~]
        [base ~[gone(folders (sy ~['up']))]]
    ==
  |=  [l=limits gs=(list group)]
  ^-  tang
  =/  why
    |=  [x=limits g=(list group) id=iid w=?(%play %load)]
    (judge (expand (combine x (weld gs g)) fs) me id world now w)
  =/  is
    |=  [n=tape want=(unit reason) x=limits g=(list group) id=iid]
    (category n (expect-eq !>(want) !>((why x g id %play))))
  ;:  weld
    (is "open" ~ l ~ 'm-r')
    (is "and what is below" ~ l ~ 'ep1')
    (is "not filed" `%library l ~ 'm-pg')
    (is "age" `%rating l(age `13) ~ 'm-r')
    (is "age, below" `%rating l(age `13) ~ 'ep1')
    (is "age of a group" `%rating l ~[gone(age `13)] 'm-r')
    (is "unrated" `%unrated l(age `13, unrated |) ~ 'm-nr')
    (is "no rating" `%unrated l(age `13, unrated |) ~ 'm-none')
    (is "unrated of a group" `%unrated l ~[gone(age `13, unrated |)] 'm-nr')
    (is "block" `%label l(block (sy ~['GORE'])) ~ 'm-r')
    (is "block, below" `%label l(block (sy ~['gore'])) ~ 'ep1')
    (is "block of a group" `%label l ~[gone(block (sy ~['Gore']))] 'm-r')
    (is "allow" `%label l(allow (sy ~['nice'])) ~ 'm-r')
    (is "expired" `%expired l(until `now) ~ 'm-r')
    (category "load" (expect-eq !>(`(unit reason)``%downloads) !>((why l ~ 'm-r' %load))))
  ==
++  rows-of
  |=  [g=(unit (set fid)) vis=(list iid) f=(map fid folder)]
  %-  ~(gas by *(map fid [(unit fid) (set iid)]))
  %+  turn  (folders-for g (sy (turn vis |=(i=iid `ref`[me i]))) f)
  |=  [k=fid n=@t p=(unit fid) l=(list ref)]
  [k p (~(gas in *(set iid)) (turn l |=(r=ref iid.r)))]
++  test-folders-for
  ^-  tang
  =/  all  ~['m-g' 'm-pg' 'm-r' 'm-nr' 'kids']
  =/  e
    |=  [n=tape g=(unit (set fid)) vis=(list iid) want=(list [fid (unit fid) (set iid)])]
    %+  category  n
    %+  expect-eq  !>((~(gas by *(map fid [(unit fid) (set iid)])) want))
    !>((rows-of g vis tree))
  ;:  weld
    ::  it sees every title, and no folder that it was not given
    (e "none granted" `~ all ~)
    (e "one" `(sy ~['side']) all ~[['side' ~ (sy ~['m-r' 'm-nr'])]])
    ::  what is above is not hinted at
    (e "the parent is hidden" `(sy ~['low']) all ~[['low' ~ (sy ~['kids'])]])
    %^  e  "the whole tree"  `(sy ~['top'])
    :-  all
    :~  ['top' ~ (sy ~['m-g'])]
        ['mid' `'top' (sy ~['m-pg' 'm-r'])]
        ['low' `'mid' (sy ~['kids'])]
    ==
    ::  only a title at the end of it is visible
    %^  e  "the way down"  `(sy ~['top'])
    :-  ~['kids']
    ~[['top' ~ ~] ['mid' `'top' ~] ['low' `'mid' (sy ~['kids'])]]
    (e "the way down stops" `(sy ~['mid']) ~['kids'] ~[['mid' ~ ~] ['low' `'mid' (sy ~['kids'])]])
    (e "nothing to see" `(sy ~['top' 'side']) ~ ~)
    (e "only the seen titles" `(sy ~['side']) ~['m-nr'] ~[['side' ~ (sy ~['m-nr'])]])
    (e "a dropped one" `(sy ~['gone']) all ~)
    ::  an owner sees them all, also the empty ones
    (expect-eq !>(~(key by tree)) !>(~(key by (rows-of ~ ~ tree))))
    (expect-eq !>([`(unit fid)``'top' `(set iid)`(sy ~['m-pg' 'm-r'])]) !>((~(got by (rows-of ~ all tree)) 'mid')))
    (expect-eq !>(`(unit fid)`~) !>(-:(~(got by (rows-of ~ all tree)) 'lost')))
  ==
::
::  edits
::
++  test-effective-new-fields
  ^-  tang
  =/  i=item  (mk 'x' ~ %movie `'R' ~['a'])
  =.  i  i(year `2.001, studio 'S', tagline 'L', aired '2001-01-01', people ~[['A' 'B' %actor]], art (my ~[['poster' 'p1'] ['thumb' 't1']]))
  =/  e=edit  *edit
  =/  j  (effective i `e(people `~[['C' '' %writer]], studio `'S2', tagline `'', aired `'2002-02-02', tags (sy ~['b']), art (my ~[['poster' 'p2'] ['backdrop' 'b2']])))
  ;:  weld
    (expect-eq !>([~[['C' '' %writer]] 'S2' '' '2002-02-02']) !>([people.j studio.j tagline.j aired.j]))
    ::  a tag is added to the scanned labels, and to labels that were edited
    (expect-eq !>(`(set @t)`(sy ~['a' 'b'])) !>(labels.j))
    (expect-eq !>(`(set @t)`(sy ~['b' 'c'])) !>(labels:(effective i `e(labels `(sy ~['c']), tags (sy ~['b'])))))
    (expect-eq !>(`(set @t)`(sy ~['b'])) !>(labels:(effective i `e(labels `~, tags (sy ~['b'])))))
    ::  one picture is replaced and the others stay
    (expect-eq !>((my ~[['poster' 'p2'] ['thumb' 't1'] ['backdrop' 'b2']])) !>(art.j))
    ::  a cleared field is empty, and only that one
    (expect-eq !>(i(year ~)) !>((effective i `e(clear (sy ~[%year])))))
    (expect-eq !>(i(rating ~)) !>((effective i `e(clear (sy ~[%rating])))))
    (expect-eq !>(i) !>((effective i `e)))
  ==
++  test-chars
  ^-  tang
  =/  n  |=([c=@t k=@ud] (rap 3 (reap k c)))
  =/  e  |=([w=? max=@ud t=@t] (expect-eq !>(w) !>((chars max t))))
  ;:  weld
    (e & 0 '')  (e | 0 'a')
    (e & 5 (n 'a' 5))  (e | 5 (n 'a' 6))
    ::  characters and not bytes: two, three and four bytes each
    (e & 5 (n 'é' 5))  (e | 5 (n 'é' 6))
    (e & 5 (n '漢' 5))  (e | 5 (n '漢' 6))
    (e & 5 (n '😀' 5))  (e | 5 (n '😀' 6))
    ::  and not a megabyte of bytes that only continue one
    (e & 5 (n `@t`0x80 20))  (e | 5 (n `@t`0x80 21))
    (expect-eq !>([| & & |]) !>([(is-label '') (is-label 'a') (is-label (n 'é' 100)) (is-label (n 'a' 101))]))
  ==
++  test-amend-keeps-what-an-old-page-leaves-out
  ^-  tang
  =/  old=edit  *edit
  =.  old
    %=  old
      title  `'Old'  people  `~[['A' '' %actor]]  studio  `'S'  tagline  `'L'
      aired  `'2001'  clear  (sy ~[%year %rating])  tags  (sy ~['t'])  art  (my ~[['poster' 'p']])
    ==
  =/  new=edit  *edit
  =/  eight  (sy ~['title' 'sort' 'year' 'rating' 'labels' 'summary' 'genres' 'collections'])
  =/  every  (~(gas in eight) ~['people' 'studio' 'tagline' 'aired' 'clear' 'tags' 'art'])
  =/  e  |=([n=tape w=edit x=edit k=(set @t)] (category n (expect-eq !>(`(unit edit)``w) !>((amend old x k)))))
  ;:  weld
    ::  an old field that was left out was always read as untouched
    (e "old page" old(title ~) new eight)
    (e "old page, new title" old(title `'New') new(title `'New') eight)
    ::  a year or a rating from an old page takes back that it was cleared
    (e "a rating" old(title ~, rating `'PG', clear (sy ~[%year])) new(rating `'PG') eight)
    (e "a year" old(title ~, year `1.999, clear (sy ~[%rating])) new(year `1.999) eight)
    ::  a new page says it all, but tags and pictures have their own pokes
    (e "new page" new(tags tags.old, art art.old) new every)
    (e "new page with its own" new(tags tags.old, art art.old) new(tags (sy ~['z']), art (my ~[['thumb' 'z']])) every)
    %^  e  "new values"
      new(people `~, studio `'', tagline `'x', aired `'', clear (sy ~[%year]), tags tags.old, art art.old)
    [new(people `~, studio `'', tagline `'x', aired `'', clear (sy ~[%year])) every]
    (e "one key" old(studio ~) new (sy ~['studio']))
    (e "no key" old new(title `'New', studio `'X') (sy ~['tags']))
  ==
::  two pages save at once: each field stays as the one that sent it has it
::
++  test-amend-one-field-at-a-time
  ^-  tang
  =/  n=edit  *edit
  =/  old=edit
    %=  n
      title  `'T'  sort  `'t'  year  `2.001  rating  `'R'  labels  `(sy ~['x'])
      summary  `'s'  genres  `~['g']  collections  `~['c']
    ==
  =/  new=edit
    %=  n
      title  `'T2'  sort  `'t2'  year  `2.002  rating  `'PG'  labels  `~
      summary  `''  genres  `~  collections  `~['c2']
    ==
  =/  e
    |=  [k=@t set=edit undone=edit]
    ;:  weld
      (category "{(trip k)} set" (expect-eq !>(`(unit edit)``set) !>((amend old new (sy ~[k])))))
      (category "{(trip k)} null" (expect-eq !>(`(unit edit)``undone) !>((amend old n (sy ~[k])))))
    ==
  ;:  weld
    (e 'title' old(title title.new) old(title ~))
    (e 'sort' old(sort sort.new) old(sort ~))
    (e 'labels' old(labels labels.new) old(labels ~))
    (e 'summary' old(summary summary.new) old(summary ~))
    (e 'genres' old(genres genres.new) old(genres ~))
    (e 'collections' old(collections collections.new) old(collections ~))
    (e 'year' old(year year.new) old(year ~))
    (e 'rating' old(rating rating.new) old(rating ~))
    ::  what is cleared holds no value, so nothing comes back when that ends
    %+  category  "clear"
    %+  expect-eq  !>(`(unit edit)``old(year ~, rating ~, clear (sy ~[%year %rating])))
    !>((amend old n(clear (sy ~[%year %rating])) (sy ~['clear'])))
  ==
::  a page that names one cleared field leaves the other as it is stored
::
++  test-amend-clear-one-field
  ^-  tang
  =/  n=edit  *edit
  =/  old=edit  n(year `2.001, rating `'R')
  =/  old-r=edit  n(rating ~, clear (sy ~[%rating]))
  =/  e  |=([name=tape w=edit o=edit x=edit k=(set @t)] (category name (expect-eq !>(`(unit edit)``w) !>((amend o x k)))))
  ;:  weld
    (e "clear the year" old(year ~, clear (sy ~[%year])) old n(clear (sy ~[%year])) (sy ~['clear-year']))
    ::  another page cleared the rating, and this one only names the year
    (e "stale page" old-r(clear (sy ~[%rating %year])) old-r(year `2.001) n(clear (sy ~[%year])) (sy ~['clear-year']))
    ::  and it brings back only what it names
    (e "take back" old-r(clear ~, rating ~) old-r n (sy ~['clear-rating']))
    (e "a whole list" old(year ~, rating ~, clear (sy ~[%year %rating])) old n(clear (sy ~[%year %rating])) (sy ~['clear']))
    (e "a new rating wins" old-r(rating `'PG', clear ~) old-r n(rating `'PG') (sy ~['rating' 'clear-rating']))
  ==
++  test-amend-refuses
  ^-  tang
  =/  n  |=([c=@t k=@ud] (rap 3 (reap k c)))
  =/  new=edit  *edit
  =/  e  |=([name=tape w=? x=edit] (category name (expect-eq !>(w) !>(?=(^ (amend *edit x (sy ~['clear' 'people' 'studio' 'tagline' 'aired'])))))))
  =/  p  |=([k=@ud x=person] new(people `(reap k x)))
  ;:  weld
    (e "nothing" & new)
    (e "year and clear" | new(year `1, clear (sy ~[%year])))
    (e "rating and clear" | new(rating `'R', clear (sy ~[%rating])))
    (e "year, and the rating cleared" & new(year `1, clear (sy ~[%rating])))
    (e "rating, and the year cleared" & new(rating `'R', clear (sy ~[%year])))
    (e "no title" | new(title `''))
    (e "a title" & new(title `'x'))
    (e "studio" & new(studio `(n 'é' 300)))
    (e "long studio" | new(studio `(n 'é' 301)))
    (e "tagline" & new(tagline `(n 'é' 300)))
    (e "long tagline" | new(tagline `(n 'é' 301)))
    (e "people" & (p 100 ['A' '' %actor]))
    (e "many people" | (p 101 ['A' '' %actor]))
    (e "director" & (p 1 ['A' '' %director]))
    (e "writer" & (p 1 ['A' '' %writer]))
    (e "artist" & (p 1 ['A' '' %artist]))
    (e "another job" | (p 1 ['A' '' %grip]))
    (e "name" & (p 1 [(n 'é' 300) (n 'é' 300) %actor]))
    (e "long name" | (p 1 [(n 'é' 301) '' %actor]))
    (e "long role" | (p 1 ['A' (n 'é' 301) %actor]))
  ==
--
