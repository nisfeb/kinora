::  tests for lib/kinora-json: every action and update, awkward text, bad input
::
/-  sur=kinora
/+  *test, kinora-json
/=  ma  /mar/kinora/action
/=  mu  /mar/kinora/update
/=  mp  /mar/kinora/peer
/=  ms  /mar/kinora/shelf
|%
::  helpers
::
++  de  |=(t=@t ^-(json (need (de:json:html t))))
++  at  |=(m=@ud (from-unix-ms:chrono:userlib m))
++  act  |=(t=@t (action:dejs:kinora-json (de t)))
++  rep
  |=  [t=@t a=@t b=@t]
  ^-  @t
  =/  tp=tape  (trip t)
  =/  n=(unit @ud)  (find (trip a) tp)
  ?>  ?=(^ n)
  (crip :(weld (scag u.n tp) (trip b) (slag (add u.n (met 3 a)) tp)))
::  every text must be refused
++  bad
  |=  l=(list @t)
  ^-  tang
  %-  zing
  %+  turn  l
  |=  t=@t
  (expect-fail |.((act t)))
++  ok
  |=  [t=@t e=action:sur]
  ^-  tang
  (expect-eq !>(e) !>((act t)))
::  through text and back, as the wire does it
++  wire  |=(j=json ^-(json (de (en:json:html j))))
++  lim-t
  '{"libs":["~fed:movies"],"items":["~fed:k3m9x2ab"],"age":13,"unrated":false,"allow":[],"block":["horror"],"downloads":false,"height":1080,"streams":2,"until":null,"folders":["aaaaaaaaaaa1"]}'
++  lim
  ^-  limits:sur
  [`(sy ~[[~fed 'movies']]) (sy ~[[~fed 'k3m9x2ab']]) `13 | ~ (sy ~['horror']) | `1.080 `2 ~ (sy ~['aaaaaaaaaaa1'])]
++  lim2-t
  '{"libs":null,"items":[],"age":null,"unrated":true,"allow":["a"],"block":[],"downloads":true,"height":null,"streams":null,"until":1766966400123,"folders":[]}'
