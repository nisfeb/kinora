::  tests for lib/kinora-web
::
/+  *test, *kinora-web
|%
++  t2  ^-(track ['aac' 'eng' 'Stereo' 2 &])
++  film
  ^-  info
  ['mp4' 'h264' 'High' 31 'yuv420p' 720 60.012 ~[t2 ['ac3' 'fra' '' 6 |]]]
++  chrome  ^-(caps [52 | & & & & | 0])
++  go  |=([i=info ask=(unit @ud) most=(unit @ud) a=(unit @ud)] (decide i chrome ask most a))
++  box
  |=  [n=@t t=@t]
  ^-  @t
  ctr:(need (info-of n (need (de:json:html t))))
++  test-probe
  =/  back  (info-of 'x.mp4' (probe-json film))
  ;:  weld
    (expect-eq !>(`film) !>(back))
    ::  from another ship: anything at all must not crash
    (expect-eq !>(~) !>((info-of 'x' ~)))
    (expect-eq !>(~) !>((info-of 'x' (need (de:json:html '{"streams":[1,{"codec_type":[]}]}')))))
    %+  expect-eq  !>(`(unit info)``['' '' '' 0 '' 0 0 ~])
    !>((info-of 'x.mkv' (need (de:json:html '{"streams":[{"codec_type":"video","level":-99,"height":"x"}]}'))))
    ::  F64: a cover picture is no film, and the name decides for webm
    (expect-eq !>(~) !>((info-of 'x.mkv' (need (de:json:html '{"streams":[{"codec_type":"video","disposition":{"attached_pic":1}}]}')))))
    (expect-eq !>('webm') !>((box 'x.webm' '{"streams":[{"codec_type":"video"}],"format":{"format_name":"matroska,webm"}}')))
    (expect-eq !>('') !>((box 'x.mkv' '{"streams":[{"codec_type":"video"}],"format":{"format_name":"matroska,webm"}}')))
    (expect-eq !>('') !>((box 'x.webm' '{"streams":[{"codec_type":"video"}],"format":{"format_name":"matroska"}}')))
    (expect-eq !>('mp4') !>((box 'x.mp4' '{"streams":[{"codec_type":"video"}],"format":{"format_name":"mov,mp4,m4a"}}')))
  ==
++  test-decide
  =/  f=info   film
  =/  t=track  t2
  =/  tiny=caps  =/(c chrome c(high 480))
  ;:  weld
    (expect-eq !>(`plan`&+'video/mp4') !>((go film ~ ~ ~)))
    (expect-eq !>(`plan`&+'video/mp4') !>((go film `720 `1.080 `0)))
    ::  a smaller picture, the owner's limit, other sound
    (expect-eq !>(`plan`|+[`480 0]) !>((go film `480 ~ ~)))
    (expect-eq !>(`plan`|+[`360 0]) !>((go film `480 `361 ~)))
    (expect-eq !>(`plan`|+[~ 1]) !>((go film ~ ~ `1)))
    (expect-eq !>(`plan`&+'video/mp4') !>((go film ~ ~ `9)))
    ::  a small screen sizes a conversion, but does not ask for one
    (expect-eq !>(`plan`&+'video/mp4') !>((decide film tiny ~ ~ ~)))
    (expect-eq !>(`plan`|+[`480 0]) !>((decide f(ctr '') tiny ~ ~ ~)))
    (expect-eq !>(`plan`|+[`360 0]) !>((decide film tiny `360 ~ ~)))

    (expect-eq !>(`plan`&+'video/mp4') !>((go film ~ ~ `2)))
    ::  F64: only AV1 and VP9 stay in webm
    (expect-eq !>(`plan`&+'video/webm') !>((go f(ctr 'webm', codec 'vp9') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(ctr 'webm', codec 'h264') ~ ~ ~)))
    ::  what a browser cannot take
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(codec 'hevc') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(ctr '') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(profile 'High 10') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(level 62) ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(audio ~[t(codec 'dts')]) ~ ~ ~)))
    ::  F64: 4:2:2 and 4:4:4 picture, no H.264 in the browser, the level's edge
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(profile 'High 4:2:2') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(profile 'High 4:4:4 Predictive') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(pix 'yuv410p') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((decide f(level 0) [0 | & & & & | 0] ~ ~ ~)))
    (expect-eq !>(`plan`&+'video/mp4') !>((go f(level 52) ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(level 53) ~ ~ ~)))
    (expect-eq !>(`plan`&+'video/mp4') !>((go f(height 720) `720 ~ ~)))
    (expect-eq !>(`plan`&+'video/mp4') !>((decide f [52 | & & & & | 720] ~ ~ ~)))
    (expect-eq !>(`plan`|+[`2 0]) !>((go f `1 ~ ~)))
    (expect-eq !>(`plan`&+'video/mp4') !>((go f(audio ~) ~ ~ ~)))
    (expect-eq !>(51) !>(h264:(caps-of (need (de:json:html '{"h264":5.1,"aac":true}')))))
    (expect-eq !>(0) !>(h264:(caps-of (need (de:json:html '{"h264":false}')))))
  ==
::  equal keys keep their order, and neither they nor sorted ones take long
::
++  test-order
  =/  up  |=([a=[@ud *] b=[@ud *]] (lth -.a -.b))
  =/  same=(list [@ud @ud])  (turn (gulf 1 20.000) |=(n=@ud [7 n]))
  =/  tidy=(list [@ud @ud])  (turn (gulf 1 20.000) |=(n=@ud [n n]))
  ;:  weld
    %+  expect-eq
      !>(`(list [@ud @t])`~[[1 'x'] [2 'b'] [2 'a'] [3 'c']])
    !>((order `(list [@ud @t])`~[[3 'c'] [2 'b'] [1 'x'] [2 'a']] up))
    (expect-eq !>(`(list @)`~) !>((order `(list @)`~ lth)))
    (expect-eq !>(same) !>((order same up)))
    (expect-eq !>(tidy) !>((order (flop tidy) up)))
  ==
++  test-names
  ;:  weld
    (expect-eq !>(['Quiet Storm' `2.022]) !>((title-of 'Quiet Storm (2022).mp4')))
    (expect-eq !>(['Harbor Lights (720p)' `2.001]) !>((title-of 'Harbor Lights (2001) - 720p.mp4')))
    (expect-eq !>(['No Info Here' ~]) !>((title-of 'No Info Here.mkv')))
    (expect-eq !>(['(1999)' ~]) !>((title-of '(1999).mkv')))
    (expect-eq !>(['Harbor Lights' `2.001]) !>((title-of 'Harbor.Lights.2001.1080p.BluRay.x264-GRP.mkv')))
    (expect-eq !>(['Mr Robot' ~]) !>((title-of 'Mr.Robot.mkv')))
    (expect-eq !>(['Blade Runner 2049' ~]) !>((title-of 'Blade Runner 2049.mkv')))
    (expect-eq !>(['Blade Runner 2049' `2.017]) !>((title-of 'Blade.Runner.2049.2017.1080p.mkv')))
    (expect-eq !>(['Big Film' `2.001]) !>((title-at '/m/Big Film (2001)/movie.mkv')))
    (expect-eq !>(['Solo' ~]) !>((title-at '/m/Solo.mkv')))
    (expect-eq !>(['Harbor Lights' `1.999]) !>((title-of 'Harbor_Lights_1999_1080p.mkv')))
    (expect-eq !>(['1917 Big Film' ~]) !>((title-of '1917 Big Film.mkv')))
    (expect-eq !>(['Film 20th Day' ~]) !>((title-of 'Film 20th Day.mkv')))
    (expect-eq !>(['Film 1234 Part' ~]) !>((title-of 'Film 1234 Part.mkv')))
    (expect-eq !>(['movie' ~]) !>((title-at 'movie.mkv')))
    (expect-eq !>(['movie' ~]) !>((title-at '/movie.mkv')))
    (expect !>((extra 'Film-sample')))
    (expect !>(!(extra '-sample.mkv')))
    (expect !>(!(extra 'A.mkv')))
    (expect !>((extra 'Film (2001)-sample.mkv')))
    (expect !>((extra 'Film.Trailer.mp4')))
    (expect !>(!(extra 'Sample Size (2009).mkv')))
    (expect-eq !>('quiet storm') !>((sort-of 'The Quiet Storm')))
    (expect !>((is-video 'A.MKV')))
    (expect !>(!(is-video '.hid.mkv')))
    (expect !>(!(is-video 'a.nfo')))
    (expect-eq !>('b.mkv') !>((base '/a/b.mkv')))
    (expect-eq !>('/a') !>((parent '/a/b')))
    (expect-eq !>('/') !>((parent '/a')))
    (expect-eq !>('/a/b') !>((clean '//a/b/')))
    (expect-eq !>('') !>((clean '/')))
    (expect-eq !>('my-films') !>((slug 'My Films!' ~)))
    ::  F64: the edges of the letters and the digits, and nothing else
    (expect-eq !>('az-09') !>((slug 'AZ 09{/!' ~)))
    (expect-eq !>('film') !>((sort-of 'A Film')))
    (expect-eq !>('eye') !>((sort-of 'An Eye')))
    (expect-eq !>('anchor') !>((sort-of 'Anchor')))
    (expect-eq !>('abc') !>((sort-of 'Abc')))
    (expect-eq !>(['Heat' ~]) !>((title-of 'Heat')))
    (expect-eq !>(9.000) !>((milli (need (de:json:html '"9"')))))
    (expect-eq !>(0) !>((milli (need (de:json:html '".5"')))))
    (expect-eq !>(123.456.789.012.345.000) !>((milli (need (de:json:html '"123456789012345"')))))
    (expect-eq !>(0) !>((milli (need (de:json:html '"1234567890123456"')))))
    (expect-eq !>('films-3') !>((slug '???' (silt `(list @t)`~['films' 'films-2']))))
  ==
--
