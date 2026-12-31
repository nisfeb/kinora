::  kinora-web: the parts of app/kinora-web that need no ship
::
::    Reading ffprobe's answer, choosing how to play a film, and names.
::    A probe can come from another ship, so nothing here crashes on
::    JSON of the wrong shape: a missing or odd value reads as 0 or ''.
::
|%
+$  track  [codec=@t lang=@t title=@t channels=@ud def=?]
::  $info: what a film file holds. ctr is mp4, webm or '' for the rest,
::  level is as ffprobe says it (41 is 4.1) and ms is the length.
::
+$  info
  $:  ctr=@t
      codec=@t
      profile=@t
      level=@ud
      pix=@t
      height=@ud
      ms=@ud
      audio=(list track)
  ==
::  $caps: what a browser says it can play. h264 is its level times ten.
::
+$  caps  [h264=@ud hevc=? av1=? vp9=? aac=? opus=? ac3=? high=@ud]
::  $plan: the file as it is (& and its type), or made anew (|, a height
::  when it must shrink, and which sound)
::
+$  plan  (each @t [height=(unit @ud) audio=@ud])
::
::  +order: a stable merge sort. The time of +sort grows with the square of the
::  length when many keys are equal or in order already, and the titles of a
::  friend can be both. So a list that can be long goes through this one.
::
++  order
  |*  [l=(list) cmp=$-(^ ?)]
  =>  .(l (homo l))
  =/  n  (lent l)
  |-  ^+  l
  ?:  (lth n 2)  l
  =/  h  (div n 2)
  =/  a=_l  $(n h, l (scag h l))
  =/  b=_l  $(n (sub n h), l (slag h l))
  =/  out=_l  ~
  |-  ^+  l
  ?~  a  (weld (flop out) b)
  ?~  b  (weld (flop out) a)
  ?:  &((cmp i.b i.a) !(cmp i.a i.b))
    $(b t.b, out [i.b out])
  $(a t.a, out [i.a out])
::
::  json, read without crashing
::
++  get
  |=  [j=json k=@t]
  ^-  json
  ?.(?=([%o *] j) ~ (~(gut by p.j) k ~))
++  str
  |=  j=json
  ^-  @t
  ?+(j '' [%s *] p.j, [%n *] p.j)
++  arr  |=(j=json ^-((list json) ?.(?=([%a *] j) ~ p.j)))
++  yes  |=(j=json ^-(? ?:(?=([%b *] j) p.j |)))
::  a decimal, times a thousand: "60.012000" is 60.012
::
++  milli
  |=  j=json
  ^-  @ud
  =/  t=tape  (trip (end [3 32] (str j)))
  =/  digit   |=(c=@ &((gte c '0') (lte c '9')))
  =/  whole   |-(^-(tape ?~(t ~ ?.((digit i.t) ~ [i.t $(t t.t)]))))
  =/  rest    (slag (lent whole) t)
  =/  frac=tape
    ?.  ?=([%'.' *] rest)  ~
    =/  f=tape  t.rest
    |-(^-(tape ?~(f ~ ?.((digit i.f) ~ [i.f $(f t.f)]))))
  ?:  |(=(~ whole) (gth (lent whole) 15))  0
  %-  scan  :_  dem
  (weld whole (scag 3 (weld frac "000")))
++  nat  |=(j=json ^-(@ud (div (milli j) 1.000)))
::
::  names
::
++  low  |=(t=@t ^-(@t (crip (cass (trip t)))))
++  trim
  |=  t=tape
  ^-  tape
  =/  head  |-(^-(tape ?~(t ~ ?:(=(' ' i.t) $(t t.t) t))))
  =/  back  (flop head)
  (flop |-(^-(tape ?~(back ~ ?:(=(' ' i.back) $(back t.back) back)))))
++  base
  |=  path=@t
  ^-  @t
  =/  t=tape  (trip path)
  =/  i=(unit @ud)  (find "/" (flop t))
  ?~(i path (crip (slag (sub (lent t) u.i) t)))
::  the folder that holds it. That of a top folder is '/'
::
++  parent
  |=  path=@t
  ^-  @t
  =/  n  (met 3 (base path))
  =/  p  (end [3 (sub (met 3 path) (min (met 3 path) +(n)))] path)
  ?:(=('' p) '/' p)
::  one slash at the start and none at the end. '/' alone is ''
::
++  clean
  |=  path=@t
  ^-  @t
  =/  t=tape  (trip path)
  =/  fore=tape  |-(^-(tape ?~(t ~ ?:(=('/' i.t) $(t t.t) t))))
  =/  back=tape  (flop fore)
  =.  fore  (flop |-(^-(tape ?~(back ~ ?:(=('/' i.back) $(back t.back) back)))))
  ?~(fore '' (crip ['/' fore]))
++  ext
  |=  name=@t
  ^-  @t
  =/  t=tape  (trip name)
  =/  i=(unit @ud)  (find "." (flop t))
  ?~(i '' (low (crip (slag (sub (lent t) u.i) t))))