++  lim2
  ^-  limits:sur
  [~ ~ ~ & (sy ~['a']) ~ & ~ ~ `(at 1.766.966.400.123) ~]
++  it-t
  '{"id":"k3m9x2ab","lib":"movies","kind":"movie","parent":null,"index":null,"title":"Harbor Lights","sort":"harbor lights","year":2001,"rating":"PG","labels":["x"],"genres":["Drama"],"collections":[],"people":[{"name":"Ann Example","role":"Mara","job":"actor"}],"studio":"","tagline":"","summary":"s","aired":"","duration":90000,"height":1080,"added":1766966400000,"art":{"poster":"9f3c21aa"}}'
++  it
  ^-  item:sur
  :*  'k3m9x2ab'  'movies'  %movie  ~  ~  'Harbor Lights'  'harbor lights'  `2.001  `'PG'
      (sy ~['x'])  ~['Drama']  ~  ~[['Ann Example' 'Mara' 'actor']]
      ''  ''  's'  ''  90.000  1.080  (at 1.766.966.400.000)
      (my ~['poster'^'9f3c21aa'])
  ==
++  it-bare
  ^-  item:sur
  =/  i=item:sur  it
  i(rating ~)
++  it-k
  |=  k=kind:sur
  ^-  item:sur
  =/  i=item:sur  it
  i(kind k)
++  it2
  ^-  item:sur
  =/  i=item:sur  it
  i(iid 'e1e1e1e1', kind %episode, parent `'k3m9x2ab', index `3, year ~, rating ~, aired '2001-02-03')
++  prof-t
  (rap 3 '{"name":"Kid","color":"#aabbcc","owner":false,"limits":' lim-t '}' ~)
++  prof
  ^-  profile:sur
  ['Kid' '#aabbcc' | lim]
++  pl-t  '{"name":"Friday","items":["~fed:k3m9x2ab"],"at":0}'
++  pl    ^-(playlist:sur ['Friday' ~[[~fed 'k3m9x2ab']] (at 0)])
++  open-t  '{"open":{"sid":"s-1","iid":"k3m9x2ab","what":"play","want":"{\\"at\\":1}"}}'
++  open    ^-(op:sur [%open 's-1' 'k3m9x2ab' %play '{"at":1}'])
::
::  actions
::
++  test-actions
  ;:  weld
    (ok '{"library":{"lid":"movies","library":{"name":"Movies","kind":"movie"}}}' [%library 'movies' ['Movies' %movie]])
    (ok '{"library":{"lid":"tunes","library":{"name":"Tunes","kind":"music"}}}' [%library 'tunes' ['Tunes' %music]])
    (ok (rap 3 '{"items":{"set":[' (rep it-t '"kind":"movie"' '"kind":"artist"') ',' (rep it-t '"kind":"movie"' '"kind":"album"') ',' (rep it-t '"kind":"movie"' '"kind":"track"') '],"del":[]}}' ~) [%items ~[(it-k %artist) (it-k %album) (it-k %track)] ~])
    (ok '{"drop-library":{"lid":"movies"}}' [%drop-library 'movies'])
    (ok (rap 3 '{"items":{"set":[' it-t ',' it-t '],"del":["k3m9x2ab"]}}' ~) [%items ~[it it] ~['k3m9x2ab']])
    (ok '{"items":{"set":[],"del":[]}}' [%items ~ ~])
    (ok '{"edit":{"iid":"k3m9x2ab","edit":{"title":null,"sort":null,"year":null,"rating":"PG","labels":["x"],"summary":null,"genres":null,"collections":null}}}' [%edit 'k3m9x2ab' [~ ~ ~ `'PG' `(sy ~['x']) ~ ~ ~ ~ ~ ~ ~ ~ ~ ~] (sy ~['title' 'sort' 'year' 'rating' 'labels' 'summary' 'genres' 'collections'])])
    (ok '{"edit":{"iid":"k3m9x2ab","edit":{"rating":"PG","genres":["a","b"]}}}' [%edit 'k3m9x2ab' [~ ~ ~ `'PG' ~ ~ `~['a' 'b'] ~ ~ ~ ~ ~ ~ ~ ~] (sy ~['rating' 'genres'])])
    (ok (rap 3 '{"profile":{"pid":"kid","profile":' prof-t '}}' ~) [%profile 'kid' prof])
    (ok '{"drop-profile":{"pid":"kid"}}' [%drop-profile 'kid'])
    (ok (rap 3 '{"share":{"ship":"~pel","limits":' lim2-t ',"comet":false}}' ~) [%share ~pel lim2 |])
    (ok '{"unshare":{"ship":"~pel"}}' [%unshare ~pel])
    (ok '{"accept":{"ship":"~fed"}}' [%accept ~fed])
    (ok '{"leave":{"ship":"~fed"}}' [%leave ~fed])
    (ok '{"progress":{"pid":"owner","ref":"~fed:k3m9x2ab","pos":61000,"duration":90000}}' [%progress 'owner' [~fed 'k3m9x2ab'] 61.000 90.000])
    (ok '{"watched":{"pid":"owner","refs":["~fed:k3m9x2ab","~pel:abcdefgh"],"done":true}}' [%watched 'owner' ~[[~fed 'k3m9x2ab'] [~pel 'abcdefgh']] &])
    (ok '{"later":{"pid":"owner","ref":"~fed:k3m9x2ab","on":true}}' [%later 'owner' [~fed 'k3m9x2ab'] &])
    (ok (rap 3 '{"playlist":{"pid":"owner","id":"p1","playlist":' pl-t '}}' ~) [%playlist 'owner' 'p1' pl])
    (ok '{"drop-playlist":{"pid":"owner","id":"p1"}}' [%drop-playlist 'owner' 'p1'])
    (ok (rap 3 '{"ask":{"id":"r4nd0m","pid":"owner","ship":"~fed","op":' open-t '}}' ~) [%ask 'r4nd0m' 'owner' ~fed open])
    (ok '{"serve":{"id":"r4nd0m","ship":"~pel","result":{"ok":true,"body":"{}"}}}' [%serve 'r4nd0m' ~pel &+'{}'])
    (ok '{"serve":{"id":"r4nd0m","ship":"~pel","result":{"ok":false,"reason":"busy"}}}' [%serve 'r4nd0m' ~pel |+%busy])
    (ok '{"stop":{"ship":"~pel","sid":"s-1"}}' [%stop ~pel 's-1'])
  ==
++  test-ops
  ;:  weld
    (ok '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"more":{"sid":"s","want":"w"}}}}' [%ask 'a' 'owner' ~fed %more 's' 'w'])
    (ok '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"close":{"sid":"s"}}}}' [%ask 'a' 'owner' ~fed %close 's'])
    (ok '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"art":{"iids":["aaaaaaaa","bbbbbbbb"],"want":""}}}}' [%ask 'a' 'owner' ~fed %art ~['aaaaaaaa' 'bbbbbbbb'] ''])
    (ok '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"open":{"sid":"s","iid":"aaaaaaaa","what":"load","want":""}}}}' [%ask 'a' 'owner' ~fed %open 's' 'aaaaaaaa' %load ''])
  ==
::  decoders ignore keys that they do not know
++  test-unknown-keys
  ;:  weld
    (ok '{"accept":{"ship":"~fed","extra":[1,2]}}' [%accept ~fed])
    (ok (rap 3 '{"items":{"set":[' (rep it-t '"id":' '"zzz":1,"id":') '],"del":[],"more":1}}' ~) [%items ~[it] ~])
  ==
::
::  items and the pieces
::
++  test-item-literal
  %+  expect-eq  !>(it)  !>((item:dejs:kinora-json (de it-t)))
++  test-item-encodes-literal
  %+  expect-eq  !>((de it-t))  !>((item:enjs:kinora-json it))
++  test-item-round-trip
  ;:  weld
    (expect-eq !>(it) !>((item:dejs:kinora-json (wire (item:enjs:kinora-json it)))))
    (expect-eq !>(it2) !>((item:dejs:kinora-json (wire (item:enjs:kinora-json it2)))))
  ==
++  test-limits-round-trip
  ;:  weld
    (expect-eq !>(lim) !>((limits:dejs:kinora-json (wire (limits:enjs:kinora-json lim)))))
    (expect-eq !>(lim2) !>((limits:dejs:kinora-json (wire (limits:enjs:kinora-json lim2)))))
    (expect-eq !>((de lim-t)) !>((limits:enjs:kinora-json lim)))
    (expect-eq !>((de lim2-t)) !>((limits:enjs:kinora-json lim2)))
  ==
++  test-limits-missing-optionals
  %+  expect-eq
    !>(`limits:sur`[~ ~ ~ | ~ ~ | ~ ~ ~ ~])
  !>  %-  limits:dejs:kinora-json
      (de '{"items":[],"unrated":false,"allow":[],"block":[],"downloads":false}')
++  test-profile-round-trip
  %+  expect-eq  !>(prof)  !>((profile:dejs:kinora-json (wire (profile:enjs:kinora-json prof))))
++  test-playlist-round-trip
  %+  expect-eq  !>(pl)  !>((playlist:dejs:kinora-json (wire (playlist:enjs:kinora-json pl))))
++  test-op-and-result
  ;:  weld
    (expect-eq !>(open) !>((op:dejs:kinora-json (wire (op:enjs:kinora-json open)))))
    (expect-eq !>((de open-t)) !>((op:enjs:kinora-json open)))
    (expect-eq !>((de '{"ok":true,"body":"x"}')) !>((result:enjs:kinora-json &+'x')))
    (expect-eq !>((de '{"ok":false,"reason":"busy"}')) !>((result:enjs:kinora-json |+%busy)))
  ==
++  test-small-encoders
  ;:  weld
    (expect-eq !>((de '"~fed:k3m9x2ab"')) !>((ref:enjs:kinora-json [~fed 'k3m9x2ab'])))
    (expect-eq !>((de '"~fed:movies"')) !>((lref:enjs:kinora-json [~fed 'movies'])))
    (expect-eq !>((de '"offline"')) !>((reason:enjs:kinora-json %offline)))
    (expect-eq !>((de '{"name":"Movies","kind":"show"}')) !>((library:enjs:kinora-json ['Movies' %show])))
    (expect-eq !>((de pl-t)) !>((playlist:enjs:kinora-json pl)))
    (expect-eq !>((de '{"title":null,"sort":null,"year":null,"rating":"PG","labels":["x"],"summary":null,"genres":null,"collections":null,"people":null,"studio":null,"tagline":null,"aired":null,"clear":[],"tags":[],"art":{}}')) !>((edit:enjs:kinora-json [~ ~ ~ `'PG' `(sy ~['x']) ~ ~ ~ ~ ~ ~ ~ ~ ~ ~])))
    (expect-eq !>((de '{"pos":5,"duration":9,"done":true,"plays":1,"at":0}')) !>((watch:enjs:kinora-json [5 9 & 1 (at 0)])))
    (expect-eq !>((de '{"ref":"~fed:k3m9x2ab","pos":5,"duration":9,"done":false,"plays":1,"at":7}')) !>((watch-row:enjs:kinora-json [[~fed 'k3m9x2ab'] [5 9 | 1 (at 7)]])))
    (expect-eq !>((de '{"ship":"~pel","sid":"s1","iid":"k3m9x2ab","what":"play","since":1,"last":2}')) !>((stream:enjs:kinora-json [[~pel 's1'] ['k3m9x2ab' %play (at 1) (at 2)]])))
    (expect-eq !>((de (rap 3 '{"limits":' lim2-t ',"accepted":true,"comet":false,"since":0}' ~))) !>((share:enjs:kinora-json [lim2 & | (at 0)])))
    (expect-eq !>((de (rap 3 '{"state":"live","libs":{"movies":{"name":"Movies","kind":"movie"}},"items":[' it-t '],"downloads":false,"height":720,"since":0,"rev":4}' ~))) !>((shelf:enjs:kinora-json [%live (my ~['movies'^['Movies' %movie]]) (my ~['k3m9x2ab'^it]) | `720 (at 0) 4 9])))
  ==
