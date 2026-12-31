::  kinora-web: Kinora with no gateway. docs/API.md section 7.
::
::    It takes the gateway's place on a ship whose Vere has the media
::    driver: it serves the web app, scans folders, and starts playback.
::    The %kinora agent beside it is the same in both modes. That agent
::    keeps the catalog and says yes or no, and this one asks it, over the
::    same /gateway subscription and with the same pokes as the gateway.
::
::    The driver answers Iris requests to media.vere.internal inside Vere.
::    Nothing leaves the ship, and on another Vere the name does not
::    resolve. No film byte enters an event. Blob roots do, as hex text.
::    Never make a [%blob ...] cell of one: the event log would pin it.
::
::    Only the owner may use the web app. Everything in an %answer or a
::    %serve comes from another ship and may be of any shape.
::
/-  sur=kinora
/+  js=kinora-json, web=kinora-web, pol=kinora-policy, default-agent, dbug
|%
+$  card  card:agent:gall
+$  film  [=lid:sur path=@t root=@t len=@ud added=@da =info:web]
+$  play
  $:  =ref:sur
      eyre=(unit @ta)              ::  the browser request that waits
      ask=[=caps:web height=(unit @ud) audio=(unit @ud)]
      most=(unit @ud)              ::  tallest picture the limits allow
      at=@ud                       ::  where it starts, milliseconds
      =info:web
      root=@t                      ::  '' until known
      xfer=(unit @ud)              ::  the pull, of a friend's film
      token=(unit @t)
      last=@da
      over=(unit reason:sur)       ::  why it ended, for the browser to hear
  ==
::  a film keeps its id by its folder and name, so old is by those
::
+$  scan
  $:  run=$~(| ?)
      step=@ud                     ::  an answer to an older step is stale
      lids=(set lid:sur)
      dirs=(list [=lid:sur path=@t])
      files=(list [=lid:sur path=@t len=@ud])
      link=[root=@t len=@ud]
      old=(map [lid:sur @t] iid:sur)
      have=(set [lid:sur @t])
      seen=@ud
      errors=(list @t)
      whole=?                      ::  every folder could be read
  ==
+$  state-0
  $:  %0
      films=(map iid:sur film)
      paths=(map lid:sur (list @t))
      tops=(set @t)                ::  the folders Vere was given
      =scan
      plays=(map sid:sur play)
      grants=(map [=ship =sid:sur] [id=@t last=@da])
      more=(map @t sid:sur)        ::  the timer's asks
      tick=$~(| ?)                 ::  a bare ? starts as yes
      n=@ud
  ==
+$  node  [key=@t =ref:sur m=(map @t json)]
+$  view  [all=(map @t node) see=(set @t) watch=(map @t json) later=(set @t)]
++  max-plays   8
++  max-errors  50
++  ttl         43.200             ::  seconds that a film's address works
++  grant-ttl   21.600
++  idle        ~m5                ::  a player reports every 30 seconds
++  lease       ~m3                ::  a friend's ship asks every minute
++  patience    ~s30
++  want        '{"whole":true}'
--
%-  agent:dbug
=|  state-0
=*  state  -
^-  agent:gall
=<
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
    hp    ~(. +> [bowl ~])
++  on-init
  ^-  (quip card _this)
  [[%pass /eyre %arvo %e %connect [~ /apps/kinora] dap.bowl]~ this]
++  on-save  !>(state)
++  on-load
  |=  old=vase
  ^-  (quip card _this)
  :-  [%pass /eyre %arvo %e %connect [~ /apps/kinora] dap.bowl]~
  this(state !<(state-0 old))
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?.  ?=(%handle-http-request mark)  (on-poke:def mark vase)
  =+  !<([id=@ta req=inbound-request:eyre] vase)
  ::  Eyre watches under the name that it pokes with. If another ship watches
  ::  this path, a stranger guessed the id to answer in our name
  ?:  ?&  !=(src.bowl our.bowl)
          %+  lien  ~(val by sup.bowl)
          |=([=ship =path] &(!=(ship src.bowl) =(path /http-response/[id])))
      ==
    `this
  =^  cards  state  abet:(take-http:hp id req)
  [cards this]
::  Eyre watches for a visitor too, under the visitor's name: a comet for a
::  guest. So this cannot ask who it is. But a visitor is answered in the event of
::  the watch, so what another ship watched before that is no visitor, and goes.
::  +give takes care that nobody hears an answer for the owner.
::
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?.  ?=([%http-response @ ~] path)  (on-watch:def path)
  ?:  =(src.bowl our.bowl)  `this
  =/  others=(list [=ship pax=^path])
    %+  skim  ~(val by sup.bowl)
    |=  [=ship pax=^path]
    &(!=(our.bowl ship) ?=([%http-response *] pax))
  ::  a second one on the same path cannot be told from the first
  ?>  =(1 (lent (skim others |=(o=[ship ^path] =(o [src.bowl path])))))
  :_  this
  %+  murn  others
  |=  [=ship pax=^path]
  ^-  (unit card)
  ?:  =([ship pax] [src.bowl path])  ~
  `[%give %kick ~[pax] `ship]
++  on-leave  on-leave:def
++  on-peek   on-peek:def
++  on-agent
  |=  [=wire =sign:agent:gall]
  ^-  (quip card _this)
  =^  cards  state
    ?+  wire  `state
        [%gateway ~]
      ?+  -.sign  `state
        %kick  abet:listen:hp
        %fact
          ?.  =(%kinora-update p.cage.sign)  `state
          abet:(take-update:hp !<(update:sur q.cage.sign))
      ==
    ::
        [%act @ ~]
      ?.  ?=(%poke-ack -.sign)  `state
      ?~  p.sign  abet:(ok:hp i.t.wire)
      abet:(no:hp i.t.wire 400 'refused' 'Your ship refused that.')
    ==
  [cards this]
++  on-arvo
  |=  [=wire sign=sign-arvo]
  ^-  (quip card _this)
  =^  cards  state
    ?+  sign  `state
        [%behn %wake *]
      ?+  wire  `state
        [%late @ ~]  abet:(late:hp i.t.wire)
        [%sweep ~]   abet:sweep:hp
      ==
    ::
        [%iris %http-response *]
      =/  res=client-response:iris  client-response.sign
      ?:  ?=(%progress -.res)  `state
      =/  [code=@ud body=json]
        ?.  ?=(%finished -.res)  [502 ~]
        :-  status-code.response-header.res
        ?~  full-file.res  ~
        (fall (de:json:html q.data.u.full-file.res) ~)
      abet:(take-media:hp wire code body)
    ==
  [cards this]
++  on-fail   on-fail:def
--
::
|_  [=bowl:gall cards=(list card)]
+*  dj  dejs:js
    ej  enjs:js
++  hc  .
++  abet  `(quip card state-0)`[(flop cards) state]
++  emit  |=(=card hc(cards [card cards]))
++  emil  |=(l=(list card) hc(cards (weld (flop l) cards)))
::
::  small things
::
++  rand
  ^-  [@t _hc]
  :_  hc(n +(n))
  (en:base16:mimes:html 16 (end 7 (shax (jam [eny.bowl now.bowl n]))))
::  a film found again gets the id it had. A new one gets an id from where it is
::
++  iid-of
  |=  [=lid:sur path=@t]
  ^-  iid:sur
  (en:base16:mimes:html 16 (end 7 (shax (jam [lid path]))))
++  scry
  |=  =path
  ^-  json
  .^(json %gx (weld /(scot %p our.bowl)/kinora/(scot %da now.bowl) (snoc path %json)))
++  poke
  |=  [=wire a=action:sur]
  (emit [%pass wire %agent [our.bowl %kinora] %poke %kinora-action !>(a)])
++  media
  |=  [=wire op=@t args=(list [@t json])]
  ::  Iris drops a second request on a wire that still waits for the first
  =?  wire  =(/void wire)  /void/(scot %ud n)
  =.  n  +(n)
  =/  body  (as-octs:mimes:html (en:json:html (pairs:ej args)))
  =/  req=request:http
    :^  %'POST'  (cat 3 'http://media.vere.internal/' op)
    ['content-type' 'application/json']~  `body
  (emit [%pass wire %arvo %i %request req *outbound-config:iris])
