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
--