::  a time before 1970 is 0
++  test-time-before-1970
  %+  expect-eq  !>((de '0'))  !>((ms:enjs:kinora-json ~1960.1.1))
::  ms to a date and back loses nothing
++  test-time-round-trip
  %-  zing
  %+  turn  ~[0 1 999 1.000 1.766.966.400.001 1.766.966.400.999 253.402.300.799.999 9.007.199.254.740.991]
  |=  n=@ud
  =/  j=json  [%n (crip (a-co:co n))]
  (expect-eq !>(j) !>((ms:enjs:kinora-json (ms:dejs:kinora-json j))))
::
::  updates
::
++  upd
  |=  [u=update:sur t=@t]
  ^-  tang
  (expect-eq !>((de t)) !>((update:enjs:kinora-json u)))
++  test-updates
  ;:  weld
    (upd [%catalog 12 (my ~['movies'^['Movies' %movie]]) ~[it] ~['k3m9x2ab']] (rap 3 '{"catalog":{"rev":12,"libs":{"movies":{"name":"Movies","kind":"movie"}},"set":[' it-t '],"del":["k3m9x2ab"]}}' ~))
    (upd [%catalog 0 ~ ~ ~] '{"catalog":{"rev":0,"libs":{},"set":[],"del":[]}}')
    (upd [%shelf ~pel ~] '{"shelf":{"ship":"~pel","shelf":null}}')
    (upd [%shelf ~pel `[%invited ~ ~ | ~ (at 5) 0 0]] '{"shelf":{"ship":"~pel","shelf":{"state":"invited","libs":{},"items":[],"downloads":false,"height":null,"since":5,"rev":0}}}')
    (upd [%shelf-part ~pel 3 (my ~['movies'^['Movies' %movie]]) ~[it] ~['k3m9x2ab']] (rap 3 '{"shelf-part":{"ship":"~pel","rev":3,"libs":{"movies":{"name":"Movies","kind":"movie"}},"set":[' it-t '],"del":["k3m9x2ab"]}}' ~))
    (upd [%profiles 3] '{"profiles":{"rev":3}}')
    (upd [%shares ~] '{"shares":null}')
    (upd [%watch 'owner' [~fed 'k3m9x2ab'] ~] '{"watch":{"pid":"owner","ref":"~fed:k3m9x2ab","watch":null}}')
    (upd [%watch 'owner' [~fed 'k3m9x2ab'] `[5 9 & 1 (at 0)]] '{"watch":{"pid":"owner","ref":"~fed:k3m9x2ab","watch":{"pos":5,"duration":9,"done":true,"plays":1,"at":0}}}')
    (upd [%lists 'owner'] '{"lists":{"pid":"owner"}}')
    (upd [%serve 'r4nd0m' ~pel open lim2] (rap 3 '{"serve":{"id":"r4nd0m","ship":"~pel","op":' open-t ',"limits":' lim2-t '}}' ~))
    (upd [%answer 'r4nd0m' &+'{}'] '{"answer":{"id":"r4nd0m","result":{"ok":true,"body":"{}"}}}')
    (upd [%answer 'r4nd0m' |+%error] '{"answer":{"id":"r4nd0m","result":{"ok":false,"reason":"error"}}}')
    (upd [%revoke ~pel &] '{"revoke":{"ship":"~pel","mine":true}}')
    (upd [%revoke ~pel |] '{"revoke":{"ship":"~pel","mine":false}}')
    (upd [%stop ~pel 's1' %stopped] '{"stop":{"ship":"~pel","sid":"s1","why":"stopped"}}')
  ==