++  listen
  ^+  hc
  ?:  (~(has by wex.bowl) [/gateway our.bowl %kinora])  hc
  (emit [%pass /gateway %agent [our.bowl %kinora] %watch /gateway])
++  arm
  ^+  hc
  ?:  |(tick &(=(~ plays) =(~ grants)))  hc
  =.  tick  &
  (emit [%pass /sweep %arvo %b %wait (add now.bowl ~m1)])
::  let go of a file, unless a film or a player still has it
::
++  free
  |=  root=@t
  ^+  hc
  ?:  =('' root)  hc
  ?:  (lien ~(val by films) |=(f=film =(root root.f)))  hc
  ?:  (lien ~(val by plays) |=(p=play =(root root.p)))  hc
  (media /void %drop ['root' s+root]~)
::  the same for many, looking at the films and players once
::
++  free-all
  |=  roots=(list @t)
  ^+  hc
  =/  held=(set @t)
    %-  silt
    %+  weld  (turn ~(val by films) |=(f=film root.f))
    (turn ~(val by plays) |=(p=play root.p))
  =/  drops=(list @t)  ~(tap in (~(dif in (silt roots)) (~(put in held) '')))
  %+  roll  drops
  |=  [r=@t h=_hc]
  (media:h /void %drop ['root' s+r]~)
::
::  answers to the browser
::
++  give
  |=  [id=@ta code=@ud heads=(list [key=@t value=@t]) body=(unit octs)]
  ^+  hc
  =/  to=(list path)  ~[/http-response/[id]]
  ::  ids can be guessed, so another ship may watch this one. A visitor gets only the
  ::  way to sign in. A kick before the facts would be too late: Gall looks up who
  ::  hears them before it takes a kick.
  =/  open=?  ?=(?(%303 %401) code)
  ?:  &(!open (lien ~(val by sup.bowl) |=([=ship pax=path] &(!=(our.bowl ship) =(pax -.to)))))
    %-  emil
    :~  [%give %fact to %http-response-header !>(`response-header:http`[503 ['cache-control' 'no-store']~])]
        [%give %fact to %http-response-data !>(`(unit octs)`~)]
        [%give %kick to ~]
    ==
  %-  emil
  :~  [%give %fact to %http-response-header !>(`response-header:http`[code heads])]
      [%give %fact to %http-response-data !>(body)]
      [%give %kick to ~]
  ==
