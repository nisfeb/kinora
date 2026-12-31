::  tests for the agent that runs Kinora with no gateway. No ship is needed.
::
/-  sur=kinora
/+  *test-agent
/=  agent  /app/kinora-web
|%
++  root  '0v5.abcde'
++  j     |=(t=@t (need (de:json:html t)))
++  req
  |=  [mine=? verb=@t url=@t body=@t]
  ^-  inbound-request:eyre
  =/  r=inbound-request:eyre  *inbound-request:eyre
  %=  r
    authenticated        mine
    method.request       ;;(method:^http verb)
    url.request          url
    header-list.request  ['x-kinora' '1']~
    body.request         `(as-octs:mimes:html body)
  ==
++  http
  |=  [mine=? verb=@t url=@t body=@t]
  (do-poke %handle-http-request !>([~.id (req mine verb url body)]))
::  what the media driver says to one of our requests
::
++  driver
  |=  [=wire code=@ud body=@t]
  %+  do-arvo  wire
  ^-  sign-arvo
  :+  %iris  %http-response
  [%finished [code ~] `['application/json' (as-octs:mimes:html body)]]
++  codes
  |=  caz=(list card)
  ^-  (list @ud)
  %+  murn  caz
  |=  c=card
  ?.  ?=([%give %fact * %http-response-header *] c)  ~
  `status-code:!<(response-header:^http q.cage.p.c)
::  the driver's operations that these cards ask for, with their wires
::
++  asks
  |=  caz=(list card)
  ^-  (list [wire @t])
  %+  murn  caz
  |=  c=card
  ?.  ?=([%pass * %arvo %i %request *] c)  ~
  `[p.c url.request.q.c]
++  bodies
  |=  caz=(list card)
  ^-  (list @t)
  %+  murn  caz
  |=  c=card
  ?.  ?=([%give %fact * %http-response-data *] c)  ~
  =/  u  !<((unit octs) q.cage.p.c)
  ?~(u ~ `q.u.u)
++  has
  |=  [hay=@t ned=@t]
  ^-  ?
  ?=(^ (find (trip ned) (trip hay)))
++  acts
  |=  caz=(list card)
  ^-  (list action:sur)
  %+  murn  caz
  |=  c=card
  ?.  ?=([%pass * %agent * %poke %kinora-action *] c)  ~
  `!<(action:sur q.cage.task.q.c)
::  a font whose last two bytes are zero
::
++  font  `octs`[4 0x7877]
++  start
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  (jab-bowl |=(b=bowl b(our ~fed, src ~fed, now ~2026.6.1)))
  ;<  ~  bind:m
    %-  set-scry-gate
    |=  p=path
    ?+  p  ~
      [%gx @ %kinora @ %catalog *]  `!>((j '{"libs":{},"items":[]}'))
      [%gx @ %kinora @ %shares *]   `!>((j '{"~pel":{"limits":{"folders":["p4x8d2m9q1zt"]}}}'))
      [%gx @ %kinora @ %may *]      `!>((j '{"ok":true}'))
      [%gx @ %kinora @ %watch *]    `!>((j '[]'))
      [%j @ %ryft *]                `!>(`(unit @ud)``0)
      [%cu @ @ @ %web %a %woff2 ~]  `!>(&)
      [%cx @ @ @ %web %a %woff2 ~]  `!>(font)
    ==
  ;<  caz=(list card)  bind:m  (do-init %kinora-web agent)
  (pure:m ~)