::
::  awkward text
::
++  awkward  'say "hi"\0a\09tab \\ back / \1b[0m \01 \c3\a9 \f0\9f\8e\ac end'
++  test-awkward-text
  =/  b=item:sur  it
  =/  i=item:sur
    b(title awkward, sort awkward, summary awkward, studio '\f0\9f\8e\ac', labels (sy ~[awkward 'a b']), people ~[[awkward awkward awkward]])
  ;:  weld
    (expect-eq !>(i) !>((item:dejs:kinora-json (wire (item:enjs:kinora-json i)))))
    (ok (rap 3 '{"stop":{"ship":"~pel","sid":"x"}}' ~) [%stop ~pel 'x'])
    (expect-eq !>(awkward) !>((txt:dejs:kinora-json (wire s+awkward))))
  ==
++  test-escapes-from-js
  ::  what JSON.stringify and other writers produce
  %+  expect-eq  !>(`@t`'a"b\0a\09\\/\c3\a9')
  !>((txt:dejs:kinora-json (de '"a\\"b\\n\\t\\\\\\/\\u00e9"')))
++  test-big-strings
  =/  big=@t  (crip (zing (reap 10.240 "0123456789")))
  =/  mean=@t  (crip (zing (reap 10.000 "a\"\\\0a\f0\9f\8e\ac")))
  =/  b=item:sur  it
  =/  i=item:sur  b(summary big, title mean, tagline mean)
  ;:  weld
    (expect-eq !>(102.400) !>((met 3 big)))
    (expect-eq !>(i) !>((item:dejs:kinora-json (wire (item:enjs:kinora-json i)))))
  ==
++  test-ten-thousand-items
  =/  b=item:sur  it
  =/  l=(list item:sur)
    %+  turn  (gulf 1 10.000)
    |=(n=@ud b(iid (cat 3 'iiiiiiii' (crip (a-co:co n))), title (crip (a-co:co n))))
  =/  text=@t  (en:json:html (update:enjs:kinora-json [%catalog 1 ~ l ~]))
  =/  jon=json  (de text)
  ?>  ?=([%o *] jon)
  =/  m=(map @t json)  (obj:dejs:kinora-json (~(got by p.jon) 'catalog'))
  =/  got=(list item:sur)  ((many:dejs:kinora-json item:dejs:kinora-json) (~(got by m) 'set'))
  (expect-eq !>(l) !>(got))
::
::  bad input
::
++  prog  '{"progress":{"pid":"owner","ref":"~fed:k3m9x2ab","pos":61000,"duration":90000}}'
++  test-bad-numbers
  %-  bad
  :~  (rep prog '61000' '-1')
      (rep prog '61000' '1.5')
      (rep prog '61000' '1e3')
      (rep prog '61000' '"61000"')
      (rep prog '61000' 'null')
      (rep prog '61000' '01')
      (rep prog '61000' '+1')
      (rep prog '61000' '1.000')
      (rep prog '61000' '9007199254740992')
      (rep prog '61000' '99999999999999999999999999')
      (rep prog '61000' '[]')
      (rep prog '90000' '-5')
  ==
++  test-biggest-number-is-ok
  %+  expect-eq
    !>(`action:sur`[%progress 'owner' [~fed 'k3m9x2ab'] 9.007.199.254.740.991 0])
  !>((act (rep (rep prog '61000' '9007199254740991') '90000' '0')))
++  test-bad-ids
  %-  bad
  :~  (rep prog '"pid":"owner"' '"pid":""')
      (rep prog '"pid":"owner"' '"pid":"a b"')
      (rep prog '"pid":"owner"' '"pid":"a/b"')
      (rep prog '"pid":"owner"' '"pid":"../x"')
      (rep prog '"pid":"owner"' '"pid":"caf\\u00e9"')
      (rep prog '"pid":"owner"' '"pid":7')
      (rep prog '"pid":"owner"' '"pid":null')
      (rep prog '"pid":"owner"' (rap 3 '"pid":"' (crip (zing (reap 65 "a"))) '"' ~))
      (rep prog 'k3m9x2ab' 'K3M9X2AB')
      (rep prog 'k3m9x2ab' 'k3m9x2a')
      (rep prog 'k3m9x2ab' (crip (zing (reap 33 "a"))))
      (rep prog 'k3m9x2ab' 'k3m9_2ab')
      (rep prog 'k3m9x2ab' 'k3m9x2a/')
      (rep prog 'k3m9x2ab' '')
      '{"drop-library":{"lid":"a.b"}}'
      '{"drop-profile":{"pid":"a\\nb"}}'
      '{"drop-playlist":{"pid":"owner","id":"p 1"}}'
      '{"stop":{"ship":"~pel","sid":"a;b"}}'
      '{"items":{"set":[],"del":["short"]}}'
      '{"edit":{"iid":"UPPERCASE1","edit":{}}}'
  ==
++  test-id-limits-are-ok
  ;:  weld
    (ok '{"drop-library":{"lid":"a"}}' [%drop-library 'a'])
    (ok '{"drop-library":{"lid":"aZ_-09"}}' [%drop-library 'aZ_-09'])
    (ok (rap 3 '{"drop-library":{"lid":"' (crip (zing (reap 64 "a"))) '"}}' ~) [%drop-library (crip (zing (reap 64 "a")))])
    (ok (rap 3 '{"edit":{"iid":"' (crip (zing (reap 8 "a"))) '","edit":{}}}' ~) [%edit (crip (zing (reap 8 "a"))) *edit:sur ~])
    (ok (rap 3 '{"edit":{"iid":"' (crip (zing (reap 32 "a"))) '","edit":{}}}' ~) [%edit (crip (zing (reap 32 "a"))) *edit:sur ~])
  ==
++  test-bad-ships
  %-  bad
  :~  '{"accept":{"ship":"fed"}}'
      '{"accept":{"ship":"~FED"}}'
      '{"accept":{"ship":"~fed "}}'
      '{"accept":{"ship":" ~fed"}}'
      '{"accept":{"ship":"~"}}'
      '{"accept":{"ship":""}}'
      '{"accept":{"ship":"~fed:abcdefgh"}}'
      '{"accept":{"ship":"~nonsense"}}'
      '{"accept":{"ship":"~zod-zod"}}'
      '{"accept":{"ship":"0x1"}}'
      '{"accept":{"ship":123}}'
      '{"accept":{"ship":null}}'
      '{"accept":{}}'
      (rep prog '~fed:k3m9x2ab' 'k3m9x2ab')
      (rep prog '~fed:k3m9x2ab' '~fed')
      (rep prog '~fed:k3m9x2ab' '~fed:')
      (rep prog '~fed:k3m9x2ab' ':k3m9x2ab')
      (rep prog '~fed:k3m9x2ab' 'fed:k3m9x2ab')
      (rep prog '~fed:k3m9x2ab' '~fed:BAD')
      (rep prog '~fed:k3m9x2ab' '~fed:k3m9x2ab:x')
      (rep prog '~fed:k3m9x2ab' '~fed::k3m9x2ab')
      (rep prog '~fed:k3m9x2ab' '~fed: k3m9x2ab')
  ==