++  say
  |=  [id=@ta code=@ud j=json]
  %:  give  id  code
    ~[['content-type' 'application/json'] ['cache-control' 'no-store']]
    `(as-octs:mimes:html (en:json:html j))
  ==
++  ok  |=(id=@ta (say id 200 (pairs:ej ['ok' b+&]~)))
++  no
  |=  [id=@ta code=@ud error=@t message=@t]
  (say id code (pairs:ej ~[['error' s+error] ['message' s+message]]))
++  not-here
  |=(id=@ta (no id 501 'gateway' 'This part needs the Kinora gateway.'))
::  what the media driver could not do. A Vere without one says nothing.
::
++  media-why
  |=  [code=@ud j=json]
  ^-  [code=@ud error=@t message=@t]
  =/  e  (str:web (get:web j 'error'))
  ::  504 with nothing in it is Iris: no driver took the request
  ?:  &(=('' e) |(=(502 code) =(503 code)))
    [502 'media' 'The media driver did not answer. Try again in a moment.']
  ?:  =('' e)
    :+  501  'no-media'
    'The Vere of this ship cannot read media files. Start a Vere that has the media driver with --media-dir, or use the gateway.'
  [?:(=(503 code) 503 502) 'media' (cat 3 'The media driver says: ' e)]
++  deny
  |=  [id=@ta why=@t]
  ?+  why       (no id 502 'error' 'The other ship could not start this film.')
    %missing    (no id 404 'missing' 'There is no such title.')
    %revoked    (no id 404 'missing' 'This is not shared with you any more.')
    %offline    (no id 504 'offline' 'The other ship cannot play films now.')
    %busy       (no id 503 'busy' 'The other ship is busy. Try again soon.')
    %streams    (no id 403 'streams' 'Too many streams from that ship are open.')
    %stopped    (no id 403 'stopped' 'The owner stopped this stream.')
  ==
::
::  requests
::
++  take-http
  |=  [id=@ta req=inbound-request:eyre]
  ^+  hc
  ::  another ship can poke this too, so its word is not enough
  =/  mine  &(authenticated.req =(src.bowl our.bowl))
  =/  verb=@t  method.request.req
  =/  url  (rush url.request.req ;~(plug apat:de-purl:html yque:de-purl:html))
  ?~  url  (no id 400 'bad-request' 'That is not an address.')
  =/  site=(list @t)  q.-.u.url
  =/  ex=(unit @ta)   p.-.u.url
  ?.  ?=([%apps %kinora *] site)  (no id 404 'missing' 'Not found.')
  =/  rest  t.t.site
  ?.  ?=([%api *] rest)
    ?:  mine  (page id rest ex)
    (give id 303 ['location' '/~/login?redirect=/apps/kinora/']~ ~)
  ?.  mine  (no id 401 'login' 'Sign in to your ship.')
  ::  a form on another site cannot set a header. sendBeacon cannot
  ::  either, but it only ever stops one player, whose name is secret.
  ?.  ?|  =('GET' verb)  ?=([%play @ %stop ~] t.rest)
          %+  lien  header-list.request.req
          |=([k=@t v=@t] &(=('x-kinora' (low:web k)) =('1' v)))
      ==
    (no id 403 'forbidden' 'This request did not come from the app.')
  =/  body=json
    ?~  body.request.req  ~
    (fall (de:json:html q.u.body.request.req) ~)
  (api id verb t.rest (malt `(list [@t @t])`+.u.url) body)
::
++  page
  |=  [id=@ta rest=(list @t) ex=(unit @ta)]
  ^+  hc
  =/  file=path  ?:(|(?=(~ rest) =(~[''] rest)) /index `path`rest)
  =/  kind=@ta   (fall ex %html)
  =/  type=(unit @t)
    ?+  kind  ~
      %html  `'text/html; charset=utf-8'
      %js    `'text/javascript; charset=utf-8'
      %css   `'text/css; charset=utf-8'
      %svg   `'image/svg+xml'
      %woff2  `'font/woff2'
    ==
  =/  full=path
    (weld /(scot %p our.bowl)/[q.byk.bowl]/(scot %da now.bowl)/web (snoc file kind))
  ?.  &(?=(^ type) (levy full (sane %ta)) .^(? %cu full))
    (no id 404 'missing' 'Not found.')
  %:  give  id  200
    :~  ['content-type' u.type]
        ['cache-control' 'no-cache']   ::  the names carry no hash
        ['x-content-type-options' 'nosniff']
        ['referrer-policy' 'no-referrer']
        :-  'content-security-policy'
        'default-src \'self\'; img-src \'self\' data: blob:; media-src \'self\' blob:; worker-src \'self\' blob:; style-src \'self\' \'unsafe-inline\'; object-src \'none\'; base-uri \'none\'; frame-ancestors \'none\''
    ==
    ::  a font may end in zero bytes, which a cord would lose
    `?:(=(%woff2 kind) .^(octs %cx full) (as-octs:mimes:html .^(@t %cx full)))
  ==
::
++  api
  |=  [id=@ta verb=@t way=(list @t) args=(map @t @t) body=json]
  ^+  hc
  =/  x=[verb=@t way=(list @t)]  [verb way]
  =/  arg  |=(k=@t (~(gut by args) k ''))
  ?+  x  (not-here id)
      [%'GET' %me ~]
    =/  name=@t  'This browser'
    %^  say  id  200
    %-  pairs:ej
    :~  ['ship' (ship:ej our.bowl)]  ['state' s+'ok']  ['owner' b+&]
        ['device' (pairs:ej ~[['id' s+'owner'] ['name' s+name]])]
        ['profile' s+'owner']
        :+  'profiles'  %a
        :_  ~
        =/  p  (get:web (scry /profiles) 'owner')
        %-  pairs:ej
        :~  ['id' s+'owner']  ['name' (get:web p 'name')]
            ['color' (get:web p 'color')]  ['pin' b+|]  ['owner' b+&]
        ==
    ==
  ::
      [%'POST' %profile ~]     (ok id)
      [%'GET' %home ~]         (say id 200 home)
      [%'GET' %libraries ~]    (say id 200 libraries)
      [%'GET' %items ~]        (say id 200 (items args))
      [%'GET' %rooms ~]        (say id 200 a+~)
      [%'GET' %search ~]
    =/  q=tape  (trim:web (cass (trip (arg 'q'))))
    =/  v=view  look
    =/  hits=(list node)
      ?~  q  ~
      %+  skim  (shown v)
      |=(d=node ?=(^ (find q (cass (trip (str:web (~(gut by m.d) 'title' ~)))))))
    =/  rank
      |=  d=node
      ^-  @ud
      =/  t=tape  (cass (trip (str:web (~(gut by m.d) 'title' ~))))
      ?:(=(q t) 0 ?:(=(q (scag (lent q) t)) 1 2))
    ::  an exact title, then a title that starts so, then the rest
    ::  one pass for each, since a sort is slow on keys that are equal
    =/  all=(list [r=@ud d=node])  (turn (by-title hits) |=(d=node [(rank d) d]))
    =/  best
      %+  turn
        ;:  weld
          (skim all |=([r=@ud node] =(0 r)))
          (skim all |=([r=@ud node] =(1 r)))
          (skim all |=([r=@ud node] =(2 r)))
        ==
      |=([@ud d=node] d)
    =/  cards  (turn (scag 40 best) |=(d=node (card-of v d)))
    (say id 200 (pairs:ej ~[['items' a+cards] ['people' a+~]]))
  ::
      [%'GET' %items @ ~]
    =/  v=view  look
    =/  d  (~(get by all.v) i.t.way.x)
    ?:  |(?=(~ d) !(~(has in see.v) i.t.way.x))
      (no id 404 'missing' 'There is no such title.')
    (say id 200 (detail v u.d))
  ::
      [%'GET' %lists ~]
    =/  v=view  look
    =/  l=json  (scry /lists/owner)
    =/  cards
      |=  j=json
      ^-  json
      a+(murn (arr:web j) |=(r=json (card-at v (str:web r))))
    =/  lists=json  (get:web l 'playlists')
    %^  say  id  200
    %-  pairs:ej
    :~  ['later' (cards (get:web l 'later'))]
        :+  'playlists'  %a
        %+  turn  ?.(?=([%o *] lists) ~ ~(tap by p.lists))
        |=  [k=@t p=json]
        %-  pairs:ej
        :~  ['id' s+k]  ['name' (get:web p 'name')]  ['at' (get:web p 'at')]
            ['items' (cards (get:web p 'items'))]
        ==
    ==
  ::
      [%'PUT' %lists @ ~]
    =/  nm=json  (get:web body 'name')
    =/  have=json  (get:web (scry /lists/owner) 'playlists')
    ?.  &(?=([%s *] nm) !=(~ (trim:web (trip p.nm))) (lte (met 3 p.nm) 100))
      (no id 400 'bad-request' 'Send an id and a name.')
    ?:  (gth (lent (arr:web (get:web body 'items'))) 1.000)
      (no id 409 'full' 'This playlist is full. It holds 1,000 items.')
    ?:  &(?=([%o *] have) !(~(has by p.have) i.t.way.x) (gte ~(wyt by p.have) 100))
      (no id 409 'full' 'This profile has 100 playlists already. Delete one first.')
    =/  all  ((list-of:dj 1.000 ref:dj) (get:web body 'items'))
    %+  poke  /act/[id]
    :^  %playlist  %owner  (name:dj s+i.t.way.x)
    [(txt:dj (get:web body 'name')) all now.bowl]
  ::
      [%'DELETE' %lists @ ~]
    (poke /act/[id] [%drop-playlist %owner (name:dj s+i.t.way.x)])
  ::
      [%'GET' %history ~]
    =/  v=view  look
    =/  rows=(list json)
      %+  turn
        %+  order:web  (turn ~(val by watch.v) |=(w=json [(nat:web (get:web w 'at')) w]))
        |=([a=[@ud json] b=[@ud json]] (gth -.a -.b))
      |=(p=[@ud json] +.p)
    %^  say  id  200
    :-  %a
    %+  murn  (scag 200 rows)
    |=  w=json
    ^-  (unit json)
    =/  c  (card-at v (str:web (get:web w 'ref')))
    ?~  c  ~
    `(pairs:ej ~[['at' (get:web w 'at')] ['done' (get:web w 'done')] ['item' u.c]])
  ::
      [%'POST' %watched ~]
    =/  refs  ((list-of:dj 200 ref:dj) (get:web body 'refs'))
    (poke /act/[id] [%watched %owner refs (flag:dj (get:web body 'done'))])
  ::
      [%'POST' %later ~]
    (poke /act/[id] [%later %owner (ref:dj (get:web body 'ref')) (flag:dj (get:web body 'on'))])
  ::  playing
  ::
      [%'POST' %play ~]                 (play-new id body)
      [%'GET' %play @ %thumbs ~]        (say id 200 (pairs:ej ['interval' (numb:ej 0)]~))
      [%'POST' %play @ %progress ~]     (progress id i.t.way.x body)
      ?([%'DELETE' %play @ ~] [%'POST' %play @ %stop ~])
    =.  hc  (end-play i.t.way.x)
    (ok id)
  ::  the owner's pages
  ::
      [%'GET' %admin %folders ~]
    (media /list/[id] %list ['path' s+(clean:web (arg 'path'))]~)
  ::
      [%'GET' %admin %libraries ~]
    =/  libs=json  (get:web (scry /catalog) 'libs')
    %^  say  id  200
    :-  %a
    %+  turn  ?.(?=([%o *] libs) ~ ~(tap by p.libs))
    |=  [k=@t l=json]
    %-  pairs:ej
    :~  ['lid' s+k]  ['name' (get:web l 'name')]  ['kind' (get:web l 'kind')]
        ['paths' (strs:ej (~(gut by paths) k ~))]
    ==
  ::
      ?([%'POST' %admin %libraries ~] [%'PUT' %admin %libraries @ ~])
    =/  libs=json  (get:web (scry /catalog) 'libs')
    =/  name=@t    (txt:dj (get:web body 'name'))
    =/  dirs=(list @t)  (turn (strs:dj (get:web body 'paths')) clean:web)
    ?:  |(=(~ dirs) (lien dirs |=(p=@t =('' p))))
      (no id 400 'bad-request' 'Choose a folder inside one of the media folders.')
    =/  old=(unit @t)  ?~(t.t.way.x ~ `i.t.t.way.x)
    ?:  &(?=(^ old) =(~ (get:web libs u.old)))
      (no id 404 'missing' 'There is no such library.')
    =/  kind  ?~(old (get:web body 'kind') (get:web (get:web libs u.old) 'kind'))
    ?.  =(s+'movie' kind)
      (no id 501 'gateway' 'Only films work without the Kinora gateway. Shows and music need it.')
    =/  lid=@t
      ?^  old  u.old
      (slug:web name ?.(?=([%o *] libs) ~ ~(key by p.libs)))
    ?:  (clash lid dirs)
      (no id 409 'conflict' 'A folder is already in another library, or one of the two is inside the other.')
    =.  paths  (~(put by paths) lid dirs)
    =.  hc  (poke /act/[id] [%library lid name %movie])
    =.  hc  listen
    (scan-start (sy lid ~))
  ::
      [%'DELETE' %admin %libraries @ ~]
    =/  lid=@t  i.t.t.way.x
    =/  gone=(list [* f=film])  (skim ~(tap by films) |=([* f=film] =(lid lid.f)))
    =.  paths  (~(del by paths) lid)
    =.  films  (malt (skip ~(tap by films) |=([* f=film] =(lid lid.f))))
    =.  hc  (poke /act/[id] [%drop-library lid])
    (free-all (turn gone |=([* f=film] root.f)))
  ::
      [%'GET' %admin %scan ~]   (say id 200 scan-json)
      [%'POST' %admin %scan ~]
    =/  lid  (get:web body 'lid')
    =.  hc  (scan-start ?~(lid ~(key by paths) (sy (str:web lid) ~)))
    (say id 200 scan-json)
  ::
      [%'GET' %admin %shares ~]
    =/  all=json  (scry /shares)
    %^  say  id  200
    :-  %a
    %+  turn  ?.(?=([%o *] all) ~ ~(tap by p.all))
    |=  [k=@t s=json]
    ?>  ?=([%o *] s)
    o+(~(put by p.s) 'ship' s+k)
  ::
      [%'PUT' %admin %shares @ ~]
    ?:  &(=(%pawn (clan:title (ship-of:dj i.t.t.way.x))) !(yes:web (get:web body 'comet')))
      (no id 400 'bad-request' 'That ship is a comet. Allow sharing with a comet first.')
    ::  a page that does not know folders must not take them away unsaid
    =/  lim=json  (get:web body 'limits')
    =?  lim  &(?=([%o *] lim) !(~(has by p.lim) 'folders'))
      =/  old=json  (get:web (get:web (scry /shares) i.t.t.way.x) 'limits')
      [%o (~(put by p.lim) 'folders' (get:web old 'folders'))]
    =.  hc  listen
    %+  poke  /act/[id]
    :^  %share  (ship-of:dj i.t.t.way.x)  (limits:dj lim)
    (yes:web (get:web body 'comet'))
  ::
      [%'DELETE' %admin %shares @ ~]
    (poke /act/[id] [%unshare (ship-of:dj i.t.t.way.x)])
  ::
      [%'GET' %admin %friends ~]
    =/  all=json  (scry /shelves)
    %^  say  id  200
    :-  %a
    %+  turn  ?.(?=([%o *] all) ~ ~(tap by p.all))
    |=  [k=@t s=json]
    =/  libs=json  (get:web s 'libs')
    %-  pairs:ej
    :~  ['ship' s+k]  ['state' (get:web s 'state')]
        ['libraries' (numb:ej ?.(?=([%o *] libs) 0 ~(wyt by p.libs)))]
        ['items' (numb:ej (lent (arr:web (get:web s 'items'))))]
        ['downloads' (get:web s 'downloads')]  ['height' (get:web s 'height')]
        ['since' (get:web s 'since')]
    ==
  ::
      [%'POST' %admin %friends @ ~]
    =/  who  (ship-of:dj i.t.t.way.x)
    (poke /act/[id] ?:((yes:web (get:web body 'accept')) [%accept who] [%leave who]))
  ==
::
::  the catalog, as the browser wants it
::    ponytail: every list reads all of the catalog again. Keep an index
::    in the state if a page of a big library gets slow.
::
++  look
  ^-  view
  =/  us=@t  (scot %p our.bowl)
  =/  nodes
    |=  [who=@t l=json]
    ^-  (list [@t node])
    %+  murn  (arr:web l)
    |=  j=json
    ^-  (unit [@t node])
    ?.  ?=([%o *] j)  ~
    =/  iid=@t  (str:web (~(gut by p.j) 'id' ~))
    =/  key=@t  (rap 3 who ':' iid ~)
    `[key key [(slav %p who) iid] p.j]
  =/  shelves=json  (scry /shelves)
  =/  theirs=(list [@t node])
    %-  zing
    %+  turn  ?.(?=([%o *] shelves) ~ ~(tap by p.shelves))
    |=([who=@t s=json] (nodes who (get:web s 'items')))
  =/  refs  |=(j=json (silt (turn (arr:web j) str:web)))
  :^    (malt (weld (nodes us (get:web (scry /catalog) 'items')) theirs))
      (refs (get:web (scry /visible/owner) 'refs'))
    %-  malt
    %+  turn  (arr:web (scry /watch/owner))
    |=(w=json [(str:web (get:web w 'ref')) w])
  (refs (get:web (scry /lists/owner) 'later'))
++  in-node  |=([d=node k=@t] ^-(json (~(gut by m.d) k ~)))
++  kind-of  |=(d=node ^-(@t (str:web (in-node d 'kind'))))
++  title-key
  |=  d=node
  ^-  @t
  =/  s  (low:web (str:web (in-node d 'sort')))
  ?.(=('' s) s (sort-of:web (str:web (in-node d 'title'))))
::  each key is made once, and not at every comparison of a sort
::
++  by-title
  |=  l=(list node)
  %+  turn
    %+  order:web  (turn l |=(d=node [(title-key d) d]))
    |=([a=[@t node] b=[@t node]] (aor -.a -.b))
  |=(p=[@t node] +.p)
::  +by-num: by a number, up or down, those without one last. Films with the
::  same number stay in the order given.
::
++  by-num
  |=  [l=(list node) key=$-(node (unit @ud)) up=?]
  ^-  (list node)
  %+  turn
    %+  order:web  (turn l |=(d=node [(key d) d]))
    |=  [a=[k=(unit @ud) *] b=[k=(unit @ud) *]]
    ?~  k.a  |
    ?~  k.b  &
    ?:(up (lth u.k.a u.k.b) (gth u.k.a u.k.b))
  |=([* d=node] d)
++  shown
  |=  v=view
  ^-  (list node)
  %+  skim  ~(val by all.v)
  |=(d=node &((~(has in see.v) key.d) ?=(?(%movie %show) (kind-of d))))
++  card-of
  |=  [v=view d=node]
  ^-  json
  :-  %o
  %-  ~(gas by m.d)
  ^-  (list [@t json])
  :~  ['ref' s+key.d]
      ['ship' (ship:ej ship.ref.d)]
      ['from' ?:(=(our.bowl ship.ref.d) ~ (ship:ej ship.ref.d))]
      ['art' o+~]                  ::  pictures need the gateway
      ['watch' (~(gut by watch.v) key.d ~)]
      ['later' b+(~(has in later.v) key.d)]
  ==
++  card-at
  |=  [v=view key=@t]
  ^-  (unit json)
  =/  d  (~(get by all.v) key)
  ?:(|(?=(~ d) !(~(has in see.v) key)) ~ `(card-of v u.d))
++  detail
  |=  [v=view d=node]
  ^-  json
  =/  up  |=(e=node ^-((unit node) (~(get by all.v) (rap 3 (scot %p ship.ref.e) ':' (str:web (in-node e 'parent')) ~))))
  =/  parents=(list json)
    =/  e  (up d)
    =|  [out=(list json) i=@ud]
    |-  ^-  (list json)
    ?:  |(?=(~ e) (gth i 3))  out
    $(e (up u.e), out [(card-of v u.e) out], i +(i))
  =/  kids=(list node)
    %+  turn
      %+  order:web
        %+  turn
          %+  skim  ~(val by all.v)
          |=  e=node
          &(=(ship.ref.e ship.ref.d) =(s+iid.ref.d (in-node e 'parent')) (~(has in see.v) key.e))
        |=(e=node [(nat:web (in-node e 'index')) e])
      |=([a=[@ud node] b=[@ud node]] (lth -.a -.b))
    |=(p=[@ud node] +.p)
  =/  card  (card-of v d)
  ?>  ?=([%o *] card)
  :-  %o
  %-  ~(gas by p.card)
  ^-  (list [@t json])
  :~  ['parents' a+parents]  ['children' a+(turn kids |=(e=node (card-of v e)))]
      ['next' ~]  ['related' a+~]  ['download' b+|]
  ==
++  home
  ^-  json
  =/  v=view  look
  =/  all=(list node)  (shown v)
  =/  new  |=(l=(list node) (by-num l |=(d=node `(nat:web (in-node d 'added'))) |))
  =/  seen  |=(d=node (~(gut by watch.v) key.d ~))
  =/  going
    %+  turn
      %+  order:web
        %+  turn
          %+  skim  ~(val by all.v)
          |=  d=node
          =/  w  (seen d)
          =/  pos  (mul 100 (nat:web (get:web w 'pos')))
          =/  len  (nat:web (get:web w 'duration'))
          ?&  (~(has in see.v) key.d)  !(yes:web (get:web w 'done'))
              (gth len 0)  (gte pos (mul 2 len))  (lth pos (mul 92 len))
          ==
        |=(d=node [(nat:web (get:web (seen d) 'at')) d])
      |=([a=[@ud node] b=[@ud node]] (gth -.a -.b))
    |=(p=[@ud node] +.p)
  =/  row
    |=  [id=@t title=@t kind=@t l=(list node)]
    ^-  (unit json)
    ?~  l  ~
    :-  ~
    %-  pairs:ej
    :~  ['id' s+id]  ['title' s+title]  ['kind' s+kind]
        ['items' a+(turn (scag 20 `(list node)`l) |=(d=node (card-of v d)))]
    ==
  =/  friends=(list @p)
    %~  tap  in
    %-  ~(del in (silt (turn all |=(d=node ship.ref.d))))  our.bowl
  %-  pairs:ej
  :_  ~
  :+  'rows'  %a
  %+  murn
    ^-  (list (unit json))
    %+  weld
      ^-  (list (unit json))
      :~  (row 'continue' 'Continue watching' 'continue' going)
          (row 'recent' 'Recently added' 'recent' (new (skim all |=(d=node =(our.bowl ship.ref.d)))))
          (row 'later' 'Watch later' 'later' (by-title (skim all |=(d=node (~(has in later.v) key.d)))))
      ==
    %+  turn  friends
    |=  who=@p
    =/  s  (scot %p who)
    (row (cat 3 'friend-' s) (cat 3 'From ' s) 'friend' (new (skim all |=(d=node =(who ship.ref.d)))))
  same