::  one film, found by a scan
::
++  scanned
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Films","kind":"movie","paths":["/m"]}')
  ;<  ~  bind:m  (ex-equal !>((asks a)) !>(`(list [wire @t])`[/scan/2/list 'http://media.vere.internal/list']~))
  ;<  b=(list card)  bind:m
    (driver /scan/2/list 200 '{"path":"/m","entries":[{"name":"Big Film (2001).mp4","size":9},{"name":"notes.txt","size":1}],"more":false}')
  ;<  ~  bind:m  (ex-equal !>((asks b)) !>(`(list [wire @t])`[/scan/3/link 'http://media.vere.internal/link']~))
  ::  an answer to an older step changes nothing
  ;<  c=(list card)  bind:m  (driver /scan/2/link 200 '{"root":"0v1","len":9}')
  ;<  ~  bind:m  (ex-cards c ~)
  ;<  d=(list card)  bind:m  (driver /scan/3/link 200 (rap 3 '{"root":"' root '","len":9}' ~))
  ;<  ~  bind:m  (ex-equal !>((asks d)) !>(`(list [wire @t])`[/scan/4/probe 'http://media.vere.internal/probe']~))
  ;<  e=(list card)  bind:m
    (driver /scan/4/probe 200 '{"format":{"format_name":"mov,mp4","duration":"60.0"},"streams":[{"codec_type":"video","codec_name":"h264","width":1280,"height":720,"pix_fmt":"yuv420p"}]}')
  =/  l  (acts e)
  ;<  ~  bind:m  (ex-equal !>((lent l)) !>(1))
  =/  it=item:sur
    =/  a  (snag 0 l)
    ?>(?=([%items [* ~] ~] a) i.set.a)
  ;<  ~  bind:m  (ex-equal !>([title.it year.it]) !>(['Big Film' `(unit @ud)``2.001]))
  (pure:m ~)
++  test-stranger
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m  (http | 'GET' '/apps/kinora' '')
  ;<  ~  bind:m  (ex-equal !>((codes a)) !>(`(list @ud)`~[303]))
  ;<  b=(list card)  bind:m  (http | 'GET' '/apps/kinora/api/home' '')
  ;<  ~  bind:m  (ex-equal !>((codes b)) !>(`(list @ud)`~[401]))
  ::  another ship that says it is signed in
  ;<  ~  bind:m  (set-src ~pel)
  ;<  c=(list card)  bind:m  (http & 'POST' '/apps/kinora/api/admin/scan' '{}')
  (ex-equal !>((codes c)) !>(`(list @ud)`~[401]))
::  a request of the owner with no x-kinora header is not from the app
::
++  bare
  |=  [verb=@t url=@t]
  =/  r  (req & verb url '{}')
  (do-poke %handle-http-request !>([~.id r(header-list.request ~)]))
++  test-no-header
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m  (bare 'POST' '/apps/kinora/api/admin/scan')
  ;<  ~  bind:m  (ex-equal !>((codes a)) !>(`(list @ud)`~[403]))
  ;<  b=(list card)  bind:m  (bare 'DELETE' '/apps/kinora/api/admin/libraries/films')
  ;<  ~  bind:m  (ex-equal !>((codes b)) !>(`(list @ud)`~[403]))
  ;<  c=(list card)  bind:m  (bare 'POST' '/apps/kinora/api/play/x/progress')
  ;<  ~  bind:m  (ex-equal !>((codes c)) !>(`(list @ud)`~[403]))
  ::  only the stop of one player is let through, for sendBeacon
  ;<  d=(list card)  bind:m  (bare 'POST' '/apps/kinora/api/play/x/stop')
  ;<  ~  bind:m  (ex-equal !>(?=([%403 *] (codes d))) !>(|))
  ;<  e=(list card)  bind:m  (bare 'POST' '/apps/kinora/api/play/x/more')
  ;<  ~  bind:m  (ex-equal !>((codes e)) !>(`(list @ud)`~[403]))
  ::  and with the header the same request is taken
  ;<  f=(list card)  bind:m  (http & 'POST' '/apps/kinora/api/admin/scan' '{}')
  (ex-equal !>(?=([%403 *] (codes f))) !>(|))
::  music needs the gateway: a friend's music library is not a tab
::
++  test-no-music-tab
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  ~  bind:m
    %-  set-scry-gate
    |=  p=path
    ?+  p  ~
      [%gx @ %kinora @ %catalog *]  `!>((j '{"libs":{"f":{"name":"Films","kind":"movie"}},"items":[]}'))
      [%gx @ %kinora @ %shelves *]
        `!>((j '{"~pel":{"libs":{"m":{"name":"Songs","kind":"music"},"s":{"name":"Shows","kind":"show"},"e":{"name":"Empty","kind":"movie"}},"items":[{"id":"x","lib":"s","kind":"show","title":"X","sort":"","added":1}]}}'))
      [%gx @ %kinora @ %visible *]  `!>((j '{"refs":["~pel:x"]}'))
      [%gx @ %kinora @ %lists *]    `!>((j '{"later":[]}'))
      [%gx @ %kinora @ %watch *]    `!>((j '[]'))
    ==
  ;<  a=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/libraries' '')
  =/  b=@t  (snag 0 (bodies a))
  ;<  ~  bind:m  (ex-equal !>((has b 'Films')) !>(&))
  ;<  ~  bind:m  (ex-equal !>((has b 'Shows')) !>(&))
  ;<  ~  bind:m  (ex-equal !>((has b 'Empty')) !>(|))
  (ex-equal !>((has b 'Songs')) !>(|))
::  the film of one scan, left in place when the folder lists empty
::
++  test-empty
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  scanned
  ;<  a=(list card)  bind:m  (http & 'POST' '/apps/kinora/api/admin/scan' '{}')
  ;<  ~  bind:m  (ex-equal !>((asks a)) !>(`(list [wire @t])`[/scan/6/list 'http://media.vere.internal/list']~))
  ;<  b=(list card)  bind:m
    (driver /scan/6/list 200 '{"path":"/m","entries":[],"more":false}')
  ::  an empty folder must not delete the film
  ;<  ~  bind:m  (ex-equal !>((lent (acts b))) !>(0))
  ;<  c=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/admin/scan' '')
  ;<  ~  bind:m  (ex-equal !>((has (snag 0 (bodies c)) 'films are kept')) !>(&))
  ::  the film is still known: the next scan sees it again and does not probe it
  ;<  d=(list card)  bind:m  (http & 'POST' '/apps/kinora/api/admin/scan' '{}')
  ;<  e=(list card)  bind:m
    (driver /scan/8/list 200 '{"path":"/m","entries":[{"name":"Big Film (2001).mp4","size":9}],"more":false}')
  ;<  ~  bind:m  (ex-equal !>((asks e)) !>(`(list [wire @t])`~))
  (ex-equal !>((lent (acts e))) !>(0))
::  the films that are gone are deleted, when the folder has others
::
++  test-gone
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  scanned
  ;<  a=(list card)  bind:m  (http & 'POST' '/apps/kinora/api/admin/scan' '{}')
  ;<  b=(list card)  bind:m
    (driver /scan/6/list 200 '{"path":"/m","entries":[{"name":"Other (2002).mp4","size":5}],"more":false}')
  ;<  c=(list card)  bind:m  (driver /scan/7/link 200 '{"root":"0v2","len":5}')
  ;<  d=(list card)  bind:m
    (driver /scan/8/probe 200 '{"format":{"format_name":"mov,mp4","duration":"60.0"},"streams":[{"codec_type":"video","codec_name":"h264","width":1280,"height":720,"pix_fmt":"yuv420p"}]}')
  =/  l  (acts d)
  ;<  ~  bind:m  (ex-equal !>((lent l)) !>(2))
  =/  del=(list @t)
    =/  x  (snag 1 l)
    ?>(?=([%items * *] x) del.x)
  =/  new=@t
    =/  x  (snag 0 l)
    ?>(?=([%items [* ~] ~] x) iid.i.set.x)
  ;<  ~  bind:m  (ex-equal !>((lent del)) !>(1))
  ;<  ~  bind:m  (ex-equal !>(!=(new (snag 0 del))) !>(&))
  ::  and its file is let go
  (ex-equal !>((turn (asks d) |=([* u=@t] u))) !>(`(list @t)`['http://media.vere.internal/drop']~))
::  a folder that cannot be read keeps only the films that are in it
::
++  test-dark
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  =/  film=@t  '{"format":{"format_name":"mov,mp4","duration":"60.0"},"streams":[{"codec_type":"video","codec_name":"h264","width":1280,"height":720,"pix_fmt":"yuv420p"}]}'
  ;<  ~  bind:m  scanned
  ::  a second film, in a folder of its own
  ;<  a=(list card)  bind:m  (http & 'POST' '/apps/kinora/api/admin/scan' '{}')
  ;<  a=(list card)  bind:m
    (driver /scan/6/list 200 '{"path":"/m","entries":[{"name":"Big Film (2001).mp4","size":9},{"name":"Sub","dir":true}],"more":false}')
  ;<  a=(list card)  bind:m
    (driver /scan/7/list 200 '{"path":"/m/Sub","entries":[{"name":"In (2003).mp4","size":7}],"more":false}')
  ;<  a=(list card)  bind:m  (driver /scan/8/link 200 '{"root":"0v3","len":7}')
  ;<  a=(list card)  bind:m  (driver /scan/9/probe 200 film)
  ;<  ~  bind:m  (ex-equal !>((lent (acts a))) !>(1))
  ::  the first film is gone, and the folder of the second does not open
  ;<  a=(list card)  bind:m  (http & 'POST' '/apps/kinora/api/admin/scan' '{}')
  ;<  a=(list card)  bind:m
    (driver /scan/11/list 200 '{"path":"/m","entries":[{"name":"Other (2002).mp4","size":5},{"name":"Sub","dir":true}],"more":false,"skipped":1}')
  ;<  a=(list card)  bind:m  (driver /scan/12/link 200 '{"root":"0v2","len":5}')
  ;<  a=(list card)  bind:m  (driver /scan/13/probe 200 film)
  ;<  a=(list card)  bind:m  (driver /scan/14/list 404 '{"error":"cannot open"}')
  ;<  ~  bind:m
    %+  ex-equal  !>((turn (acts a) |=(x=action:sur ?>(?=([%items * *] x) (lent del.x)))))
    !>(`(list @ud)`~[1])
  (ex-equal !>((turn (asks a) |=([* u=@t] u))) !>(`(list @t)`['http://media.vere.internal/drop']~))
::  a library that is removed and added again keeps the id of a film
::
++  test-same-id
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  scanned
  ;<  a=(list card)  bind:m  (http & 'DELETE' '/apps/kinora/api/admin/libraries/films' '')
  ;<  b=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Films","kind":"movie","paths":["/m"]}')
  ;<  c=(list card)  bind:m
    (driver /scan/6/list 200 '{"path":"/m","entries":[{"name":"Big Film (2001).mp4","size":9}],"more":false}')
  ;<  d=(list card)  bind:m  (driver /scan/7/link 200 (rap 3 '{"root":"' root '","len":9}' ~))
  ;<  e=(list card)  bind:m
    (driver /scan/8/probe 200 '{"format":{"format_name":"mov,mp4","duration":"60.0"},"streams":[{"codec_type":"video","codec_name":"h264","width":1280,"height":720,"pix_fmt":"yuv420p"}]}')
  =/  l  (acts e)
  ;<  ~  bind:m  (ex-equal !>((lent l)) !>(1))
  =/  x  (snag 0 l)
  ?>  ?=([%items [* ~] ~] x)
  %+  ex-equal  !>(iid.i.set.x)
  !>((en:base16:mimes:html 16 (end 7 (shax (jam ['films' '/m/Big Film (2001).mp4'])))))
::  a link back into the folder lists the same films again
::
++  test-link
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Films","kind":"movie","paths":["/m"]}')
  ;<  b=(list card)  bind:m
    (driver /scan/2/list 200 '{"path":"/m","entries":[{"name":"self","dir":true,"size":0},{"name":"Big Film (2001).mp4","size":9}],"more":false}')
  ;<  c=(list card)  bind:m  (driver /scan/3/link 200 (rap 3 '{"root":"' root '","len":9}' ~))
  ;<  d=(list card)  bind:m
    (driver /scan/4/probe 200 '{"format":{"format_name":"mov,mp4","duration":"60.0"},"streams":[{"codec_type":"video","codec_name":"h264","width":1280,"height":720,"pix_fmt":"yuv420p"}]}')
  ;<  ~  bind:m  (ex-equal !>((asks d)) !>(`(list [wire @t])`[/scan/5/list 'http://media.vere.internal/list']~))
  ::  the real path of /m/self is /m again
  ;<  e=(list card)  bind:m
    (driver /scan/5/list 200 '{"path":"/m","entries":[{"name":"self","dir":true,"size":0},{"name":"Big Film (2001).mp4","size":9}],"more":false}')
  ;<  ~  bind:m  (ex-equal !>((asks e)) !>(`(list [wire @t])`~))
  (ex-equal !>((lent (acts e))) !>(0))
::  a folder given twice lists the same files twice
::
++  test-twice
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Films","kind":"movie","paths":["/m","/m"]}')
  ;<  b=(list card)  bind:m
    (driver /scan/2/list 200 '{"entries":[{"name":"Big Film (2001).mp4","size":9}],"more":false}')
  ;<  c=(list card)  bind:m  (driver /scan/3/link 200 (rap 3 '{"root":"' root '","len":9}' ~))
  ;<  d=(list card)  bind:m
    (driver /scan/4/probe 200 '{"format":{"format_name":"mov,mp4","duration":"60.0"},"streams":[{"codec_type":"video","codec_name":"h264","width":1280,"height":720,"pix_fmt":"yuv420p"}]}')
  ;<  e=(list card)  bind:m
    (driver /scan/5/list 200 '{"entries":[{"name":"Big Film (2001).mp4","size":9}],"more":false}')
  ;<  ~  bind:m  (ex-equal !>((asks e)) !>(`(list [wire @t])`~))
  (ex-equal !>((lent (acts e))) !>(0))
::  names that are not text are counted
::
++  test-skipped
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Films","kind":"movie","paths":["/m"]}')
  ;<  b=(list card)  bind:m  (driver /scan/2/list 200 '{"path":"/m","entries":[],"more":false,"skipped":2}')
  ;<  c=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/admin/scan' '')
  (ex-equal !>((has (snag 0 (bodies c)) '2 names are not text')) !>(&))
::  a driver that did not answer is not a missing driver
::
++  test-cancel
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Films","kind":"movie","paths":["/m"]}')
  ;<  b=(list card)  bind:m  (do-arvo /scan/2/list `sign-arvo`[%iris %http-response %cancel ~])
  ;<  c=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/admin/scan' '')
  =/  body  (snag 0 (bodies c))
  ;<  ~  bind:m  (ex-equal !>((has body 'did not answer')) !>(&))
  (ex-equal !>(!(has body 'cannot read media files')) !>(&))
::  a Vere with no driver: Iris answers for a host that is not there
::
++  test-no-driver
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/admin/folders?path=/m' '')
  ;<  b=(list card)  bind:m
    (do-arvo /list/id `sign-arvo`[%iris %http-response %finished [504 ~] ~])
  (ex-equal !>((has (snag 0 (bodies b)) 'cannot read media files')) !>(&))
::  the folder picker says that a folder was cut
::
++  test-more
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/admin/folders?path=/m' '')
  ;<  b=(list card)  bind:m  (driver /list/id 200 '{"path":"/m","entries":[],"more":true}')
  (ex-equal !>((has (snag 0 (bodies b)) '"more":true')) !>(&))
::  a sample or a trailer is not a film
::
++  test-sample
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Films","kind":"movie","paths":["/m"]}')
  ;<  b=(list card)  bind:m
    (driver /scan/2/list 200 '{"path":"/m","entries":[{"name":"Film (2001)-sample.mkv","size":9},{"name":"Film-trailer.mp4","size":9}],"more":false}')
  (ex-equal !>((asks b)) !>(`(list [wire @t])`~))
::  no total is known while the walk goes one folder at a time
::
++  test-total
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Films","kind":"movie","paths":["/m"]}')
  ;<  b=(list card)  bind:m
    (driver /scan/2/list 200 '{"path":"/m","entries":[{"name":"A (2001).mp4","size":9},{"name":"B (2002).mp4","size":9}],"more":false}')
  ;<  c=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/admin/scan' '')
  (ex-equal !>((has (snag 0 (bodies c)) '"total":0')) !>(&))
::  a folder of another library, or inside it, or around it, is refused
::
++  test-overlap
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  scanned
  ;<  a=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Kids","kind":"movie","paths":["/m/kids"]}')
  ;<  b=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"All","kind":"movie","paths":["/"]}')
  ;<  c=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Same","kind":"movie","paths":["/m"]}')
  ;<  e=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/admin/libraries' '{"name":"Other","kind":"movie","paths":["/mm"]}')
  %+  ex-equal  !>([(codes a) (codes c) (codes e)])
  !>(`[(list @ud) (list @ud) (list @ud)]`[~[409] ~[409] ~])
::  a font is sent with the zero bytes at its end
::
++  test-font
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m  (http & 'GET' '/apps/kinora/a.woff2' '')
  =/  sent=(list (unit octs))
    %+  murn  a
    |=  c=card
    ?.  ?=([%give %fact * %http-response-data *] c)  ~
    `!<((unit octs) q.cage.p.c)
  (ex-equal !>(sent) !>(`(list (unit octs))`~[`font]))