++  test-bad-shape
  %-  bad
  :~  ''
      'null'
      '[]'
      '"accept"'
      '{}'
      '{"nonsense":{}}'
      '{"bump":{"n":1}}'
      '{"Accept":{"ship":"~fed"}}'
      '{"accept":{"ship":"~fed"},"leave":{"ship":"~fed"}}'
      '{"accept":{"ship":"~fed"},"nonsense":1}'
      '{"accept":"~fed"}'
      '{"accept":null}'
      '{"accept":[]}'
      '{"drop-library":{}}'
      (rep prog ',"pos":61000' '')
      (rep prog '"ref":"~fed:k3m9x2ab",' '')
      '{"library":{"lid":"m","library":{"name":"M","kind":"season"}}}'
      '{"library":{"lid":"m","library":{"name":"M","kind":"track"}}}'
      '{"library":{"lid":"m","library":{"name":"M"}}}'
      '{"library":{"lid":"m","library":{"name":1,"kind":"movie"}}}'
  ==
++  test-bad-items
  ;:  weld
    %-  bad
    :~  (rap 3 '{"items":{"set":[' (rep it-t '"kind":"movie"' '"kind":"clip"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"added":1766966400000' '"added":-1') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"added":1766966400000' '"added":1e15') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"year":2001' '"year":2001.5') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"year":2001' '"year":"2001"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"duration":90000' '"duration":-1') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"parent":null' '"parent":"x"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"lib":"movies"' '"lib":"a b"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"aired":""' '"aired":"yesterday"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"aired":""' '"aired":"2001-1-01x"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"aired":""' '"aired":"2001/02/03"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"labels":["x"]' '"labels":"x"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"labels":["x"]' '"labels":[1]') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"poster":"9f3c21aa"' '"poster":"../x"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"poster"' '"po ster"') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"art":{"poster":"9f3c21aa"}' '"art":[]') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"people":[{"name":"Ann Example","role":"Mara","job":"actor"}]' '"people":[{"name":"A"}]') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"studio":"",' '') '],"del":[]}}' ~)
        (rap 3 '{"items":{"set":[' (rep it-t '"id":"k3m9x2ab",' '') '],"del":[]}}' ~)
        '{"items":{"set":[[]],"del":[]}}'
        '{"items":{"set":[1],"del":[]}}'
        '{"items":{"set":"x","del":[]}}'
        '{"items":{"set":[]}}'
        '{"items":{"del":[]}}'
    ==
    ::  null for a unit is fine, and a missing key means null
    (ok (rap 3 '{"items":{"set":[' (rep (rep it-t '"parent":null,' '') '"rating":"PG",' '') '],"del":[]}}' ~) [%items ~[it-bare] ~])
  ==
++  test-bad-profiles
  %-  bad
  :~  (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '#aabbcc' 'red') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '#aabbcc' '#aabbc') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '#aabbcc' '#aabbcg') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '#aabbcc' 'aabbccd') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '#aabbcc' '#aabbcc;x') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '"owner":false' '"owner":"no"') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '"limits":' '"limit":') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '"age":13' '"age":-13') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '"streams":2' '"streams":2.0') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '~fed:movies' '~fed:mo vies') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '"libs":["~fed:movies"]' '"libs":"all"') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '"unrated":false' '"unrated":null') '}}' ~)
      (rap 3 '{"profile":{"pid":"kid","profile":' (rep prof-t '"until":null' '"until":-1') '}}' ~)
      (rap 3 '{"share":{"ship":"~pel","limits":' lim2-t '}}' ~)
  ==
++  test-bad-playlists-and-results
  %-  bad
  :~  (rap 3 '{"playlist":{"pid":"owner","id":"p1","playlist":' (rep pl-t '"at":0' '"at":-1') '}}' ~)
      (rap 3 '{"playlist":{"pid":"owner","id":"p1","playlist":' (rep pl-t '~fed:k3m9x2ab' '~fed:x') '}}' ~)
      (rap 3 '{"playlist":{"pid":"owner","id":"","playlist":' pl-t '}}' ~)
      '{"serve":{"id":"a","ship":"~pel","result":{"ok":false,"reason":"because"}}}'
      '{"serve":{"id":"a","ship":"~pel","result":{"ok":false}}}'
      '{"serve":{"id":"a","ship":"~pel","result":{"ok":true}}}'
      '{"serve":{"id":"a","ship":"~pel","result":{"ok":true,"body":5}}}'
      '{"serve":{"id":"a","ship":"~pel","result":{"ok":"yes","body":""}}}'
      '{"serve":{"id":"a b","ship":"~pel","result":{"ok":true,"body":""}}}'
      '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"open":{"sid":"s","iid":"aaaaaaaa","what":"burn","want":""}}}}'
      '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"open":{"sid":"s","iid":"short","what":"play","want":""}}}}'
      '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"open":{"sid":"s","iid":"aaaaaaaa","what":"play"}}}}'
      '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"nuke":{"sid":"s"}}}}'
      '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"close":{"sid":"s"},"more":{"sid":"s","want":""}}}}'
      '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"art":{"iids":["bad"],"want":""}}}}'
      '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":{"art":{"iids":"aaaaaaaa","want":""}}}}'
      '{"ask":{"id":"a","pid":"owner","ship":"~fed","op":"close"}}'
      '{"ask":{"id":"a","pid":"owner","ship":"~fed"}}'
  ==