++  libraries
  ^-  json
  =/  v=view  look
  ::  one pass, since a friend can have many libraries
  =/  counts=(map @t @ud)
    %+  roll  (shown v)
    |=  [d=node m=(map @t @ud)]
    =/  key  (rap 3 (scot %p ship.ref.d) ':' (str:web (in-node d 'lib')) ~)
    (~(put by m) key +((~(gut by m) key 0)))
  =/  rows
    |=  [who=@t from=json libs=json]
    ^-  (list json)
    ::  music needs the gateway, so it is not a tab here. Neither is a
    ::  friend's library with nothing in it to see.
    %+  turn
      %+  skim  ?.(?=([%o *] libs) ~ ~(tap by p.libs))
      |=  [k=@t l=json]
      ?&  !=('music' (str:web (get:web l 'kind')))
          |(?=(~ from) (~(has by counts) (rap 3 who ':' k ~)))
      ==
    |=  [k=@t l=json]
    =/  key  (rap 3 who ':' k ~)
    %-  pairs:ej
    :~  ['ref' s+key]  ['name' (get:web l 'name')]  ['kind' (get:web l 'kind')]
        ['from' from]  ['count' (numb:ej (~(gut by counts) key 0))]
    ==
  =/  shelves=json  (scry /shelves)
  =/  all=(list [who=@t s=json])  ?.(?=([%o *] shelves) ~ ~(tap by p.shelves))
  =/  out=(list json)  (rows (scot %p our.bowl) ~ (get:web (scry /catalog) 'libs'))
  |-  ^-  json
  ?~  all  a+out
  $(all t.all, out (weld out (rows who.i.all s+who.i.all (get:web s.i.all 'libs'))))