::  a catalog of our films with these titles, and the shelves of friends
::
++  stage
  |=  [l=(list @t) shelves=json lists=json]
  (stage-w l shelves lists (j '[]'))
++  stage-w
  |=  [l=(list @t) shelves=json lists=json watch=json]
  =/  m  (mare ,~)
  ^-  form:m
  =/  film
    |=  t=@t
    %-  pairs:enjs:format
    :~  ['id' s+t]  ['lib' s+'m']  ['kind' s+'movie']  ['title' s+t]  ['sort' s+'']
        ['added' (numb:enjs:format (met 3 t))]
    ==
  =/  cat=json  (pairs:enjs:format ~[['libs' o+~] ['items' a+(turn l film)]])
  =/  refs=json
    (pairs:enjs:format ~[['refs' a+(turn l |=(t=@t s+(rap 3 '~fed:' t ~)))]])
  ;<  ~  bind:m  (jab-bowl |=(b=bowl b(our ~fed, src ~fed, now ~2026.6.1)))
  ;<  ~  bind:m
    %-  set-scry-gate
    |=  p=path
    ?+  p  ~
      [%gx @ %kinora @ %catalog *]  `!>(cat)
      [%gx @ %kinora @ %shelves *]  `!>(shelves)
      [%gx @ %kinora @ %visible *]  `!>(refs)
      [%gx @ %kinora @ %may *]      `!>((j '{"ok":true}'))
      [%gx @ %kinora @ %watch *]    `!>(watch)
      [%gx @ %kinora @ %lists *]    `!>(lists)
      [%j @ %ryft *]                `!>(`(unit @ud)``0)
    ==
  ;<  *  bind:m  (do-init %kinora-web agent)
  (pure:m ~)