++  test-reasons
  =/  rs=(list @t)
    ~['library' 'rating' 'unrated' 'label' 'expired' 'missing' 'streams' 'downloads' 'revoked' 'offline' 'busy' 'stopped' 'error']
  ;:  weld
    (expect-eq !>(rs) !>((turn rs |=(r=@t `@t`(reason:dejs:kinora-json s+r)))))
    (expect-fail |.((reason:dejs:kinora-json s+'nope')))
    (expect-fail |.((reason:dejs:kinora-json s+'')))
    (expect-fail |.((reason:dejs:kinora-json s+'Busy')))
  ==
::  the caps: 200 items or ids a poke, 100 ids in an art ask
++  test-caps
  =/  items=@t  (rap 3 (join ',' (reap 200 it-t)))
  =/  items1=@t  (rap 3 (join ',' (reap 201 it-t)))
  =/  dels=@t  (rap 3 (join ',' (reap 201 '"aaaaaaaa"')))
  =/  arts=@t  (rap 3 (join ',' (reap 100 '"aaaaaaaa"')))
  =/  arts1=@t  (rap 3 (join ',' (reap 101 '"aaaaaaaa"')))
  ;:  weld
    (expect-success |.((act (rap 3 '{"items":{"set":[' items '],"del":[]}}' ~))))
    (bad ~[(rap 3 '{"items":{"set":[' items1 '],"del":[]}}' ~) (rap 3 '{"items":{"set":[],"del":[' dels ']}}' ~)])
    (expect-success |.((act (rap 3 '{"ask":{"id":"a","pid":"o","ship":"~fed","op":{"art":{"iids":[' arts '],"want":""}}}}' ~))))
    (bad ~[(rap 3 '{"ask":{"id":"a","pid":"o","ship":"~fed","op":{"art":{"iids":[' arts1 '],"want":""}}}}' ~)])
  ==
::
::  marks
::
++  test-marks
  =/  a=action:sur  (json:grab:ma (need (de:json:html '{"accept":{"ship":"~fed"}}')))
  =/  u=json  json:~(grow mu [%shares ~])
  =/  p  (noun:grab:mp [%0 %invite ~])
  =/  f  (noun:grab:ms [%0 %part ~ ~ ~])
  ;:  weld
    (expect-eq !>(a) !>(`action:sur`[%accept ~fed]))
    (expect-eq !>(u) !>(`json`(need (de:json:html '{"shares":null}'))))
    (expect-eq !>(p) !>(`peer:sur`[%0 %invite ~]))
    (expect-eq !>(f) !>(`shelf-fact:sur`[%0 %part ~ ~ ~]))
    (expect-fail |.((noun:grab:mp [%1 %invite ~])))
    (expect-fail |.((noun:grab:mp [%0 %nuke ~])))
    (expect-fail |.((noun:grab:ms [%0 %part ~ 5 ~])))
  ==
::
::  watching together
::
++  rd  'aaaaaaaaaaaaaaaa'
++  dv  'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
++  rooms-in
  |=  [k=@t b=@t]
  ^-  @t
  (rap 3 '{"' k '":{"id":"' rd '","pid":"o","dev":"' dv '",' b '}}' ~)
++  test-room-actions
  =/  r=ref:sur  [~fed 'k3m9x2ab']
  ;:  weld
    %+  ok  (rooms-in 'room' '"ref":"~fed:k3m9x2ab","ships":["~pel","~pel","~nec"],"open":true')
    [%room rd 'o' dv r (sy ~[~pel ~nec]) &]
    %+  ok  (rooms-in 'room-end' '"x":1')
    [%room-end rd 'o' dv]
    %+  ok  '{"room-hide":{"host":"~fed","id":"aaaaaaaaaaaaaaaa"}}'
    [%room-hide ~fed rd]
    %+  ok  (rooms-in 'beat' '"host":"~fed","act":null,"wait":true')
    [%beat ~fed rd 'o' dv ~ &]
    %+  ok  (rooms-in 'beat' '"host":"~fed","act":"pause","wait":false')
    [%beat ~fed rd 'o' dv %pause |]
    %+  ok  (rooms-in 'beat' '"host":"~fed","act":"leave","wait":false')
    [%beat ~fed rd 'o' dv %leave |]
    %+  ok  (rooms-in 'beat' '"host":"~fed","act":{"seek":61000},"wait":false')
    [%beat ~fed rd 'o' dv [%seek 61.000] |]
  ==