++  items
  |=  args=(map @t @t)
  ^-  json
  =/  arg   |=(k=@t (~(gut by args) k ''))
  =/  num   |=([k=@t d=@ud] (fall (rush (arg k) dem) d))
  =/  v=view  look
  =/  l=(list node)
    =/  kind  (arg 'kind')
    =/  lib   (arg 'lib')
    %+  skim  (shown v)
    |=  d=node
    ?&  |(=('' kind) =(kind (kind-of d)))
        |(=('' lib) =(lib (rap 3 (scot %p ship.ref.d) ':' (str:web (in-node d 'lib')) ~)))
    ==
  =/  texts  |=([d=node k=@t] ^-((list @t) (turn (arr:web (in-node d k)) str:web)))
  =/  facet
    |=  k=@t
    ^-  json
    =/  all=(list (list @t))  (turn l |=(d=node (texts d k)))
    (strs:ej (order:web ~(tap in (silt `(list @t)`(zing all))) aor))
  =/  genres  (facet 'genres')
  =/  collections  (facet 'collections')
  =/  years=json
    :-  %a
    %+  turn
      %+  order:web  ~(tap in (silt (turn l |=(d=node (nat:web (in-node d 'year'))))))
      gth
    numb:ej
  =?  years  ?=([%a *] years)  a+(skip p.years |=(j=json =(n+'0' j)))
  =.  l
    =/  has  |=([d=node k=@t f=@t] |(=('' (arg f)) (lien (texts d k) |=(t=@t =(t (arg f))))))
    %+  skim  l
    |=  d=node
    ?&  (has d 'genres' 'genre')  (has d 'labels' 'label')
        (has d 'collections' 'collection')
        |(=('' (arg 'year')) =((num 'year' 0) (nat:web (in-node d 'year'))))
        ?|  !=('1' (arg 'unwatched'))
            !(yes:web (get:web (~(gut by watch.v) key.d ~) 'done'))
        ==
    ==
  =/  by=@t  (arg 'sort')
  =.  l  (by-title l)
  =?  l  ?=(?(%added %year %duration %rating) by)
    =/  key
      |=  d=node
      ^-  (unit @ud)
      ?.  ?=(%rating by)  `(nat:web (in-node d by))
      (age-of:pol (str:web (in-node d 'rating')))
    (by-num l key =('asc' (arg 'dir')))
  =?  l  &(!?=(?(%added %year %duration %rating) by) =('desc' (arg 'dir')))  (flop l)
  %-  pairs:ej
  :~  ['total' (numb:ej (lent l))]
      :+  'items'  %a
      %+  turn  (swag [(num 'offset' 0) (min 200 (num 'limit' 60))] l)
      |=(d=node (card-of v d))
      ['genres' genres]  ['years' years]  ['collections' collections]
  ==
::
::  scanning: one step at a time, each an answer from the driver
::
++  scan-json
  ^-  json
  =/  l=(list @t)  ~(tap in lids.scan)
  %-  pairs:ej
  :~  ['running' b+run.scan]
      ['lid' ?:(?=([@ ~] l) s+i.l ~)]
      ['seen' (numb:ej seen.scan)]
      ['total' (numb:ej 0)]  ::  the walk is one folder at a time, so no total is known
      ['errors' (strs:ej (flop errors.scan))]
  ==
++  scan-start
  |=  lids=(set lid:sur)
  ^+  hc
  =/  dirs=(list [lid:sur @t])
    %-  zing
    %+  turn  ~(tap in lids)
    |=(k=lid:sur (turn (~(gut by paths) k ~) |=(p=@t [k p])))
  ?:  run.scan
    hc(lids.scan (~(uni in lids.scan) lids), dirs.scan (weld dirs.scan dirs))
  =/  old  (malt (turn ~(tap by films) |=([i=iid:sur f=film] [[lid.f path.f] i])))
  scan-next(scan [& +(step.scan) lids dirs ~ ['' 0] old ~ 0 ~ &])
++  scan-err
  |=  t=@t
  ^+  hc
  ?:  (gte (lent errors.scan) max-errors)  hc
  hc(errors.scan [t errors.scan])
++  scan-ask
  |=  [op=@t args=(list [@t json])]
  ^+  hc
  =.  step.scan  +(step.scan)
  (media /scan/(scot %ud step.scan)/[op] op args)
++  scan-past                      ::  this file is done
  ^+  hc
  scan-next(files.scan (slag 1 files.scan), seen.scan +(seen.scan))
++  scan-next
  ^+  hc
  |-  ^+  hc
  ?^  files.scan
    =/  f  i.files.scan
    ::  a folder listed twice, or reached by a link, gives a file twice
    ?:  (~(has in have.scan) [lid.f path.f])
      $(files.scan t.files.scan, seen.scan +(seen.scan))
    =.  have.scan  (~(put in have.scan) [lid.f path.f])
    =/  old  (~(get by old.scan) [lid.f path.f])
    =/  was  ?~(old ~ (~(get by films) u.old))
    ?:  &(?=(^ was) =(len.f len.u.was))
      $(files.scan t.files.scan, seen.scan +(seen.scan))
    (scan-ask %link ['path' s+path.f]~)
  ?^  dirs.scan  (scan-ask %list ['path' s+path.i.dirs.scan]~)
  scan-end
::  what was not found again is gone, unless its folder could not be read
::
++  in-root
  |=  [root=@t path=@t]
  ^-  ?
  &(=(root (end [3 (met 3 root)] path)) =('/' (cut 3 [(met 3 root) 1] path)))
::  a film that the scan did not find, but is kept: its folder or library found no file
::
++  hold
  |=  [f=film live=(set lid:sur) dead=(list [lid:sur @t])]
  ^-  ?
  ?|  !(~(has in live) lid.f)
      (lien dead |=([k=lid:sur r=@t] &(=(k lid.f) (in-root r path.f))))
  ==
++  found
  |=  [have=(set [lid:sur @t]) x=[lid:sur @t]]
  ^-  ?
  %+  lien  ~(tap in have)
  |=  [l=lid:sur p=@t]
  &(=(-.x l) (in-root +.x p))
::  a file belongs to one library, so a folder inside another's would list it twice
::
++  clash
  |=  [lid=lid:sur dirs=(list @t)]
  ^-  ?
  %+  lien  ~(tap by (~(del by paths) lid))
  |=  [* have=(list @t)]
  %+  lien  have
  |=  o=@t
  (lien dirs |=(d=@t |(=(o d) (in-root o d) (in-root d o))))
::  nothing is known of what is in this folder. It is kept in old, as is the real
::  path of a folder, where no file path starts with a question mark.
::
++  blind
  |=  [=lid:sur here=@t]
  ^+  hc
  hc(whole.scan |, old.scan (~(put by old.scan) [lid (cat 3 '?' here)] ''))
++  scan-end
  ^+  hc
  =.  run.scan  |
  ::  folders that could not be read, with what is in them: see blind
  =/  dark=(list [lid:sur @t])
    %+  murn  ~(tap in ~(key by old.scan))
    |=  [k=lid:sur p=@t]
    ?.(=('?' (end 3 p)) ~ `[k (rsh 3 p)])
  ?:  &(!whole.scan =(~ dark))  hc
  ::  a folder that lists as empty, such as a disk that is away, is not a reason to
  ::  forget its films, with their ids, history and edits. The gateway does the same.
  =/  live=(set lid:sur)  (silt (turn ~(tap in have.scan) |=([k=lid:sur *] k)))
  =/  roots=(list [lid:sur @t])
    %-  zing
    %+  turn  ~(tap in lids.scan)
    |=(k=lid:sur (turn (~(gut by paths) k ~) |=(p=@t [k p])))
  =/  dead=(list [lid:sur @t])
    (skip roots |=(x=[lid:sur @t] (found have.scan x)))
  =/  lost=(list [i=iid:sur f=film])
    %+  skim  ~(tap by films)
    |=  [* f=film]
    ?&  (~(has in lids.scan) lid.f)
        !(~(has in have.scan) [lid.f path.f])
        !(lien dark |=([k=lid:sur r=@t] &(=(k lid.f) (in-root r path.f))))
    ==
  =/  kept=(list [i=iid:sur f=film])  (skim lost |=([* f=film] (hold f live dead)))
  =/  gone=(list [i=iid:sur f=film])  (skip lost |=([* f=film] (hold f live dead)))
  =/  holds=(list lid:sur)  ~(tap in (silt (turn kept |=([* f=film] lid.f))))
  =.  hc
    %+  roll  holds
    |=  [k=lid:sur h=_hc]
    (scan-err:h (rap 3 k ': no files found where there were some, the films are kept' ~))
  =/  ids=(list iid:sur)  (turn gone |=([i=iid:sur *] i))
  =/  out=(set iid:sur)  (silt ids)
  =.  films  (malt (skip ~(tap by films) |=([i=iid:sur *] (~(has in out) i))))
  =.  hc
    |-  ^+  hc
    ?~  ids  hc
    $(ids (slag 200 `(list iid:sur)`ids), hc (poke /void [%items ~ (scag 200 `(list iid:sur)`ids)]))
  (free-all (turn gone |=([* f=film] root.f)))