++  nolists  (j '{"later":[],"playlists":{}}')
++  titles
  |=  b=@t
  ^-  (list @t)
  =/  r  (need (de:json:html b))
  ?>  ?=([%o *] r)
  =/  a  (~(got by p.r) 'items')
  ?>  ?=([%a *] a)
  %+  turn  p.a
  |=  c=json
  ?>  ?=([%o *] c)
  =/  t  (~(got by p.c) 'title')
  ?>(?=([%s *] t) p.t)
::  the order of the lists: newest first, and oldest first when asked
::
++  test-sorts-by-added
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  (stage ~['aaa' 'b' 'cc'] o+~ nolists)
  ;<  a=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/items?sort=added' '')
  ;<  b=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/items?sort=added&dir=asc' '')
  ;<  c=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/home' '')
  ;<  ~  bind:m  (ex-equal !>((turn (bodies a) titles)) !>(`(list (list @t))`~[~['aaa' 'cc' 'b']]))
  ;<  ~  bind:m  (ex-equal !>((turn (bodies b) titles)) !>(`(list (list @t))`~[~['b' 'cc' 'aaa']]))
  =/  t=tape  (trip (snag 0 (bodies c)))
  =/  at  |=(x=tape (need (find x t)))
  (ex-equal !>(&((lth (at "\"aaa\"") (at "\"cc\"")) (lth (at "\"cc\"") (at "\"b\"")))) !>(&))
