::  kinora-json: the JSON of docs/API.md, sections 1 and 2
::
::    +enjs makes what the agent sends. +dejs reads what the gateway sends
::    and crashes on anything else, so the agent only ever sees a nack.
::    Times are milliseconds since 1970, and every key is always sent.
::
/-  sur=kinora
/+  rm=kinora-room
|%
++  enjs
  |%
  ++  pairs  pairs:enjs:format
  ++  frond  frond:enjs:format
  ++  numb   numb:enjs:format
  ++  mu
    |*  [u=(unit) f=gate]
    ^-  json
    ?~(u ~ (f u.u))
  ::  a time before 1970 is 0
  ++  ms
    |=  da=@da
    ^-  json
    (numb ?:((lth da ~1970.1.1) 0 (unm:chrono:userlib da)))
  ++  strs
    |=  l=(list @t)
    ^-  json
    a+(turn l |=(t=@t `json`s+t))
  ++  ship  |=(s=@p `json`s+(scot %p s))
  ++  ref   |=(r=ref:sur `json`s+(rap 3 (scot %p ship.r) ':' iid.r ~))
  ++  lref  |=(r=lref:sur `json`s+(rap 3 (scot %p ship.r) ':' lid.r ~))
  ++  reason  |=(r=reason:sur `json`s+r)
  ++  library
    |=  l=library:sur
    ^-  json
    (pairs ~[['name' s+name.l] ['kind' s+kind.l]])
  ++  libs
    |=  m=(map lid:sur library:sur)
    ^-  json
    o+(~(run by m) library)
  ++  person
    |=  p=person:sur
    ^-  json
    (pairs ~[['name' s+name.p] ['role' s+role.p] ['job' s+job.p]])
  ++  item
    |=  i=item:sur
    ^-  json
    %-  pairs
    :~  ['id' s+iid.i]
        ['lib' s+lid.i]
        ['kind' s+kind.i]
        ['parent' (mu parent.i |=(d=iid:sur `json`s+d))]
        ['index' (mu index.i numb)]
        ['title' s+title.i]
        ['sort' s+sort.i]
        ['year' (mu year.i numb)]
        ['rating' (mu rating.i |=(t=@t `json`s+t))]
        ['labels' (strs ~(tap in labels.i))]
        ['genres' (strs genres.i)]
        ['collections' (strs collections.i)]
        ['people' a+(turn people.i person)]
        ['studio' s+studio.i]
        ['tagline' s+tagline.i]
        ['summary' s+summary.i]
        ['aired' s+aired.i]
        ['duration' (numb duration.i)]
        ['height' (numb height.i)]
        ['added' (ms added.i)]
        ['art' o+(~(run by art.i) |=(t=@t `json`s+t))]
    ==
  ++  edit
    |=  e=edit:sur
    ^-  json
    %-  pairs
    :~  ['title' (mu title.e |=(t=@t `json`s+t))]
        ['sort' (mu sort.e |=(t=@t `json`s+t))]
        ['year' (mu year.e numb)]
        ['rating' (mu rating.e |=(t=@t `json`s+t))]
        ['labels' (mu labels.e |=(s=(set @t) (strs ~(tap in s))))]
        ['summary' (mu summary.e |=(t=@t `json`s+t))]
        ['genres' (mu genres.e strs)]
        ['collections' (mu collections.e strs)]
        ['people' (mu people.e |=(l=(list person:sur) `json`a+(turn l person)))]
        ['studio' (mu studio.e |=(t=@t `json`s+t))]
        ['tagline' (mu tagline.e |=(t=@t `json`s+t))]
        ['aired' (mu aired.e |=(t=@t `json`s+t))]
        ['clear' (strs ~(tap in clear.e))]
        ['tags' (strs ~(tap in tags.e))]
        ['art' o+(~(run by art.e) |=(t=@t `json`s+t))]
    ==
  ++  limits
    |=  l=limits:sur
    ^-  json
    %-  pairs
    :~  ['libs' (mu libs.l |=(s=(set lref:sur) `json`a+(turn ~(tap in s) lref)))]
        ['items' a+(turn ~(tap in items.l) ref)]
        ['age' (mu age.l numb)]
        ['unrated' b+unrated.l]
        ['allow' (strs ~(tap in allow.l))]
        ['block' (strs ~(tap in block.l))]
        ['downloads' b+downloads.l]
        ['height' (mu height.l numb)]
        ['streams' (mu streams.l numb)]
        ['until' (mu until.l ms)]
        ['folders' (strs ~(tap in folders.l))]
    ==
  ++  folder
    |=  f=folder:sur
    ^-  json
    %-  pairs
    :~  ['name' s+name.f]
        ['parent' (mu parent.f |=(t=@t `json`s+t))]
        ['items' a+(turn ~(tap in items.f) ref)]
    ==
  ::  one row of /folders-for/<pid>
  ++  folder-row
    |=  [k=fid:sur name=@t parent=(unit fid:sur) refs=(list ref:sur)]
    ^-  json
    %-  pairs
    :~  ['fid' s+k]
        ['name' s+name]
        ['parent' (mu parent |=(t=@t `json`s+t))]
        ['refs' a+(turn refs ref)]
    ==
  ++  group
    |=  g=group:sur
    ^-  json
    %-  pairs
    :~  ['name' s+name.g]
        ['pids' (strs ~(tap in pids.g))]
        ['ships' a+(turn ~(tap in ships.g) ship)]
        ['libs' a+(turn ~(tap in libs.g) lref)]
        ['folders' (strs ~(tap in folders.g))]
        ['age' (mu age.g numb)]
        ['unrated' b+unrated.g]
        ['block' (strs ~(tap in block.g))]
    ==
  ++  profile
    |=  p=profile:sur
    ^-  json
    %-  pairs
    :~  ['name' s+name.p]
        ['color' s+color.p]
        ['owner' b+owner.p]
        ['limits' (limits limits.p)]
    ==
  ++  share
    |=  s=share:sur
    ^-  json
    %-  pairs
    :~  ['limits' (limits limits.s)]
        ['accepted' b+accepted.s]
        ['comet' b+comet.s]
        ['since' (ms since.s)]
    ==
  ++  shelf
    |=  s=shelf:sur
    ^-  json
    %-  pairs
    :~  ['state' s+state.s]
        ['libs' (libs libs.s)]
        ['items' a+(turn ~(val by items.s) item)]
        ['downloads' b+downloads.s]
        ['height' (mu height.s numb)]
        ['since' (ms since.s)]
        ['rev' (numb rev.s)]
    ==
  ++  watch
    |=  w=watch:sur
    ^-  json
    %-  pairs
    :~  ['pos' (numb pos.w)]
        ['duration' (numb duration.w)]
        ['done' b+done.w]
        ['plays' (numb plays.w)]
        ['at' (ms at.w)]
    ==
  ::  one row of /watch/<pid>: the watch with its ref
  ++  watch-row
    |=  [r=ref:sur w=watch:sur]
    ^-  json
    =/  j=json  (watch w)
    ?>  ?=([%o *] j)
    o+(~(put by p.j) 'ref' (ref r))
  ++  playlist
    |=  p=playlist:sur
    ^-  json
    %-  pairs
    :~  ['name' s+name.p]
        ['items' a+(turn items.p ref)]
        ['at' (ms at.p)]
    ==
  ::  one row of /streams: the map key and the stream
  ++  stream
    |=  [[s=@p d=sid:sur] t=stream:sur]
    ^-  json
    %-  pairs
    :~  ['ship' (ship s)]
        ['sid' s+d]
        ['iid' s+iid.t]
        ['what' s+what.t]
        ['since' (ms since.t)]
        ['last' (ms last.t)]
    ==
  ++  op
    |=  o=op:sur
    ^-  json
    %+  frond  -.o
    ?-  -.o
      %open   (pairs ~[['sid' s+sid.o] ['iid' s+iid.o] ['what' s+what.o] ['want' s+want.o]])
      %more   (pairs ~[['sid' s+sid.o] ['want' s+want.o]])
      %close  (pairs ~[['sid' s+sid.o]])
      %art    (pairs ~[['iids' (strs iids.o)] ['want' s+want.o]])
    ==
  ++  result
    |=  r=result:sur
    ^-  json
    ?:  ?=(%& -.r)
      (pairs ~[['ok' b+&] ['body' s+p.r]])
    (pairs ~[['ok' b+|] ['reason' (reason p.r)]])
  ++  view
    |=  v=view:sur
    ^-  json
    %-  pairs
    :~  ['host' (ship host.v)]
        ['id' s+id.v]
        ['ref' (mu ref.v ref)]
        ['by' (mu by.v |=(d=@t `json`s+d))]
        ['open' b+open.v]
        ['play' b+play.v]
        ['pos' (numb pos.v)]
        ['seats' a+(turn seats.v |=([s=@p n=@ud] (pairs ~[['ship' (ship s)] ['n' (numb n)]])))]
        ['hold' a+(turn hold.v ship)]
    ==
  ++  update
    |=  u=update:sur
    ^-  json
    ?-  -.u
        %catalog
      %+  frond  'catalog'
      %-  pairs
      :~  ['rev' (numb rev.u)]
          ['libs' (libs libs.u)]
          ['set' a+(turn set.u item)]
          ['del' (strs del.u)]
      ==
    ::
        %shelf
      (frond 'shelf' (pairs ~[['ship' (ship ship.u)] ['shelf' (mu shelf.u shelf)]]))
    ::
        %shelf-part
      %+  frond  'shelf-part'
      %-  pairs
      :~  ['ship' (ship ship.u)]
          ['rev' (numb rev.u)]
          ['libs' (libs libs.u)]
          ['set' a+(turn set.u item)]
          ['del' (strs del.u)]
      ==
    ::
      %profiles  (frond 'profiles' (pairs ~[['rev' (numb rev.u)]]))
      %access    (frond 'access' (pairs ~[['rev' (numb rev.u)]]))
      %shares    (frond 'shares' ~)
    ::
        %watch
      %+  frond  'watch'
      (pairs ~[['pid' s+pid.u] ['ref' (ref ref.u)] ['watch' (mu watch.u watch)]])
    ::
      %lists   (frond 'lists' (pairs ~[['pid' s+pid.u]]))
    ::
        %serve
      %+  frond  'serve'
      %-  pairs
      :~  ['id' s+id.u]
          ['ship' (ship ship.u)]
          ['op' (op op.u)]
          ['limits' (limits limits.u)]
      ==
    ::
      %answer  (frond 'answer' (pairs ~[['id' s+id.u] ['result' (result result.u)]]))
      %revoke  (frond 'revoke' (pairs ~[['ship' (ship ship.u)] ['mine' b+mine.u]]))
      %room    (frond 'room' (view view.u))
      %room-over  (frond 'room-over' (pairs ~[['host' (ship host.u)] ['id' s+id.u]]))
    ::
        %stop
      %+  frond  'stop'
      (pairs ~[['ship' (ship ship.u)] ['sid' s+sid.u] ['why' (reason why.u)]])
    ==
  --
