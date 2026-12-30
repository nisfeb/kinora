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
++  acts
  |=  caz=(list card)
  ^-  (list action:sur)
  %+  murn  caz
  |=  c=card
  ?.  ?=([%pass * %agent * %poke %kinora-action *] c)  ~
  `!<(action:sur q.cage.task.q.c)
++  start
  =/  m  (mare ,~)
  ^-  form:m
  ;<  ~  bind:m  (jab-bowl |=(b=bowl b(our ~fed, src ~fed, now ~2026.6.1)))
  ;<  ~  bind:m
    %-  set-scry-gate
    |=  p=path
    ?+  p  ~
      [%gx @ %kinora @ %catalog *]  `!>((j '{"libs":{},"items":[]}'))
      [%j @ %ryft *]                `!>(`(unit @ud)``0)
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
--