++  scan-got
  |=  [op=@t code=@ud j=json]
  ^+  hc
  =/  bad  !=(200 code)
  ?:  &(bad |(=('' (str:web (get:web j 'error'))) ?=(?(%501 %503) code)))
    ::  nothing else will work either
    =.  hc  (scan-err message:(media-why code j))
    hc(run.scan |, dirs.scan ~, files.scan ~)
  ?+  op  hc
      %list
    ?:  =(~ dirs.scan)  hc
    =/  [=lid:sur here=@t]  (snag 0 dirs.scan)
    =.  dirs.scan  (slag 1 dirs.scan)
    ?:  bad
      =.  hc  (blind lid here)
      scan-next:(scan-err (rap 3 here ': ' (str:web (get:web j 'error')) ~))
    ::  one folder is listed once, however many links lead to it. Its real path
    ::  is kept in old, where no file path starts with a hash.
    =/  real=@t  (str:web (get:web j 'path'))
    =/  mark=[lid:sur @t]  [lid (cat 3 '#' real)]
    ?:  &(!=('' real) (~(has by old.scan) mark))  scan-next
    =?  old.scan  !=('' real)  (~(put by old.scan) mark '')
    =?  hc  (yes:web (get:web j 'more'))
      =.  hc  (blind lid here)
      (scan-err (cat 3 here ': some entries cannot be read, or there are too many'))
    =/  skipped=@ud  (nat:web (get:web j 'skipped'))
    ::  a name that is not text never was in the catalog, so nothing goes with it
    =?  hc  !=(0 skipped)
      (scan-err (rap 3 here ': ' (scot %ud skipped) ' names are not text, they are left out' ~))
    =/  all=(list json)  (arr:web (get:web j 'entries'))
    =|  [dirs=(list [lid:sur @t]) files=(list [lid:sur @t @ud])]
    |-  ^+  hc
    ?~  all
      scan-next(dirs.scan (weld (flop dirs) dirs.scan), files.scan (flop files))
    =/  name=@t  (str:web (get:web i.all 'name'))
    =/  full=@t  (rap 3 here '/' name ~)
    ?:  =('.' (end 3 name))  $(all t.all)
    ?:  (yes:web (get:web i.all 'dir'))
      ?:  ?=(?(%extras %trailers %sample %samples %featurettes) (low:web name))
        $(all t.all)
      $(all t.all, dirs [[lid full] dirs])
    ?.  &((is-video:web name) !(extra:web name))  $(all t.all)
    $(all t.all, files [[lid full (nat:web (get:web i.all 'size'))] files])
  ::
      %link
    ?:  =(~ files.scan)  hc
    ?:  bad
      scan-past:(scan-err (rap 3 path:(snag 0 files.scan) ': ' (str:web (get:web j 'error')) ~))
    =.  link.scan  [(str:web (get:web j 'root')) (nat:web (get:web j 'len'))]
    (scan-ask %probe ['root' s+root.link.scan]~)
  ::
      %probe
    ?:  =(~ files.scan)  hc
    =/  f  (snag 0 files.scan)
    =/  info  ?:(bad ~ (info-of:web (base:web path.f) j))
    ::  the library may have gone in the meantime
    ?:  |(?=(~ info) !(~(has by paths) lid.f))
      =?  hc  ?=(~ info)  (scan-err (cat 3 path.f ': not a film that can be read'))
      =.  hc  (free root.link.scan)
      scan-past
    =/  old  (~(get by old.scan) [lid.f path.f])
    =/  was  ?~(old ~ (~(get by films) u.old))
    =/  iid=@t  (fall old (iid-of lid.f path.f))
    =/  added   ?~(was now.bowl added.u.was)
    =/  [title=@t year=(unit @ud)]  (title-at:web path.f)
    =/  it=item:sur
      :*  iid  lid.f  %movie  ~  ~  title  (sort-of:web title)  year  ~  ~  ~  ~  ~
          ''  ''  ''  ''  ms.u.info  height.u.info  added  ~
      ==
    =.  films  (~(put by films) iid [lid.f path.f root.link.scan len.f added u.info])
    =.  hc  (poke /void [%items ~[it] ~])
    =?  hc  ?=(^ was)  (free root.u.was)
    scan-past
  ==