::  F59: history is sorted on a key made once, newest first, and fast
::
++  test-history-sorts-fast
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  =/  n  4.000
  =/  ts=(list @t)  (turn (gulf 1 n) |=(i=@ud (crip (a-co:co i))))
  =/  w
    |=  i=@ud
    %-  pairs:enjs:format
    :~  ['ref' s+(rap 3 '~fed:' (crip (a-co:co i)) ~)]
        ['at' (numb:enjs:format (add 1.000.000 (mod (mul i 7.919) 10.007)))]
        ['done' b+&]
    ==
  ;<  ~  bind:m  (stage-w ts o+~ nolists a+(turn (gulf 1 n) w))
  ;<  a=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/history' '')
  =/  r  (need (de:json:html (snag 0 (bodies a))))
  ?>  ?=([%a *] r)
  =/  ats=(list @ud)
    %+  turn  p.r
    |=  c=json
    ?>  ?=([%o *] c)
    =/  v  (~(got by p.c) 'at')
    ?>(?=([%n *] v) (rash p.v dem))
  (ex-equal !>(=(ats (sort ats gth))) !>(&))
::  F27: an exact title and a title that starts so come first, before the cut
::
++  test-search-ranks-before-it-cuts
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  =/  noise=(list @t)
    (turn (gulf 10 59) |=(n=@ud (crip "A cup {(a-co:co n)}")))
  ;<  ~  bind:m  (stage (weld noise `(list @t)`~['Upside' 'Up']) o+~ nolists)
  ;<  a=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/search?q=up' '')
  =/  l  (turn (bodies a) titles)
  ?>  ?=([* ~] l)
  (ex-equal !>((scag 2 i.l)) !>(`(list @t)`~['Up' 'Upside']))
::  thousands of films with one key keep the order of their titles. This
::  holds the order only. The suite takes 8 s, and 20 s with a plain sort.
::
++  test-equal-keys-are-fast
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  =/  ts=(list @t)  (turn (gulf 1.001 7.000) |=(n=@ud (crip "A{(a-co:co n)}")))
  ;<  ~  bind:m  (stage ts o+~ nolists)
  ;<  a=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/search?q=a' '')
  ;<  b=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/items?sort=year&limit=3' '')
  ;<  c=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/items?sort=rating&limit=3' '')
  =/  f  |=(x=(list card) (turn (bodies x) |=(t=@t (scag 3 (titles t)))))
  =/  w=(list (list @t))  ~[~['A1001' 'A1002' 'A1003']]
  ;<  ~  bind:m  (ex-equal !>((f a)) !>(w))
  ;<  ~  bind:m  (ex-equal !>((f b)) !>(w))
  (ex-equal !>((f c)) !>(w))