::
++  dejs
  |%
  ::  the biggest number that the gateway can write exactly
  ++  max-num  (dec (bex 53))
  ++  max-set  200
  ++  max-art  100
  ++  txt
    |=  j=json
    ^-  @t
    ?>(?=([%s *] j) p.j)
  ++  flag
    |=  j=json
    ^-  ?
    ?>(?=([%b *] j) p.j)
  ::  digits only, no sign, point or exponent, no leading zero
  ++  num
    |=  j=json
    ^-  @ud
    ?>  ?=([%n *] j)
    =/  t=tape  (trip p.j)
    ?>  (levy t |=(c=@ &((gte c '0') (lte c '9'))))
    ?>  ?=(^ t)
    ?>  (lte (lent t) 16)
    ?>  |(=(1 (lent t)) !=('0' i.t))
    =/  n=@ud  (rash p.j dem)
    ?>  (lte n max-num)
    n
  ++  ms
    |=  j=json
    ^-  @da
    (from-unix-ms:chrono:userlib (num j))
  ++  is-name  |=(c=@ |(&((gte c 'a') (lte c 'z')) &((gte c 'A') (lte c 'Z')) &((gte c '0') (lte c '9')) =(c '_') =(c '-')))
  ++  is-low    |=(c=@ |(&((gte c 'a') (lte c 'z')) &((gte c '0') (lte c '9'))))
  ::  pid, lid, sid, playlist id and ask id
  ++  name
    |=  j=json
    ^-  @t
    =/  t=@t  (txt j)
    ?>  &((gte (met 3 t) 1) (lte (met 3 t) 64))
    ?>  (levy (trip t) is-name)
    t
  ++  iid
    |=  j=json
    ^-  @t
    =/  t=@t  (txt j)
    ?>  &((gte (met 3 t) 8) (lte (met 3 t) 32))
    ?>  (levy (trip t) is-low)
    t
  ::  a folder or a group, spelled as the gateway makes them
  ++  fid
    |=  j=json
    ^-  @t
    =/  t=@t  (txt j)
    ?>  &(=(12 (met 3 t)) (levy (trip t) is-low))
    t
  ::  a picture's tag, which becomes a file name and part of a URL
  ++  tag
    |=  j=json
    ^-  @t
    =/  t=@t  (name j)
    ?>  (levy (trip t) is-low)
    t
  ::  only the form that +scot makes, so one ship has one spelling
  ++  ship-of
    |=  t=@t
    ^-  @p
    =/  u=(unit @p)  (slaw %p t)
    ?>  &(?=(^ u) =(t (scot %p u.u)))
    u.u
  ++  ship  |=(j=json (ship-of (txt j)))
  ::  `~ship:id`, the id read by +idf
  ++  split
    |=  [j=json idf=$-(json @t)]
    ^-  [@p @t]
    =/  t=@t  (txt j)
    =/  at=(unit @ud)  (find ":" (trip t))
    ?>  ?=(^ at)
    [(ship-of (end [3 u.at] t)) (idf s+(rsh [3 +(u.at)] t))]
  ++  ref   |=(j=json `ref:sur`(split j iid))
  ++  lref  |=(j=json `lref:sur`(split j name))
  ::  ;; checks the atom against the terms of the type, and crashes if none
  ++  kind    |=(j=json `kind:sur`;;(kind:sur (txt j)))
  ++  lib-kind  |=(j=json `?(%movie %show %music)`;;(?(%movie %show %music) (txt j)))
  ++  what    |=(j=json `?(%play %load)`;;(?(%play %load) (txt j)))
  ++  reason  |=(j=json `reason:sur`;;(reason:sur (txt j)))
  ::  '#rrggbb', because it ends up in a style
  ++  color
    |=  j=json
    ^-  @t
    =/  t=@t  (txt j)
    ?>  =(7 (met 3 t))
    =/  l=tape  (trip t)
    ?>  ?&(?=(^ l) =('#' i.l))
    ?>  %+  levy  t.l
        |=(c=@ |(&((gte c '0') (lte c '9')) &((gte c 'a') (lte c 'f')) &((gte c 'A') (lte c 'F'))))
    t
  ::  '' or YYYY-MM-DD
  ++  aired
    |=  j=json
    ^-  @t
    =/  t=@t  (txt j)
    ?:  =('' t)  t
    ?>  =(10 (met 3 t))
    =/  l=tape  (trip t)
    ?>  =('-' (snag 4 l))
    ?>  =('-' (snag 7 l))
    ?>  %+  levy  (weld (scag 4 l) (weld (swag [5 2] l) (slag 8 l)))
        |=(c=@ &((gte c '0') (lte c '9')))
    t
  ::  a room id and a device name, as the room library spells them
  ++  rid  |=(j=json ^-(@t (need-ok ok-id:rm (txt j))))
  ++  did  |=(j=json ^-(@t (need-ok ok-dev:rm (txt j))))
  ++  need-ok
    |=  [f=$-(@t ?) t=@t]
    ^-  @t
    ?>((f t) t)
  ::  null, "play", "pause", "leave" or {"seek": ms}
  ++  beat-act
    |=  j=json
    ^-  beat-act:sur
    ?:  ?=(~ j)  ~
    ?:  ?=([%s *] j)  ;;(?(%play %pause %leave) p.j)
    =/  m  (obj j)
    ?>  =(1 ~(wyt by m))
    [%seek (num (req m 'seek'))]
  ++  obj
    |=  j=json
    ^-  (map @t json)
    ?>(?=([%o *] j) p.j)
  ++  req
    |=  [m=(map @t json) k=@t]
    ^-  json
    (~(got by m) k)
  ::  a missing key is null
  ++  opt
    |*  [m=(map @t json) k=@t wit=$-(json *)]
    ^-  (unit _(wit *json))
    =/  v=(unit json)  (~(get by m) k)
    ?~  v  ~
    ?~  u.v  ~
    `(wit u.v)
  ++  list-of
    |*  [cap=@ud wit=$-(json *)]
    |=  j=json
    ?>  ?=([%a *] j)
    ?>  (lte (lent p.j) cap)
    (turn p.j wit)
  ++  many  |*(wit=$-(json *) (list-of max-num wit))
  ++  strs  |=(j=json ^-((list @t) ?>(?=([%a *] j) (turn p.j txt))))
  ++  to-set  |*(wit=$-(json *) |=(j=json (silt ?>(?=([%a *] j) (turn p.j wit)))))
  ++  library
    |=  j=json
    ^-  library:sur
    =/  m  (obj j)
    [(txt (req m 'name')) (lib-kind (req m 'kind'))]
  ++  person
    |=  j=json
    ^-  person:sur
    =/  m  (obj j)
    [(txt (req m 'name')) (txt (req m 'role')) (txt (req m 'job'))]
  ++  item
    |=  j=json
    ^-  item:sur
    =/  m  (obj j)
    :*  (iid (req m 'id'))
        (name (req m 'lib'))
        (kind (req m 'kind'))
        (opt m 'parent' iid)
        (opt m 'index' num)
        (txt (req m 'title'))
        (txt (req m 'sort'))
        (opt m 'year' num)
        (opt m 'rating' txt)
        ((to-set txt) (req m 'labels'))
        (strs (req m 'genres'))
        (strs (req m 'collections'))
        ((many person) (req m 'people'))
        (txt (req m 'studio'))
        (txt (req m 'tagline'))
        (txt (req m 'summary'))
        (aired (req m 'aired'))
        (num (req m 'duration'))
        (num (req m 'height'))
        (ms (req m 'added'))
        (art (req m 'art'))
    ==
  ::  kind and tag are both ids, because the gateway puts them in a URL
  ++  art
    |=  j=json
    ^-  (map @t @t)
    %-  malt
    %+  turn  ~(tap by (obj j))
    |=([k=@t v=json] [(name s+k) (name v)])
  ::  clear: a list of the fields that are cleared, or {"year":true,"rating":false}
  ::  to say it for the named fields only
  ++  clears
    |=  j=json
    ^-  (set ?(%year %rating))
    ?.  ?=([%o *] j)  ((to-set |=(c=json ;;(?(%year %rating) (txt c)))) j)
    ?>  (levy ~(tap in ~(key by p.j)) |=(k=@t |(=(k 'year') =(k 'rating'))))
    %-  silt
    %+  murn  `(list ?(%year %rating))`~[%year %rating]
    |=  f=?(%year %rating)
    =/  v  (~(get by p.j) f)
    ?:(&(?=(^ v) (flag u.v)) `f ~)
  ::  the keys of an edit. A clear that is an object is named for each field.
  ++  edit-keys
    |=  m=(map @t json)
    ^-  (set @t)
    =/  c  (~(get by m) 'clear')
    ?.  ?=([~ %o *] c)  ~(key by m)
    %-  ~(uni in (~(del in ~(key by m)) 'clear'))
    (silt (turn ~(tap in ~(key by p.u.c)) |=(f=@t (rap 3 'clear-' f ~))))
  ++  edit
    |=  j=json
    ^-  edit:sur
    =/  m  (obj j)
    :*  (opt m 'title' txt)
        (opt m 'sort' txt)
        (opt m 'year' num)
        (opt m 'rating' txt)
        (opt m 'labels' (to-set txt))
        (opt m 'summary' txt)
        (opt m 'genres' strs)
        (opt m 'collections' strs)
        (opt m 'people' (many person))
        (opt m 'studio' txt)
        (opt m 'tagline' txt)
        (opt m 'aired' aired)
        (fall (opt m 'clear' clears) ~)
        ::  tags and art have pokes of their own
        ~
        ~
    ==
  ++  limits
    |=  j=json
    ^-  limits:sur
    =/  m  (obj j)
    :*  (opt m 'libs' (to-set lref))
        ((to-set ref) (req m 'items'))
        (opt m 'age' num)
        (flag (req m 'unrated'))
        ((to-set txt) (req m 'allow'))
        ((to-set txt) (req m 'block'))
        (flag (req m 'downloads'))
        (opt m 'height' num)
        (opt m 'streams' num)
        (opt m 'until' ms)
        (fall (opt m 'folders' (to-set fid)) ~)
    ==
  ++  group
    |=  j=json
    ^-  group:sur
    =/  m  (obj j)
    :*  (txt (req m 'name'))
        ((to-set name) (req m 'pids'))
        ((to-set ship) (req m 'ships'))
        ((to-set lref) (req m 'libs'))
        ((to-set fid) (req m 'folders'))
        (opt m 'age' num)
        (flag (req m 'unrated'))
        ((to-set txt) (req m 'block'))
    ==
  ++  profile
    |=  j=json
    ^-  profile:sur
    =/  m  (obj j)
    [(txt (req m 'name')) (color (req m 'color')) (flag (req m 'owner')) (limits (req m 'limits'))]
  ++  playlist
    |=  j=json
    ^-  playlist:sur
    =/  m  (obj j)
    [(txt (req m 'name')) ((many ref) (req m 'items')) (ms (req m 'at'))]
  ++  op
    |=  j=json
    ^-  op:sur
    =/  [k=@t m=(map @t json)]  (one j)
    ?+  k  !!
      %open   [%open (name (req m 'sid')) (iid (req m 'iid')) (what (req m 'what')) (txt (req m 'want'))]
      %more   [%more (name (req m 'sid')) (txt (req m 'want'))]
      %close  [%close (name (req m 'sid'))]
      %art    [%art ((list-of max-art iid) (req m 'iids')) (txt (req m 'want'))]
    ==
  ++  result
    |=  j=json
    ^-  result:sur
    =/  m  (obj j)
    ?:  (flag (req m 'ok'))
      &+(txt (req m 'body'))
    |+(reason (req m 'reason'))
  ::  an object with one key, and that key's object
  ++  one
    |=  j=json
    ^-  [@t (map @t json)]
    =/  m  (obj j)
    ?>  =(1 ~(wyt by m))
    =/  [k=@t v=json]  (head ~(tap by m))
    [k (obj v)]
  ++  action
    |=  j=json
    ^-  action:sur
    =/  [k=@t m=(map @t json)]  (one j)
    ?+  k  !!
        %library       [%library (name (req m 'lid')) (library (req m 'library'))]
        %drop-library  [%drop-library (name (req m 'lid'))]
        %items
      [%items ((list-of max-set item) (req m 'set')) ((list-of max-set iid) (req m 'del'))]
    ::
        %edit
      [%edit (iid (req m 'iid')) (edit (req m 'edit')) (edit-keys (obj (req m 'edit')))]
    ::
        %tag
      :*  %tag  ((list-of max-set iid) (req m 'iids'))
          ((to-set txt) (req m 'add'))  ((to-set txt) (req m 'del'))
      ==
    ::
        %art
      :*  %art  (iid (req m 'iid'))
          ;;(?(%poster %backdrop %thumb) (txt (req m 'kind')))  (opt m 'tag' tag)
      ==
    ::
        %moved         [%moved (iid (req m 'from')) (iid (req m 'to'))]
        %folder        [%folder (fid (req m 'fid')) (txt (req m 'name')) (opt m 'parent' fid)]
        %folder-items
      :*  %folder-items  (fid (req m 'fid'))
          ((list-of max-set ref) (req m 'add'))  ((list-of max-set ref) (req m 'del'))
      ==
    ::
        %drop-folder   [%drop-folder (fid (req m 'fid'))]
        %group         [%group (fid (req m 'gid')) (group (req m 'group'))]
        %drop-group    [%drop-group (fid (req m 'gid'))]
        %profile       [%profile (name (req m 'pid')) (profile (req m 'profile'))]
        %drop-profile  [%drop-profile (name (req m 'pid'))]
        %share         [%share (ship (req m 'ship')) (limits (req m 'limits')) (flag (req m 'comet'))]
        %unshare       [%unshare (ship (req m 'ship'))]
        %accept        [%accept (ship (req m 'ship'))]
        %leave         [%leave (ship (req m 'ship'))]
    ::
        %progress
      :*  %progress  (name (req m 'pid'))  (ref (req m 'ref'))
          (num (req m 'pos'))  (num (req m 'duration'))
      ==
    ::
        %watched
      [%watched (name (req m 'pid')) ((many ref) (req m 'refs')) (flag (req m 'done'))]
    ::
        %later         [%later (name (req m 'pid')) (ref (req m 'ref')) (flag (req m 'on'))]
        %playlist
      [%playlist (name (req m 'pid')) (name (req m 'id')) (playlist (req m 'playlist'))]
    ::
        %drop-playlist  [%drop-playlist (name (req m 'pid')) (name (req m 'id'))]
        %ask
      [%ask (name (req m 'id')) (name (req m 'pid')) (ship (req m 'ship')) (op (req m 'op'))]
    ::
        %room
      :*  %room  (rid (req m 'id'))  (name (req m 'pid'))  (did (req m 'dev'))
          (ref (req m 'ref'))  (silt ((list-of 16 ship) (req m 'ships')))  (flag (req m 'open'))
      ==
    ::
        %room-end      [%room-end (rid (req m 'id')) (name (req m 'pid')) (did (req m 'dev'))]
        %room-hide     [%room-hide (ship (req m 'host')) (rid (req m 'id'))]
        %beat
      :*  %beat  (ship (req m 'host'))  (rid (req m 'id'))  (name (req m 'pid'))
          (did (req m 'dev'))  (beat-act (req m 'act'))  (flag (req m 'wait'))
      ==
    ::
        %serve         [%serve (name (req m 'id')) (ship (req m 'ship')) (result (req m 'result'))]
        %stop          [%stop (ship (req m 'ship')) (name (req m 'sid'))]
    ==
  --
--
