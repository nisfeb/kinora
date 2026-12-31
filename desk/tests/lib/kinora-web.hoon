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
++  test-probe
  =/  back  (info-of 'x.mp4' (probe-json film))
  ;:  weld
    (expect-eq !>(`film) !>(back))
    ::  from another ship: anything at all must not crash
    (expect-eq !>(~) !>((info-of 'x' ~)))
    (expect-eq !>(~) !>((info-of 'x' (need (de:json:html '{"streams":[1,{"codec_type":[]}]}')))))
    %+  expect-eq  !>(`(unit info)``['' '' '' 0 '' 0 0 ~])
    !>((info-of 'x.mkv' (need (de:json:html '{"streams":[{"codec_type":"video","level":-99,"height":"x"}]}'))))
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
    ::  what a browser cannot take
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(codec 'hevc') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(ctr '') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(profile 'High 10') ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(level 62) ~ ~ ~)))
    (expect-eq !>(`plan`|+[~ 0]) !>((go f(audio ~[t(codec 'dts')]) ~ ~ ~)))
    (expect-eq !>(`plan`&+'video/mp4') !>((go f(audio ~) ~ ~ ~)))
    (expect-eq !>(51) !>(h264:(caps-of (need (de:json:html '{"h264":5.1,"aac":true}')))))
    (expect-eq !>(0) !>(h264:(caps-of (need (de:json:html '{"h264":false}')))))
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
    (expect-eq !>('films-3') !>((slug '???' (silt `(list @t)`~['films' 'films-2']))))
  ==
--