::  G14: the playlist limits answer in words, they do not crash or nack
::
++  test-playlist-limits-answer
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  =/  full=json
    %-  pairs:enjs:format
    :~  ['later' a+~]
        :-  'playlists'
        %-  pairs:enjs:format
        %+  turn  (gulf 1 100)
        |=  n=@ud
        [(crip "p{(a-co:co n)}") (pairs:enjs:format ~[['name' s+'x'] ['items' a+~]])]
    ==
  =/  many=@t
    (crip "\{\"name\":\"x\",\"items\":[{(zing (reap 1.000 "0,"))}0]}")
  ;<  ~  bind:m  (stage ~ o+~ full)
  ;<  a=(list card)  bind:m  (http & 'PUT' '/apps/kinora/api/lists/p101' '{"name":"x","items":[]}')
  ;<  b=(list card)  bind:m  (http & 'PUT' '/apps/kinora/api/lists/p7' many)
  ;<  c=(list card)  bind:m  (http & 'PUT' '/apps/kinora/api/lists/p7' '{"name":" ","items":[]}')
  ;<  d=(list card)  bind:m  (http & 'PUT' '/apps/kinora/api/lists/p7' '{"name":"y","items":[]}')
  ;<  ~  bind:m  (ex-equal !>((codes a)) !>(`(list @ud)`~[409]))
  ;<  ~  bind:m  (ex-equal !>((codes b)) !>(`(list @ud)`~[409]))
  ;<  ~  bind:m  (ex-equal !>((codes c)) !>(`(list @ud)`~[400]))
  ;<  ~  bind:m  (ex-equal !>((lent (acts a))) !>(0))
  (ex-equal !>((lent (acts d))) !>(1))
::  G6: sharing with a comet needs the comet switch, and the answer says so
::
++  test-share-comet-needs-the-switch
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  =/  url=@t  (rap 3 '/apps/kinora/api/admin/shares/' (scot %p (bex 70)) ~)
  =/  lim=@t  '"limits":{"items":[],"unrated":false,"allow":[],"block":[],"downloads":false}'
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m  (http & 'PUT' url (rap 3 '{' lim ',"comet":false}' ~))
  ;<  b=(list card)  bind:m  (http & 'PUT' url (rap 3 '{' lim ',"comet":true}' ~))
  ;<  ~  bind:m  (ex-equal !>((codes a)) !>(`(list @ud)`~[400]))
  ;<  ~  bind:m  (ex-equal !>((lent (acts a))) !>(0))
  (ex-equal !>((lent (acts b))) !>(1))
::  a page that does not know folders keeps those that were granted
::
++  test-share-keeps-the-folders
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  =/  put
    |=  [who=@t more=@t]
    %^  http  &  'PUT'
    :-  (cat 3 '/apps/kinora/api/admin/shares/' who)
    (rap 3 '{"limits":{"items":[],"unrated":false,"allow":[],"block":[],"downloads":false' more '},"comet":false}' ~)
  =/  got
    |=  caz=(list card)
    ^-  (list (set @t))
    %+  murn  (acts caz)
    |=(a=action:sur ?.(?=(%share -.a) ~ `folders.limits.a))
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m  (put '~pel' '')
  ;<  b=(list card)  bind:m  (put '~pel' ',"folders":[]')
  ;<  c=(list card)  bind:m  (put '~pel' ',"folders":["aaaaaaaaaaa1"]')
  ;<  d=(list card)  bind:m  (put '~nec' '')
  ;<  ~  bind:m  (ex-equal !>((got a)) !>(`(list (set @t))`~[(sy ~['p4x8d2m9q1zt'])]))
  ;<  ~  bind:m  (ex-equal !>((got b)) !>(`(list (set @t))`~[~]))
  ;<  ~  bind:m  (ex-equal !>((got c)) !>(`(list (set @t))`~[(sy ~['aaaaaaaaaaa1'])]))
  (ex-equal !>((got d)) !>(`(list (set @t))`~[~]))
::  Eyre watches under the name of the visitor, a comet for a guest. A
::  watch that is refused shows a guest an error and not the way to sign in.
::
++  test-watch-guest
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  ~  bind:m  (set-src ~doznec-salfun-naptul-habrys--pinwyl-fidwed-dozreg-samzod)
  ;<  *  bind:m  (do-watch /http-response/id)
  ;<  a=(list card)  bind:m  (http | 'GET' '/apps/kinora/' '')
  ;<  b=(list card)  bind:m  (http | 'GET' '/apps/kinora/api/home' '')
  ;<  ~  bind:m  (ex-equal !>((codes a)) !>(`(list @ud)`~[303]))
  (ex-equal !>((codes b)) !>(`(list @ud)`~[401]))
::  the id of a request can be guessed, and Gall tells all who watch it. An
::  answer for the owner goes to nobody when another ship is there too.
::
++  test-watch-spy
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  own=bowl:gall  bind:m  get-bowl
  ;<  ~  bind:m  (set-src ~pel)
  ;<  *  bind:m  (do-watch /http-response/id)
  ;<  ~  bind:m  (set-src our.own)
  ;<  a=(list card)  bind:m  (http & 'GET' '/apps/kinora/api/admin/libraries' '')
  ;<  ~  bind:m  (ex-equal !>((codes a)) !>(`(list @ud)`~[503]))
  (ex-equal !>((bodies a)) !>(`(list @t)`~))
::  nor can a stranger answer a request of the owner's in the agent's name
::
++  test-poke-spy
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  own=bowl:gall  bind:m  get-bowl
  ;<  *  bind:m  (do-watch /http-response/id)
  ;<  *  bind:m  (http & 'GET' '/apps/kinora/api/admin/folders' '')
  ;<  ~  bind:m  (set-src ~pel)
  ;<  a=(list card)  bind:m  (http | 'GET' '/apps/kinora/api/home' '')
  ;<  b=(list card)  bind:m  (http | 'GET' '/none' '')
  ;<  ~  bind:m  (ex-cards a ~)
  (ex-cards b ~)
::  what another ship left behind goes when the next one comes, and nobody
::  can watch one path many times
::
++  test-watch-pile
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  own=bowl:gall  bind:m  get-bowl
  ;<  *  bind:m  (do-watch /http-response/mine)
  ;<  ~  bind:m  (set-src ~pel)
  ;<  *  bind:m  (do-watch /http-response/one)
  ;<  a=(list card)  bind:m  (do-watch /http-response/two)
  (ex-cards a (ex-card [%give %kick ~[/http-response/one] `~pel]) ~)