++  test-room-actions-refused
  %-  bad
  :~  (rooms-in 'room' '"ref":"~fed:k3m9x2ab","ships":[],"open":"yes"')
      (rooms-in 'room' '"ref":"~fed:k3m9x2ab","ships":["~a"],"open":true')
      (rooms-in 'room' '"ref":"~fed:k3m9x2ab","ships":["~pel","~nec","~bus","~dev","~fed","~lur","~wes","~zod","~mex","~hes","~tan","~pen","~rul","~sur","~tul","~vyl","~wyl"],"open":true')
      (rooms-in 'beat' '"host":"~fed","act":"jump","wait":false')
      (rooms-in 'beat' '"host":"~fed","act":{"seek":-1},"wait":false')
      (rooms-in 'beat' '"host":"~fed","act":{"seek":1,"x":2},"wait":false')
      (rooms-in 'beat' '"host":"~fed","act":3,"wait":false')
      (rep (rooms-in 'beat' '"host":"~fed","act":null,"wait":false') 'aaaaaaaaaaaaaaaa' 'AAAAAAAAAAAAAAAA')
      (rep (rooms-in 'beat' '"host":"~fed","act":null,"wait":false') 'aaaaaaaaaaaaaaaa' 'aaaaaaaa')
      (rep (rooms-in 'beat' '"host":"~fed","act":null,"wait":false') dv 'bbbb')
      (rep (rooms-in 'beat' '"host":"~fed","act":null,"wait":false') dv 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB')
  ==
++  test-room-json
  =/  v=view:sur  [~fed rd `[~fed 'k3m9x2ab'] `dv & | 5 ~[[~pel 2]] ~[~pel]]
  =/  w=view:sur  v(ref ~, by ~)
  ;:  weld
    %+  expect-eq
      !>(`json`(de '{"room":{"host":"~fed","id":"aaaaaaaaaaaaaaaa","ref":"~fed:k3m9x2ab","by":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","open":true,"play":false,"pos":5,"seats":[{"ship":"~pel","n":2}],"hold":["~pel"]}}'))
      !>(`json`(wire (update:enjs:kinora-json [%room v])))
    %+  expect-eq
      !>(`json`(de '{"host":"~fed","id":"aaaaaaaaaaaaaaaa","ref":null,"by":null,"open":true,"play":false,"pos":5,"seats":[{"ship":"~pel","n":2}],"hold":["~pel"]}'))
      !>(`json`(wire (view:enjs:kinora-json w)))
    %+  expect-eq
      !>(`json`(de '{"room-over":{"host":"~fed","id":"aaaaaaaaaaaaaaaa"}}'))
      !>(`json`(wire (update:enjs:kinora-json [%room-over ~fed rd])))
  ==
::
::  folders, groups, tags and the newer fields of an edit
::
++  f1  'aaaaaaaaaaa1'
++  f2  'bbbbbbbbbbb2'
++  g-t
  '{"name":"Kids","pids":["kid"],"ships":["~pel"],"libs":["~fed:movies"],"folders":["aaaaaaaaaaa1"],"age":10,"unrated":false,"block":["gore"]}'
++  g
  ^-  group:sur
  ['Kids' (sy ~['kid']) (sy ~[~pel]) (sy ~[[~fed 'movies']]) (sy ~[f1]) `10 | (sy ~['gore'])]
++  many-t
  |=  [n=@ud t=@t]
  ^-  @t
  (rap 3 '[' t (snoc (reap (dec n) (rap 3 ',' t ~)) ']'))
++  test-folder-actions
  =/  r=ref:sur  [~fed 'k3m9x2ab']
  =/  s=ref:sur  [~pel 'abcdefgh']
  ;:  weld
    (ok '{"tag":{"iids":["k3m9x2ab"],"add":["a","b"],"del":["c"]}}' [%tag ~['k3m9x2ab'] (sy ~['a' 'b']) (sy ~['c'])])
    (ok '{"art":{"iid":"k3m9x2ab","kind":"poster","tag":"9f3c21aa"}}' [%art 'k3m9x2ab' %poster `'9f3c21aa'])
    (ok '{"art":{"iid":"k3m9x2ab","kind":"backdrop","tag":null}}' [%art 'k3m9x2ab' %backdrop ~])
    (ok '{"art":{"iid":"k3m9x2ab","kind":"thumb"}}' [%art 'k3m9x2ab' %thumb ~])
    (ok '{"moved":{"from":"k3m9x2ab","to":"abcdefgh"}}' [%moved 'k3m9x2ab' 'abcdefgh'])
    (ok '{"folder":{"fid":"aaaaaaaaaaa1","name":"Kids","parent":null}}' [%folder f1 'Kids' ~])
    (ok '{"folder":{"fid":"aaaaaaaaaaa1","name":"Kids","parent":"bbbbbbbbbbb2"}}' [%folder f1 'Kids' `f2])
    (ok '{"folder-items":{"fid":"aaaaaaaaaaa1","add":["~fed:k3m9x2ab"],"del":["~pel:abcdefgh"]}}' [%folder-items f1 ~[r] ~[s]])
    (ok '{"drop-folder":{"fid":"aaaaaaaaaaa1"}}' [%drop-folder f1])
    (ok (rap 3 '{"group":{"gid":"bbbbbbbbbbb2","group":' g-t '}}' ~) [%group f2 g])
    (ok '{"drop-group":{"gid":"bbbbbbbbbbb2"}}' [%drop-group f2])
  ==
++  test-folder-actions-refused
  =/  fol  |=(t=@t (rap 3 '{"folder":{"fid":' t ',"name":"K","parent":null}}' ~))
  =/  grp  |=([a=@t b=@t] (rap 3 '{"group":{"gid":"bbbbbbbbbbb2","group":' (rep g-t a b) '}}' ~))
  ;:  weld
    (ok (fol '"aaaaaaaaaaa1"') [%folder f1 'K' ~])
    %-  bad
    :~  ::  an id has twelve of a-z0-9
        (fol '"aaaaaaaaaaa"')  (fol '"aaaaaaaaaaaa1"')  (fol '"Aaaaaaaaaaa1"')
        (fol '"aaaaaaaaaa-1"')  (fol '"aaaaaaaaaa/1"')  (fol '""')  (fol 'null')  (fol '1')
        '{"folder":{"fid":"aaaaaaaaaaa1","parent":null}}'
        '{"folder":{"fid":"aaaaaaaaaaa1","name":1,"parent":null}}'
        '{"folder":{"fid":"aaaaaaaaaaa1","name":"K","parent":"x"}}'
        '{"drop-folder":{"fid":"x"}}'
        '{"drop-group":{"gid":"x"}}'
        '{"folder-items":{"fid":"x","add":[],"del":[]}}'
        '{"folder-items":{"fid":"aaaaaaaaaaa1","add":[]}}'
        '{"folder-items":{"fid":"aaaaaaaaaaa1","add":["k3m9x2ab"],"del":[]}}'
        '{"tag":{"iids":["../../etc"],"add":[],"del":[]}}'
        '{"tag":{"iids":["k3m9x2ab"],"add":[1],"del":[]}}'
        '{"tag":{"iids":["k3m9x2ab"],"add":[]}}'
        ::  a kind that is not there, and a tag that is a path
        '{"art":{"iid":"k3m9x2ab","kind":"logo","tag":"9f3c21aa"}}'
        '{"art":{"iid":"k3m9x2ab","kind":"poster","tag":"../x"}}'
        '{"art":{"iid":"k3m9x2ab","kind":"poster","tag":"9F3C"}}'
        '{"art":{"iid":"k3m9x2ab","kind":"poster","tag":""}}'
        '{"moved":{"from":"k3m9x2ab"}}'
        '{"moved":{"from":"k3m9x2ab","to":"../../etc"}}'
        (grp '"~pel"' '"~pell"')
        (grp '"~pel"' '"pel"')
        (grp '"aaaaaaaaaaa1"' '"aaaa"')
        (grp '"~fed:movies"' '"movies"')
        (grp '10' '-1')
        (grp '"unrated":false,' '')
        (grp '"block":["gore"]' '"allow":["gore"]')
        '{"group":{"gid":"x","group":{}}}'
    ==
  ==
::  no poke carries more than 200 titles
::
++  test-at-most-200-titles
  =/  tag  |=(n=@ud (rap 3 '{"tag":{"iids":' (many-t n '"k3m9x2ab"') ',"add":["a"],"del":[]}}' ~))
  =/  add  |=(n=@ud (rap 3 '{"folder-items":{"fid":"aaaaaaaaaaa1","del":[],"add":' (many-t n '"~fed:k3m9x2ab"') '}}' ~))
  =/  del  |=(n=@ud (rap 3 '{"folder-items":{"fid":"aaaaaaaaaaa1","add":[],"del":' (many-t n '"~fed:k3m9x2ab"') '}}' ~))
  ;:  weld
    (ok (tag 200) [%tag (reap 200 'k3m9x2ab') (sy ~['a']) ~])
    (ok (add 200) [%folder-items f1 (reap 200 [~fed 'k3m9x2ab']) ~])
    (ok (del 200) [%folder-items f1 ~ (reap 200 [~fed 'k3m9x2ab'])])
    (bad ~[(tag 201) (add 201) (del 201)])
  ==
::  an older client that saves limits can only take grants away
::
++  test-limits-without-folders
  =/  none=limits:sur  lim
  =.  none  none(folders ~)
  =/  d  |=(t=@t (limits:dejs:kinora-json (de t)))
  ;:  weld
    (expect-eq !>(none) !>((d (rep lim-t ',"folders":["aaaaaaaaaaa1"]' ''))))
    (expect-eq !>(none) !>((d (rep lim-t '["aaaaaaaaaaa1"]' 'null'))))
    (expect-fail |.((d (rep lim-t '"aaaaaaaaaaa1"' '"aaaa"'))))
    (expect-fail |.((d (rep lim-t '["aaaaaaaaaaa1"]' '"aaaaaaaaaaa1"'))))
  ==
++  full-edit
  ^-  edit:sur
  :*  `'T'  `'t'  `1.999  ~  `(sy ~['x'])  `'s'  `~['g']  `~['c']
      `~[['Ann' 'Mara' 'actor']]  `'S'  `'L'  `'2001-02-03'
      (sy ~[%rating])  (sy ~['scary'])  (my ~[['poster' '9f3c21aa']])
  ==
++  full-edit-t
  '{"title":"T","sort":"t","year":1999,"rating":null,"labels":["x"],"summary":"s","genres":["g"],"collections":["c"],"people":[{"name":"Ann","role":"Mara","job":"actor"}],"studio":"S","tagline":"L","aired":"2001-02-03","clear":["rating"],"tags":["scary"],"art":{"poster":"9f3c21aa"}}'
++  test-edit-json
  =/  e=edit:sur  full-edit
  =/  poke  |=(t=@t (rap 3 '{"edit":{"iid":"k3m9x2ab","edit":' t '}}' ~))
  ;:  weld
    (expect-eq !>(`json`(de full-edit-t)) !>(`json`(wire (edit:enjs:kinora-json e))))
    ::  tags and pictures have pokes of their own and are not read here
    %+  ok  (poke full-edit-t)
    :+  %edit  'k3m9x2ab'
    :-  e(tags ~, art ~)
    (sy ~['title' 'sort' 'year' 'rating' 'labels' 'summary' 'genres' 'collections' 'people' 'studio' 'tagline' 'aired' 'clear' 'tags' 'art'])
    (ok (poke '{"clear":[]}') [%edit 'k3m9x2ab' *edit:sur (sy ~['clear'])])
    (ok (poke '{"clear":["year","rating"]}') [%edit 'k3m9x2ab' =/(n=edit:sur *edit:sur n(clear (sy ~[%year %rating]))) (sy ~['clear'])])
    ::  an object names the fields one by one
    %+  ok  (poke '{"clear":{"year":true,"rating":false}}')
    [%edit 'k3m9x2ab' =/(n=edit:sur *edit:sur n(clear (sy ~[%year]))) (sy ~['clear-year' 'clear-rating'])]
    (ok (poke '{}') [%edit 'k3m9x2ab' *edit:sur ~])
    %-  bad
    :~  (poke '{"clear":["title"]}')
        (poke '{"clear":"year"}')
        (poke '{"clear":{"title":true}}')
        (poke '{"clear":{"year":1}}')
        (poke '{"people":[{"name":"Ann"}]}')
        (poke '{"studio":1}')
        (poke '{"aired":"soon"}')
    ==
  ==
++  test-folder-encoders
  =/  j  |=([t=@t v=json] (expect-eq !>(`json`(de t)) !>(`json`(wire v))))
  ;:  weld
    (j g-t (group:enjs:kinora-json g))
    (j '{"name":"Kids","parent":null,"items":["~fed:k3m9x2ab"]}' (folder:enjs:kinora-json ['Kids' ~ (sy ~[[~fed 'k3m9x2ab']])]))
    (j '{"name":"Kids","parent":"bbbbbbbbbbb2","items":[]}' (folder:enjs:kinora-json ['Kids' `f2 ~]))
    (j '{"fid":"aaaaaaaaaaa1","name":"Kids","parent":null,"refs":["~fed:k3m9x2ab"]}' (folder-row:enjs:kinora-json [f1 'Kids' ~ ~[[~fed 'k3m9x2ab']]]))
    (j '{"fid":"aaaaaaaaaaa1","name":"Kids","parent":"bbbbbbbbbbb2","refs":[]}' (folder-row:enjs:kinora-json [f1 'Kids' `f2 ~]))
    (j '{"access":{"rev":7}}' (update:enjs:kinora-json [%access 7]))
  ==
--