::
::  answers from the media driver
::
++  take-media
  |=  [=wire code=@ud j=json]
  ^+  hc
  ?+  wire  hc
      [%scan @ @ ~]
    ?.  &(run.scan =(i.t.wire (scot %ud step.scan)))  hc
    (scan-got i.t.t.wire code j)
  ::
      [%list @ ~]
    =*  id  i.t.wire
    ?.  =(200 code)  (no id (media-why code j))
    =/  here=@t  (str:web (get:web j 'path'))
    =/  dirs=(list @t)
      %+  murn  (arr:web (get:web j 'entries'))
      |=  e=json
      =/  name  (str:web (get:web e 'name'))
      ?.(&((yes:web (get:web e 'dir')) !=('.' (end 3 name))) ~ `name)
    =?  tops  =('' here)  (silt dirs)
    ::  the app puts a slash before each name it shows
    =?  dirs  =('' here)  (turn dirs |=(p=@t ?:(=('/' (end 3 p)) (rsh 3 p) p)))
    =/  up=json
      ?:  =('' here)  ~
      s+?:((~(has in tops) here) '/' (parent:web here))
    %^  say  id  200
    %-  pairs:ej
    ~[['path' s+?:(=('' here) '/' here)] ['parent' up] ['dirs' (strs:ej (sort dirs aor))] ['more' b+(yes:web (get:web j 'more'))]]
  ::
      [%open @ ~]       (opened i.t.wire code j)
      [%pull @ @ ~]     (pulled i.t.wire i.t.t.wire code j)
      [%grant @ @ @ ~]  (granted (slav %p i.t.wire) i.t.t.wire i.t.t.t.wire code j)
  ==
::
::  playing
::
++  opt-num
  |=  j=json
  ^-  (unit @ud)
  ?.(?=([%n *] j) ~ `(nat:web j))