++  test-scan
  (eval-mare scanned)
::  Iris drops a request on a wire that is in use, so each has its own
::
++  test-wires
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  scanned
  ;<  a=(list card)  bind:m  (http & 'DELETE' '/apps/kinora/api/admin/libraries/films' '')
  =/  l  (asks a)
  ?>  ?=([* ~] l)
  ;<  ~  bind:m  (ex-equal !>(+.i.l) !>('http://media.vere.internal/drop'))
  (ex-equal !>(?=([%void @ ~] -.i.l)) !>(&))
::  what %kinora tells us, and the minute timer
::
++  hear   |=(u=update:sur (do-agent /gateway [~fed %kinora] %fact %kinora-update !>(u)))
++  sweep  (do-arvo /sweep %behn %wake ~)
++  served
  |=  caz=(list card)
  ^-  (list result:sur)
  (murn (acts caz) |=(a=action:sur ?.(?=(%serve -.a) ~ `result.a)))
++  urls   |=(caz=(list card) (turn (asks caz) |=([* u=@t] u)))
++  probe  '{"format":{"format_name":"mp4","duration":"60.0"},"streams":[{"codec_type":"video","codec_name":"h264","width":1280,"height":720,"pix_fmt":"yuv420p"}]}'
::  a friend's stream lives as long as the friend asks for more
::
++  test-host-lease
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  scanned
  ;<  =vase  bind:m  get-save
  =/  films  !<((map @t *) (slap vase [%wing ~[%films]]))
  =/  iid=@t  -:(snag 0 ~(tap by films))
  =/  lim=limits:sur  *limits:sur
  ;<  a=(list card)  bind:m  (hear %serve 'q1' ~pel [%open 's1' iid %play '{"whole":true}'] lim)
  =/  l  (asks a)
  ?>  ?=([* ~] l)
  ;<  ~  bind:m  (ex-equal !>(+.i.l) !>('http://media.vere.internal/grant'))
  ;<  b=(list card)  bind:m
    (driver -.i.l 200 (rap 3 '{"root":"' root '","grant_id":"g1","len":9,"ticket":"t"}' ~))
  ;<  ~  bind:m  (ex-equal !>(?=([[%& *] ~] (served b))) !>(&))
  ::  asked again after two minutes, so it is there after four
  ;<  ~  bind:m  (wait ~m2)
  ;<  c=(list card)  bind:m  (hear %serve 'q2' ~pel [%more 's1' ''] lim)
  ;<  ~  bind:m  (ex-equal !>(?=([[%& *] ~] (served c))) !>(&))
  ;<  ~  bind:m  (wait ~m2)
  ;<  d=(list card)  bind:m  sweep
  ;<  ~  bind:m  (ex-equal !>((urls d)) !>(`(list @t)`~))
  ::  then nothing more is heard
  ;<  ~  bind:m  (wait ~m2)
  ;<  e=(list card)  bind:m  sweep
  ;<  ~  bind:m  (ex-equal !>((urls e)) !>(`(list @t)`['http://media.vere.internal/revoke']~))
  ;<  f=(list card)  bind:m  (hear %serve 'q3' ~pel [%more 's1' ''] lim)
  (ex-equal !>((served f)) !>(`(list result:sur)`[|+%stopped]~))
::  our player of a friend's film asks each minute, and hears of the end
::
++  test-viewer-asks
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  start
  ;<  a=(list card)  bind:m
    (http & 'POST' '/apps/kinora/api/play' '{"ref":"~pel:film0001","at":0,"caps":{"h264":5.1,"aac":true,"maxHeight":2160}}')
  =/  l  (acts a)
  ?>  ?=([[%ask *] ~] l)
  =/  sid=@t  id.i.l
  ;<  b=(list card)  bind:m
    %^  hear  %answer  sid
    &+(rap 3 '{"probe":' probe ',"whole":{"root":"' root '","len":9,"grant":"g1","ticket":"t"}}' ~)
  =/  p  (asks b)
  ?>  ?=([* ~] p)
  ;<  ~  bind:m  (ex-equal !>(+.i.p) !>('http://media.vere.internal/pull'))
  ;<  c=(list card)  bind:m  (driver -.i.p 200 '{"id":1}')
  =/  o  (asks c)
  ?>  ?=([* ~] o)
  ;<  d=(list card)  bind:m  (driver -.i.o 200 '{"token":"tok","url":"/x"}')
  ;<  ~  bind:m  (ex-equal !>((codes d)) !>(`(list @ud)`~[200]))
  ::  each minute, and the timer is set again
  ;<  ~  bind:m  (wait ~m1)
  ;<  e=(list card)  bind:m  sweep
  =/  k  (acts e)
  ?>  ?=([[%ask *] ~] k)
  ;<  ~  bind:m  (ex-equal !>(op.i.k) !>(`op:sur`[%more sid '{"whole":true}']))
  ;<  ~  bind:m  (ex-equal !>((lien e |=(c=card ?=([%pass [%sweep ~] %arvo %b %wait *] c)))) !>(&))
  ::  a friend that is busy ends nothing
  ;<  f=(list card)  bind:m  (hear %answer id.i.k |+%busy)
  ;<  ~  bind:m  (ex-cards f ~)
  ;<  ~  bind:m  (wait ~m1)
  ;<  g=(list card)  bind:m  sweep
  =/  k  (acts g)
  ?>  ?=([[%ask *] ~] k)
  ;<  h=(list card)  bind:m  (hear %answer id.i.k |+%stopped)
  ;<  ~  bind:m  (ex-equal !>((urls h)) !>(`(list @t)`['http://media.vere.internal/close']~))
  ::  the browser went away: the film is let go
  ;<  ~  bind:m  (wait ~m6)
  ;<  i=(list card)  bind:m  sweep
  %+  ex-equal  !>((urls i))
  !>(`(list @t)`~['http://media.vere.internal/cancel' 'http://media.vere.internal/drop'])
::  the limits of a friend, and the end of one share
::
++  test-host-friends
  %-  eval-mare
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  scanned
  ;<  =vase  bind:m  get-save
  =/  films  !<((map @t *) (slap vase [%wing ~[%films]]))
  =/  iid=@t  -:(snag 0 ~(tap by films))
  =/  lim=limits:sur  *limits:sur
  ::  the film is 720 high: a lower limit says so and grants nothing
  ;<  a=(list card)  bind:m  (hear %serve 'q1' ~pel [%open 's1' iid %play '{"whole":true}'] lim(height `500))
  ;<  ~  bind:m  (ex-equal !>((served a)) !>(`(list result:sur)`[&+'{"why":"height"}']~))
  ;<  ~  bind:m  (ex-equal !>((asks a)) !>(`(list [wire @t])`~))
  ::  a want that is not the whole file is not served
  ;<  b=(list card)  bind:m  (hear %serve 'q2' ~pel [%open 's1' iid %play '{}'] lim)
  ;<  ~  bind:m  (ex-equal !>((served b)) !>(`(list result:sur)`[|+%offline]~))
  ::  two friends hold a grant each
  ;<  c=(list card)  bind:m  (hear %serve 'q3' ~pel [%open 's1' iid %play '{"whole":true}'] lim(height `720))
  =/  l  (asks c)
  ?>  ?=([* ~] l)
  ;<  x=(list card)  bind:m  (driver -.i.l 200 (rap 3 '{"root":"' root '","grant_id":"g1","len":9,"ticket":"t"}' ~))
  ;<  d=(list card)  bind:m  (hear %serve 'q4' ~nec [%open 's2' iid %play '{"whole":true}'] lim)
  =/  l  (asks d)
  ?>  ?=([* ~] l)
  ;<  x=(list card)  bind:m  (driver -.i.l 200 (rap 3 '{"root":"' root '","grant_id":"g2","len":9,"ticket":"t"}' ~))
  ::  the same friend opening again lets go of the grant it had
  ;<  e=(list card)  bind:m  (hear %serve 'q5' ~pel [%open 's1' iid %play '{"whole":true}'] lim)
  ;<  ~  bind:m  (ex-equal !>((urls e)) !>(`(list @t)`~['http://media.vere.internal/revoke' 'http://media.vere.internal/grant']))
  =/  l  (asks e)
  ?>  ?=([* * ~] l)
  ;<  x=(list card)  bind:m  (driver -.i.t.l 200 (rap 3 '{"root":"' root '","grant_id":"g3","len":9,"ticket":"t"}' ~))
  ::  the share of one ship ends: the other keeps its stream
  ;<  f=(list card)  bind:m  (do-agent /gateway [~fed %kinora] %fact %kinora-update !>(`update:sur`[%revoke ~pel &]))
  ;<  ~  bind:m  (ex-equal !>((urls f)) !>(`(list @t)`['http://media.vere.internal/revoke']~))
  ;<  g=(list card)  bind:m  (hear %serve 'q6' ~nec [%more 's2' ''] lim)
  ;<  ~  bind:m  (ex-equal !>(?=([[%& *] ~] (served g))) !>(&))
  ;<  h=(list card)  bind:m  (hear %serve 'q7' ~pel [%more 's1' ''] lim)
  (ex-equal !>((served h)) !>(`(list result:sur)`[|+%stopped]~))
--