++  video
  ^-  (set @t)
  %-  silt
  ^-  (list @t)
  ~['mp4' 'm4v' 'mkv' 'webm' 'mov' 'avi' 'ts' 'm2ts' 'mpg' 'mpeg' 'wmv' 'flv']
++  is-video
  |=  name=@t
  ^-  ?
  &(!=('.' (end 3 name)) (~(has in video) (ext name)))
::  "Harbor Lights (2001) - 720p.mp4" is "Harbor Lights (720p)" of 2001
::
++  title-of
  |=  name=@t
  ^-  [title=@t year=(unit @ud)]
  =/  t=tape  (trip name)
  =/  e  (met 3 (ext name))
  =?  t  (gth e 0)  (scag (sub (lent t) +(e)) t)
  ::  "Harbor.Lights.2001.1080p.mkv" is a name with dots for spaces
  =?  t  ?=(~ (find " " t))  (turn t |=(c=@tD ?:(|(=('.' c) =('_' c)) ' ' c)))
  =/  whole=@t  (crip (trim t))
  =/  i=@ud  1
  |-  ^-  [title=@t year=(unit @ud)]
  ?:  (gte i (lent t))
    =/  b  (bare (trim t))
    ?~  b  [whole ~]
    [(crip head.u.b) `year.u.b]
  =/  y  (rust (swag [i 6] t) (ifix [pal par] (stun [4 4] nud)))
  ?~  y  $(i +(i))
  =/  head  (trim (scag i t))
  ?~  head  [whole ~]
  =/  rest  (trim (slag (add i 6) t))
  =?  rest  ?=([%'-' *] rest)  (trim t.rest)
  :_  `(scan u.y dem)
  (crip ?~(rest head :(weld head " (" rest ")")))
::  a year with no brackets, after the first word: "Harbor Lights 2001 1080p"
::  the last one with a word after it, so "Blade Runner 2049.mkv" keeps its name
::
++  bare
  |=  t=tape
  ^-  (unit [head=tape year=@ud])
  =/  w=(list tape)  (fall (rush (crip t) (more ace (star ;~(less ace prn)))) ~)
  =|  [head=tape got=(unit [head=tape year=@ud])]
  |-  ^-  (unit [head=tape year=@ud])
  ?~  w  got
  =?  got  &(?=(^ head) ?=(^ t.w) ?=(^ (rust i.w (stun [4 4] nud))) ?|(=("19" (scag 2 i.w)) =("20" (scag 2 i.w))))
    `[head (scan i.w dem)]
  $(w t.w, head ?~(head i.w :(weld head " " i.w)))
::  the title of a file by its path. A name like "movie.mkv" says nothing, so the folder's name is used
::
++  title-at
  |=  path=@t
  ^-  [title=@t year=(unit @ud)]
  =/  r  (title-of (base path))
  ?.  (~(has in generic) (low title.r))  r
  =/  dir=@t  (base (parent path))
  ?:  =('' dir)  r
  (title-of (cat 3 dir '.x'))
++  generic  `(set @t)`(silt ~['movie' 'film' 'video' 'main' 'feature'])
::  a sample or a trailer is no film
::
++  extra
  |=  name=@t
  ^-  ?
  =/  t=tape  (trip name)
  =/  e  (met 3 (ext name))
  =?  t  (gth e 0)  (scag (sub (lent t) +(e)) t)
  =.  t  (cass t)
  %+  lien  `(list tape)`["-sample" "-trailer" " trailer" ".trailer" "_trailer" ~]
  |=  s=tape
  &((gth (lent t) (lent s)) =(s (slag (sub (lent t) (lent s)) t)))
++  sort-of
  |=  title=@t
  ^-  @t
  =/  t=tape  (cass (trip title))
  %-  crip
  ?:  =("the " (scag 4 t))  (slag 4 t)
  ?:  =("an " (scag 3 t))   (slag 3 t)
  ?:  =("a " (scag 2 t))    (slag 2 t)
  t
::  an id for a library, from its name. used are taken
::
++  slug
  |=  [name=@t used=(set @t)]
  ^-  @t
  =/  t=tape
    %+  murn  (cass (trip name))
    |=  c=@tD
    ^-  (unit @tD)
    ?:  |(&((gte c 'a') (lte c 'z')) &((gte c '0') (lte c '9')))  `c
    ?:(=(' ' c) `'-' ~)
  =/  s=@t  (crip (scag 24 t))
  =?  s  =('' s)  'films'
  ?.  (~(has in used) s)  s
  =/  n=@ud  2
  |-  ^-  @t
  =/  u=@t  (rap 3 s '-' (crip (a-co:co n)) ~)
  ?.((~(has in used) u) u $(n +(n)))
::
::  films
::
::  ffprobe says "mov,mp4,m4a" of every mp4, and "matroska,webm" of
::  every mkv, so the name decides for webm. ~ is no picture.
::
++  info-of
  |=  [name=@t j=json]
  ^-  (unit info)
  =/  all=(list json)  (arr (get j 'streams'))
  =/  type  |=([s=json t=@t] =(t (str (get s 'codec_type'))))
  =/  see
    %+  skim  all
    |=  s=json
    &((type s 'video') =(0 (nat (get (get s 'disposition') 'attached_pic'))))
  ?~  see  ~
  =/  v=json  i.see
  =/  form  (get j 'format')
  =/  names  (trip (str (get form 'format_name')))
  :-  ~
  :*  ?:  ?=(^ (find "mp4" names))  'mp4'
      ?:(&(?=(^ (find "webm" names)) =('webm' (ext name))) 'webm' '')
      (str (get v 'codec_name'))
      (str (get v 'profile'))
      (nat (get v 'level'))
      (str (get v 'pix_fmt'))
      (nat (get v 'height'))
      (milli (get form 'duration'))
      %+  turn  (scag 32 (skim all |=(s=json (type s 'audio'))))
      |=  s=json
      ^-  track
      =/  tags  (get s 'tags')
      :*  (str (get s 'codec_name'))
          (str (get tags 'language'))
          (end [3 100] (str (get tags 'title')))
          (nat (get s 'channels'))
          !=(0 (nat (get (get s 'disposition') 'default')))
      ==
  ==
::  the same, as JSON that +info-of reads back: what one ship tells another
::
++  probe-json
  |=  i=info
  ^-  json
  =/  num    numb:enjs:format
  =/  pairs  pairs:enjs:format
  %-  pairs
  :~  :-  'format'
      %-  pairs
      :~  ['format_name' s+?:(=('' ctr.i) 'other' ctr.i)]
          =/  s=tape  (a-co:co (div ms.i 1.000))
          =/  f=tape  (a-co:co (add 1.000 (mod ms.i 1.000)))
          ['duration' s+(crip :(weld s "." (slag 1 f)))]
      ==
      :-  'streams'
      :-  %a
      :-  %-  pairs
          :~  ['codec_type' s+'video']  ['codec_name' s+codec.i]
              ['profile' s+profile.i]  ['level' (num level.i)]
              ['pix_fmt' s+pix.i]  ['height' (num height.i)]
          ==
      %+  turn  audio.i
      |=  t=track
      ^-  json
      %-  pairs
      :~  ['codec_type' s+'audio']  ['codec_name' s+codec.t]
          ['channels' (num channels.t)]
          ['disposition' (pairs ~[['default' (num ?:(def.t 1 0))]])]
          ['tags' (pairs ~[['language' s+lang.t] ['title' s+title.t]])]
      ==
  ==
++  caps-of
  |=  j=json
  ^-  caps
  =/  has  |=(k=@t (yes (get j k)))
  :*  (div (milli (get j 'h264')) 100)
      (has 'hevc')  (has 'av1')  (has 'vp9')
      (has 'aac')  (has 'opus')  (has 'ac3')
      (nat (get j 'maxHeight'))
  ==
::  the track that a player starts with
::
++  first-audio
  |=  l=(list track)
  ^-  @ud
  =/  i=@ud  0
  |-  ^-  @ud
  ?~  l  0
  ?:(def.i.l i $(l t.l, i +(i)))
++  see-ok
  |=  [i=info c=caps]
  ^-  ?
  ?+  codec.i  |
      %hevc  hevc.c
      %av1   av1.c
      %vp9   vp9.c
      %h264
    ?&  (gth h264.c 0)
        (lte level.i h264.c)
        %-  ~(has in (silt `(list @t)`~['yuv420p' 'yuv422p' 'yuv444p' 'yuvj420p' 'yuvj422p' 'yuvj444p' 'nv12' 'gray']))
        pix.i
        =(~ (find "High 10" (trip profile.i)))
        =(~ (find "High 4:" (trip profile.i)))
    ==
  ==
++  hear-ok
  |=  [t=track c=caps]
  ^-  ?
  ?+  codec.t  |
    %aac   aac.c
    %opus  opus.c
    %ac3   ac3.c
    %eac3  ac3.c
    %mp3   &
  ==
::  the cheapest way to play it: gateway/media/decide.js, without the
::  copy of a picture into another container
::
++  decide
  |=  [i=info c=caps ask=(unit @ud) most=(unit @ud) audio=(unit @ud)]
  ^-  plan
  =/  hard=@ud
    %+  roll  `(list (unit @ud))`~[ask most]
    |=([u=(unit @ud) a=_height.i] ?~(u a (min a u.u)))
  =/  small  (lth hard height.i)
  ::  the screen only sizes a picture that is made anyway
  =/  top  ?:(=(0 high.c) hard (min hard high.c))
  =/  first  (first-audio audio.i)
  =/  n=@ud  ?:(&(?=(^ audio) (lth u.audio (lent audio.i))) u.audio first)
  =/  home=(unit @t)
    ?+  ctr.i  ~
      %mp4   ?:(?=(?(%h264 %hevc %av1 %vp9) codec.i) `'video/mp4' ~)
      %webm  ?:(?=(?(%av1 %vp9) codec.i) `'video/webm' ~)
    ==
  ?:  ?&  ?=(^ home)  !small  =(n first)  (see-ok i c)
          |(=(~ audio.i) (hear-ok (snag n audio.i) c))
      ==
    &+u.home
  |+[?.((lth top height.i) ~ `(max 2 (mul 2 (div top 2)))) n]
--