++  play-new
  |=  [id=@ta j=json]
  ^+  hc
  =/  r=ref:sur  (ref:dj (get:web j 'ref'))
  =/  key=@t     (str:web (get:web j 'ref'))
  =/  may  (scry /may/owner/(scot %p ship.r)/[iid.r]/play)
  ?.  (yes:web (get:web may 'ok'))  (deny id (str:web (get:web may 'reason')))
  =/  f  (~(get by films) iid.r)
  =/  far  !=(our.bowl ship.r)
  ?:  &(!far ?=(~ f))
    (no id 404 'missing' 'Kinora does not know the file of this title. Scan its library again.')
  =.  hc
    ?:  (lth ~(wyt by plays) max-plays)  hc
    =/  old  (sort ~(tap by plays) |=([a=[@ p=play] b=[@ p=play]] (lth last.p.a last.p.b)))
    ?~(old hc (end-play -.i.old))
  =/  seen=json
    %+  fall
      %+  roll  (arr:web (scry /watch/owner))
      |=  [w=json a=(unit json)]
      ?:(=(key (str:web (get:web w 'ref'))) `w a)
    ~
  =/  at=@ud
    ?^  a=(opt-num (get:web j 'at'))  u.a
    ?:((yes:web (get:web seen 'done')) 0 (nat:web (get:web seen 'pos')))
  =^  sid=@t  hc  rand
  =/  p=play
    :*  r  `id
        [(caps-of:web (get:web j 'caps')) (opt-num (get:web j 'height')) (opt-num (get:web j 'audio'))]
        (opt-num (get:web may 'height'))
        at  *info:web  ''  ~  ~  now.bowl  ~
    ==
  ?:  &(!far ?=(^ f))
    =.  plays  (~(put by plays) sid p(info info.u.f, root root.u.f))
    (open-it:arm sid)
  =.  plays  (~(put by plays) sid p)
  =.  hc  listen:arm
  =.  hc  (emit [%pass /late/[sid] %arvo %b %wait (add now.bowl patience)])
  (poke /void [%ask sid %owner ship.r %open sid iid.r %play want])
::
++  plan-of
  |=(p=play (decide:web info.p caps.ask.p height.ask.p most.p audio.ask.p))
++  open-it
  |=  sid=@t
  ^+  hc
  =/  p=play  (~(got by plays) sid)
  =/  plan    (plan-of p)
  =?  at.p  (gte (add at.p 1.000) ms.info.p)  0
  =.  plays  (~(put by plays) sid p)
  %^  media  /open/[sid]  %open
  :-  ['ttl' (numb:ej ttl)]
  ?:  ?=(%& -.plan)
    :~  ['type' s+p.plan]
        ?~(xfer.p ['root' s+root.p] ['xfer' (numb:ej u.xfer.p)])
    ==
  %+  weld
    ^-  (list [@t json])
    ?~(height.p.plan ~ ['height' (numb:ej u.height.p.plan)]~)
  ^-  (list [@t json])
  :~  ['root' s+root.p]  ['ms' (numb:ej ms.info.p)]
      ['start' (numb:ej at.p)]  ['audio' (numb:ej audio.p.plan)]
  ==
++  opened
  |=  [sid=@t code=@ud j=json]
  ^+  hc
  =/  token  (str:web (get:web j 'token'))
  =/  got    (~(get by plays) sid)
  ?~  got
    ::  the browser went away first
    ?.(=(200 code) hc (media /void %close ['token' s+token]~))
  =/  p=play  u.got
  =/  id  (fall eyre.p '')
  ?.  =(200 code)
    =.  hc  (end-play sid)
    (no id (media-why code j))
  =.  plays  (~(put by plays) sid p(eyre ~, token `token, last now.bowl))
  =/  plan   (plan-of p)
  =/  i=info:web  info.p
  =/  n=@ud  ?:(?=(%& -.plan) (first-audio:web audio.i) audio.p.plan)
  =/  heights=(list @ud)
    =/  all=(list @ud)
      [height.i (skim `(list @ud)`~[1.440 1.080 720 480 360] |=(h=@ud (lth h height.i)))]
    ?~  most.p  all
    (skim all |=(h=@ud (lte h u.most.p)))
  %^  say  id  200
  %-  pairs:ej
  :~  ['id' s+sid]
      ['mode' s+?:(?=(%& -.plan) 'direct' 'transcode')]
      ['url' (get:web j 'url')]
      ['at' (numb:ej at.p)]
      ['audio' ?~(audio.i ~ (numb:ej n))]
      ['sub' ~]  ['next' ~]  ['prev' ~]
      :-  'play'
      %-  pairs:ej
      :~  ['duration' (numb:ej ms.i)]  ['segs' a+~]
          ['heights' a+(turn heights numb:ej)]
          ['subs' a+~]  ['versions' a+~]  ['chapters' a+~]
          :+  'audio'  %a
          =/  k=@ud  0
          |-  ^-  (list json)
          ?~  audio.i  ~
          :_  $(audio.i t.audio.i, k +(k))
          =/  t=track:web  i.audio.i
          %-  pairs:ej
          :~  ['n' (numb:ej k)]  ['lang' s+lang.t]  ['title' s+title.t]
              ['codec' s+codec.t]  ['channels' (numb:ej channels.t)]
          ==
      ==
  ==
++  progress
  |=  [id=@ta sid=@t j=json]
  ^+  hc
  =/  got  (~(get by plays) sid)
  ?~  got  (no id 404 'missing' 'This player is closed.')
  =/  p=play  u.got
  ?^  over.p
    =.  hc  (end-play sid)
    (deny id ?:(?=(%stopped u.over.p) %stopped %revoked))
  ::  a share, a rating or a limit may have changed since
  ?.  (yes:web (get:web (scry /may/owner/(scot %p ship.ref.p)/[iid.ref.p]/play) 'ok'))
    =.  hc  (end-play sid)
    (deny id %stopped)
  =/  len  ms.info.p
  =/  pos  ?:(=(s+'ended' (get:web j 'state')) len (min len (nat:web (get:web j 'pos'))))
  =.  plays  (~(put by plays) sid p(last now.bowl))
  (poke /act/[id] [%progress %owner ref.p pos len])
::
++  end-play
  |=  sid=@t
  ^+  hc
  =/  got  (~(get by plays) sid)
  ?~  got  hc
  =/  p=play  u.got
  =.  plays  (~(del by plays) sid)
  =?  hc  ?=(^ token.p)  (media /void %close ['token' s+u.token.p]~)
  ::  ponytail: pulls are counted from 1 again after a restart of Vere, so
  ::  the end of an old player could cancel a new pull. The friend's film
  ::  then stops and plays again when it is opened again.
  =?  hc  ?=(^ xfer.p)   (media /void %cancel ['id' (numb:ej u.xfer.p)]~)
  =.  hc  (free root.p)
  ?:  |(=(our.bowl ship.ref.p) ?=(^ over.p))  hc
  =^  ask=@t  hc  rand
  (poke /void [%ask ask %owner ship.ref.p %close sid])
++  late
  |=  sid=@t
  ^+  hc
  =/  got  (~(get by plays) sid)
  ?~  got  hc
  ?~  eyre.u.got  hc
  =.  hc  (end-play sid)
  (no u.eyre.u.got 504 'offline' 'The other ship does not answer.')
::
::  from the agent
::
++  take-update
  |=  u=update:sur
  ^+  hc
  ?+  -.u  hc
      %serve   (serve id.u ship.u op.u limits.u)
      %answer  (answer id.u result.u)
      %stop
    =.  hc  (ungrant ship.u sid.u)
    =/  p  (~(get by plays) sid.u)
    ?.  &(?=(^ p) =(ship.u ship.ref.u.p))  hc
    (finish sid.u why.u)
  ::
      %revoke
    ?:  mine.u
      =/  l  (skim ~(tap in ~(key by grants)) |=([s=ship *] =(s ship.u)))
      |-  ^+  hc
      ?~(l hc $(l t.l, hc (ungrant i.l)))
    =/  l  (skim ~(tap by plays) |=([* p=play] =(ship.u ship.ref.p)))
    |-  ^+  hc
    ?~(l hc $(l t.l, hc (finish -.i.l %revoked)))
  ==
::  a friend ended it. The picture stops, and the next report hears why.
::
++  finish
  |=  [sid=@t why=reason:sur]
  ^+  hc
  =/  got  (~(get by plays) sid)
  ?~  got  hc
  =/  p=play  u.got
  ?^  eyre.p
    =.  plays  (~(put by plays) sid p(over `why))
    (deny:(end-play sid) u.eyre.p why)
  =?  hc  ?=(^ token.p)  (media /void %close ['token' s+u.token.p]~)
  hc(plays (~(put by plays) sid p(over `why, token ~)))
::
::  a friend's film, for our browser
::
++  answer
  |=  [ask=@t res=result:sur]
  ^+  hc
  =/  m  (~(get by more) ask)
  ?^  m
    =.  more  (~(del by more) ask)
    ?.  &(?=(%| -.res) !?=(?(%busy %offline %error) p.res))  hc
    (finish u.m p.res)
  =/  got  (~(get by plays) ask)
  ?~  got  hc
  =/  p=play  u.got
  ?~  eyre.p  hc
  ?.  =('' root.p)  hc
  =*  id  u.eyre.p
  ?:  ?=(%| -.res)
    =.  plays  (~(del by plays) ask)
    (deny id p.res)
  =/  quit
    |=  [code=@ud error=@t message=@t]
    =.  hc  (end-play ask)
    (no id code error message)
  =/  j=json  (fall (de:json:html p.res) ~)
  =/  w=json  (get:web j 'whole')
  ?:  =(s+'height' (get:web j 'why'))
    (quit 501 'gateway' 'This friend limits the picture size. That needs the Kinora gateway on their ship.')
  =/  root=@t  (str:web (get:web w 'root'))
  ?.  &(!=('' root) ((sane %ta) root))
    (quit 501 'gateway' 'This friend uses the Kinora gateway. To watch from there, your ship needs the gateway too.')
  ::  +probe-json names a webm as one, so the name here only lets it through
  =/  i  (info-of:web 'x.webm' (get:web j 'probe'))
  ?~  i  (quit 502 'error' 'The other ship did not say what is in this film.')
  =.  info.p  u.i
  =/  plan  (plan-of p)
  ?:  ?=(%| -.plan)
    (quit 501 'convert' 'Your browser cannot play this film as it is. A film from a friend cannot be converted without the Kinora gateway yet.')
  =.  plays  (~(put by plays) ask p(root root))
  %^  media  /pull/[ask]/[root]  %pull
  :~  ['peer' (ship:ej ship.ref.p)]  ['root' s+root]
      ['grant_id' (get:web w 'grant')]  ['ticket' (get:web w 'ticket')]
      ['len' (get:web w 'len')]
  ==
++  pulled
  |=  [sid=@t root=@t code=@ud j=json]
  ^+  hc
  =/  got  (~(get by plays) sid)
  =/  id=@ud  (nat:web (get:web j 'id'))
  ?~  got
    ?.  =(200 code)  hc
    (free:(media /void %cancel ['id' (numb:ej id)]~) root)
  ?.  =(200 code)
    =/  to  eyre.u.got
    =.  hc  (end-play sid)
    ?~(to hc (no u.to (media-why code j)))
  =.  plays  (~(put by plays) sid u.got(xfer `id))
  (open-it sid)
::
::  our film, for a friend
::
++  tell
  |=  [ask=@t who=ship res=result:sur]
  (poke /void [%serve ask who res])
++  ungrant
  |=  [who=ship sid=@t]
  ^+  hc
  =/  g  (~(get by grants) [who sid])
  ?~  g  hc
  =.  grants  (~(del by grants) [who sid])
  (media /void %revoke ['grant_id' s+id.u.g]~)
++  serve
  |=  [ask=@t who=ship o=op:sur lim=limits:sur]
  ^+  hc
  ::  with no films of ours a gateway runs here, and it answers
  ?:  =(~ films)  hc
  ?-    -.o
      %art    (tell ask who |+%missing)
      %close  (tell:(ungrant who sid.o) ask who &+'{}')
      %more
    =/  g  (~(get by grants) [who sid.o])
    ?~  g  (tell ask who |+%stopped)
    =.  grants  (~(put by grants) [who sid.o] u.g(last now.bowl))
    (tell ask who &+'{}')
  ::
      %open
    ?.  (yes:web (get:web (fall (de:json:html want.o) ~) 'whole'))
      (tell ask who |+%offline)
    ?.  ?=(%play what.o)  (tell ask who |+%downloads)
    =/  f  (~(get by films) iid.o)
    ?~  f  (tell ask who |+%missing)
    ?:  &(?=(^ height.lim) (gth height.info.u.f u.height.lim))
      (tell ask who &+'{"why":"height"}')
    =.  hc  (ungrant who sid.o)
    =/  rift
      .^((unit @ud) %j /(scot %p our.bowl)/ryft/(scot %da now.bowl)/(scot %p who))
    %^  media  /grant/(scot %p who)/[sid.o]/[ask]  %grant
    :~  ['root' s+root.u.f]  ['peer' (ship:ej who)]
        ['rift' (numb:ej (fall rift 0))]  ['ttl' (numb:ej grant-ttl)]
    ==
  ==
++  granted
  |=  [who=ship sid=@t ask=@t code=@ud j=json]
  ^+  hc
  ?.  =(200 code)
    (tell ask who |+?:(?=(?(%429 %503) code) %busy %error))
  =/  root  (str:web (get:web j 'root'))
  =/  id    (str:web (get:web j 'grant_id'))
  =/  f     (skim ~(val by films) |=(f=film =(root root.f)))
  ?~  f
    (tell:(media /void %revoke ['grant_id' s+id]~) ask who |+%missing)
  =.  grants  (~(put by grants) [who sid] [id now.bowl])
  %-  tell:arm
  :+  ask  who
  :-  %&
  %-  en:json:html
  %-  pairs:ej
  :~  ['probe' (probe-json:web info.i.f)]
      :-  'whole'
      %-  pairs:ej
      :~  ['root' s+root]  ['len' (get:web j 'len')]
          ['grant' s+id]  ['ticket' (get:web j 'ticket')]
      ==
  ==
::
::  every minute while something plays, here or at a friend's
::
++  sweep
  ^+  hc
  =.  tick  |
  =.  more  ~
  =/  all  ~(tap by plays)
  =.  hc
    |-  ^+  hc
    ?~  all  hc
    =/  [sid=@t p=play]  i.all
    ?:  (gth now.bowl (add last.p idle))  $(all t.all, hc (end-play sid))
    ?:  |(=(our.bowl ship.ref.p) ?=(^ over.p) ?=(^ eyre.p))  $(all t.all)
    =^  ask=@t  hc  rand
    =.  more  (~(put by more) ask sid)
    $(all t.all, hc (poke /void [%ask ask %owner ship.ref.p %more sid want]))
  =/  old
    %+  skim  ~(tap by grants)
    |=([* g=[id=@t last=@da]] (gth now.bowl (add last.g lease)))
  =.  hc
    |-  ^+  hc
    ?~(old hc $(old t.old, hc (ungrant -.i.old)))
  arm
--
