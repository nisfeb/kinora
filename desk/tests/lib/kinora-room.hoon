::  tests for lib/kinora-room: every rule of a room on both sides of its
::  boundary. Time is an argument, so a test says what time it is.
::
/-  *kinora
/+  *test, *kinora-room
|%
++  fed  ~fed
++  pel  ~pel
++  nec  ~nec
++  t0   ~2026.6.1
++  at   |=(s=@ud ^-(@da (add t0 (mul s ~s1))))
++  film  ^-(ref [fed 'a1'])
++  da   'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
++  db   'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
++  dc   'cccccccccccccccccccccccccccccccc'
::  distinct devices
++  dv
  |=  n=@ud
  ^-  @t
  =/  h=tape  "0123456789abcdef"
  (crip :(weld (reap 28 'e') ~[(snag (div n 16) h) (snag (mod n 16) h)] "00"))
::  a room of ~fed, device da starts it. ~pel and ~nec are invited.
++  new
  |=  open=?
  ^-  room
  (start film %owner da open (sy ~[pel nec]) fed t0)
++  bt
  |=  [r=room who=ship d=@t act=beat-act w=? s=@ud]
  ^-  room
  (need (beat r who d act w fed (at s)))
++  no
  |=  [r=room who=ship d=@t act=beat-act w=? s=@ud]
  ^-  ?
  ?=(~ (beat r who d act w fed (at s)))
++  ok  |=(c=? ^-(tang ?:(c ~ ~[leaf+"failed"])))
::  what a member sees
++  at-s  |=([r=room s=@ud] ^-(@ud (pos-at r (at s))))
++  ss  |=(l=(list ship) ^-((set ship) (sy l)))
++  fill
  |=  [r=room l=(list [ship @t])]
  ^-  room
  ?~  l  r
  $(l t.l, r (bt r -.i.l +.i.l ~ | 1))
::
++  test-ids
  ;:  weld
    (ok (ok-id 'abcdefgh01234567'))
    (ok !(ok-id 'abcdefgh0123456'))
    (ok !(ok-id 'abcdefgh012345678'))
    (ok !(ok-id 'ABCDEFGH01234567'))
    (ok !(ok-id 'abcdefgh0123456-'))
    (ok !(ok-id 'abcdefgh 123456'))
    (ok (ok-dev da))
    (ok (ok-dev '0123456789abcdef0123456789abcdef'))
    (ok !(ok-dev 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'))
    (ok !(ok-dev 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'))
    (ok !(ok-dev 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaag'))
    (ok !(ok-dev 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'))
    (ok (ok-ship ~sampel-palnet))
    (ok !(ok-ship `@p`(bex 128)))
    (ok (ok-ship `@p`(dec (bex 128))))
  ==
::
++  test-start
  =/  r  (new &)
  ;:  weld
    (expect-eq !>(%.n) !>(play.r))
    (expect-eq !>(0) !>(pos.r))
    (expect-eq !>(`(set [ship @t])`(sy ~[[fed da]])) !>(~(key by devs.r)))
    (expect-eq !>(`(set [ship @t])`~) !>((hold r)))
    (expect-eq !>(%.n) !>((moving r)))
    (expect-eq !>(0) !>((at-s r 100)))
  ==
::
++  test-play-pause-seek
  =/  r  (bt (new &) pel db %play | 1)
  =/  r  (bt r pel db ~ | 11)
  ;:  weld
    (expect-eq !>(%.y) !>(play.r))
    (expect-eq !>(10.000) !>((at-s r 11)))
    (expect-eq !>(%.y) !>((moving r)))
    ::  the place moves with the time
    =/  p  (bt r pel db %pause | 21)
    ;:  weld
      (expect-eq !>(%.n) !>(play.p))
      (expect-eq !>(20.000) !>((at-s p 21)))
      (expect-eq !>(20.000) !>((at-s p 500)))
    ==
    =/  k  (bt r pel db [%seek 61.000] | 12)
    ;:  weld
      (expect-eq !>(61.000) !>((at-s k 12)))
      (expect-eq !>(66.000) !>((at-s k 17)))
    ==
    ::  a place never goes past two days
    (expect-eq !>(max-pos) !>((at-s (bt r pel db [%seek max-pos] | 12) 99.999)))
  ==
::
++  test-seek-bound
  =/  r  (new &)
  ;:  weld
    (ok !(no r pel db [%seek max-pos] | 1))
    (ok (no r pel db [%seek +(max-pos)] | 1))
    (ok (no r pel db [%seek (bex 100)] | 1))
  ==
::
++  test-steering
  =/  closed  (new |)
  =/  r  (bt closed pel db %play | 1)
  =/  s  (bt closed fed da %play | 1)
  =/  o  (bt closed fed db %play | 1)
  ;:  weld
    ::  a guest cannot steer, but it has a seat
    (expect-eq !>(%.n) !>(play.r))
    (expect-eq !>(%.y) !>((~(has by devs.r) [pel db])))
    (expect-eq !>(%.n) !>(play:(bt closed pel db %pause | 1)))
    (expect-eq !>(0) !>(pos:(bt closed pel db [%seek 5.000] | 1)))
    ::  the starter's device can
    (expect-eq !>(%.y) !>(play.s))
    ::  not another device of the starter's ship
    (expect-eq !>(%.n) !>(play.o))
    ::  a device of a guest with the starter's device name is not the starter
    (expect-eq !>(%.n) !>(play:(bt closed pel da %play | 1)))
    ::  an open room lets everybody
    (expect-eq !>(%.y) !>(play:(bt (new &) pel db %play | 1)))
  ==
::
++  test-who-may-beat
  =/  r  (new &)
  ;:  weld
    (ok (no r ~wes db ~ | 1))
    (ok !(no r nec db ~ | 1))
    (ok !(no r fed db ~ | 1))
    ::  after it is dropped, no more
    (ok (no (drop-ship r nec (at 1)) nec db ~ | 2))
  ==
::
++  test-leave
  =/  r  (bt (new &) pel db ~ | 1)
  =/  l  (bt r pel db %leave | 2)
  ;:  weld
    (expect-eq !>(%.y) !>((~(has by devs.r) [pel db])))
    (expect-eq !>(%.n) !>((~(has by devs.l) [pel db])))
    ::  and it comes back
    (expect-eq !>(%.y) !>((~(has by devs:(bt l pel db ~ | 3)) [pel db])))
    ::  the last seat gone starts the five minutes
    =/  e  (bt (bt (new &) fed dc %leave | 4) fed da %leave | 5)
    ;:  weld
      (expect-eq !>(%.y) !>(=(~ devs.e)))
      (expect-eq !>((at 5)) !>(idle.e))
    ==
    ::  and leaving a seat that is not there changes nothing
    (expect-eq !>(%.n) !>((~(has by devs:(bt r nec db %leave | 3)) [nec db])))
  ==
::
++  test-hold-and-release
  =/  r  (bt (bt (new &) pel db %play | 1) pel db ~ | 11)
  =/  h  (bt r nec dc ~ & 21)
  ;:  weld
    (expect-eq !>((ss ~[nec])) !>((hold-ships h)))
    (expect-eq !>(%.n) !>((moving h)))
    ::  the place stood still, and does so for as long as it is held
    (expect-eq !>(20.000) !>((at-s h 21)))
    (expect-eq !>(20.000) !>((at-s h 30)))
    ::  the same device again does not move the end of the hold
    (expect-eq !>((at 30)) !>((next h)))
    (expect-eq !>((ss ~)) !>((hold-ships (need (tick (bt h nec dc ~ & 30) (at 36))))))
    (expect-eq !>((ss ~[nec])) !>((hold-ships (need (tick (bt h nec dc ~ & 30) (at 35))))))
    ::  ready: the room goes on from where it stood
    =/  g  (bt h nec dc ~ | 31)
    ;:  weld
      (expect-eq !>((ss ~)) !>((hold-ships g)))
      (expect-eq !>(20.000) !>((at-s g 31)))
      (expect-eq !>(25.000) !>((at-s g 36)))
      ::  and it may hold again at once, for what it has left
      (expect-eq !>((ss ~[nec])) !>((hold-ships (bt g nec dc ~ & 32))))
    ==
    ::  leaving releases it too
    (expect-eq !>((ss ~)) !>((hold-ships (bt h nec dc %leave | 25))))
    ::  two devices, two ships
    (expect-eq !>((ss ~[nec pel])) !>((hold-ships (bt h pel db ~ & 22))))
    ::  and ours may wait as well
    (expect-eq !>((ss ~[fed])) !>((hold-ships (bt (new &) fed da ~ & 1))))
  ==
::
++  test-hold-ends-after-fifteen-seconds
  =/  r  (bt (bt (new &) pel db %play | 1) nec dc ~ & 10)
  =/  e  (need (tick r (at 25)))
  ;:  weld
    (expect-eq !>((at 25)) !>((next r)))
    (expect-eq !>((ss ~[nec])) !>((hold-ships (need (tick r (at 24))))))
    (expect-eq !>((ss ~)) !>((hold-ships e)))
    (expect-eq !>(~s0) !>((left e nec)))
    ::  the place stood from second 10 to 25 and goes on at 25
    (expect-eq !>(9.000) !>((at-s e 25)))
    (expect-eq !>(14.000) !>((at-s e 30)))
    ::  a tick that comes long after says the same
    (expect-eq !>(13.000) !>((at-s (need (tick r (at 29))) 29)))
    ::  a beat at the very end does not renew it
    (expect-eq !>((ss ~)) !>((hold-ships (bt r nec dc ~ & 25))))
  ==
::  what a ship has left comes back at a quarter of the speed
::
++  test-allowance-comes-back
  =/  r  (bt (new &) pel db ~ & 10)
  ::  it ended at 25, and five seconds are back at 45
  =/  b  (bt (bt r pel db ~ | 26) pel db ~ | 44)
  =/  h  (bt b pel db ~ & 45)
  =/  f  (bt (bt (bt b pel db ~ | 60) pel db ~ | 85) pel db ~ | 99)
  ;:  weld
    (expect-eq !>((ss ~)) !>((hold-ships (bt b pel db ~ & 44))))
    (expect-eq !>((ss ~[pel])) !>((hold-ships h)))
    (expect-eq !>(~s5) !>((left h pel)))
    ::  a hold that is on goes on with less than five seconds left
    (expect-eq !>((ss ~[pel])) !>((hold-ships (bt h pel db ~ & 49))))
    (expect-eq !>((ss ~)) !>((hold-ships (bt h pel db ~ & 50))))
    ::  and it is never more than fifteen
    (expect-eq !>(~s15) !>((left f pel)))
    (expect-eq !>(~s15) !>((left r nec)))
  ==
::  no way around it: a ready, a new seat or another device of the ship
::
++  test-allowance-is-the-ships
  =/  r  (bt (bt (new &) pel db ~ & 10) pel db ~ | 22)
  =/  l  (bt (bt (bt (new &) pel db ~ & 10) pel db %leave | 22) pel db ~ & 22)
  =/  o  (bt (bt (new &) pel db ~ & 10) pel dc ~ & 24)
  ;:  weld
    (expect-eq !>(~s3) !>((left r pel)))
    (expect-eq !>((ss ~)) !>((hold-ships (bt r pel db ~ & 22))))
    (expect-eq !>((ss ~)) !>((hold-ships (bt r pel dc ~ & 23))))
    (expect-eq !>((ss ~)) !>((hold-ships l)))
    ::  a second device joins the hold and does not make it longer
    (expect-eq !>(2) !>(~(wyt in (hold o))))
    (expect-eq !>((at 25)) !>((next o)))
    (expect-eq !>(0) !>(~(wyt in (hold (need (tick o (at 25)))))))
    ::  a seat that ran out does not bring it back either
    =/  s  (need (tick (bt (bt (new &) pel db ~ & 10) fed da ~ | 39) (at 41)))
    ;:  weld
      (expect-eq !>(%.n) !>((~(has by devs.s) [pel db])))
      (expect-eq !>(~s3..c000) !>((left s pel)))
    ==
    ::  each ship has its own
    (expect-eq !>((ss ~[nec])) !>((hold-ships (bt r nec dc ~ & 22))))
    ::  and it goes with the ship
    (expect-eq !>(%.n) !>((~(has by bank:(drop-ship r pel (at 23))) pel)))
  ==
::  a pause while the room waits is news, and the allowance is not
::
++  test-sig
  =/  h  (bt (bt (new &) pel db %play | 1) nec dc ~ & 10)
  ;:  weld
    (expect-eq !>(%.n) !>(=((sig h (at 11)) (sig (bt h pel db %pause | 11) (at 11)))))
    (expect-eq !>(%.y) !>(=((sig h (at 11)) (sig (bt h pel db ~ | 11) (at 11)))))
  ==
::
++  test-seat-expires-after-thirty-seconds
  =/  r  (bt (new &) pel db ~ | 1)
  ;:  weld
    (expect-eq !>(%.y) !>((~(has by devs:(need (tick r (at 30)))) [pel db])))
    (expect-eq !>(%.n) !>((~(has by devs:(need (tick r (at 31)))) [pel db])))
    ::  the starter's own seat goes at 30 too
    (expect-eq !>(%.n) !>((~(has by devs:(need (tick r (at 30)))) [fed da])))
    ::  a beat keeps it
    (expect-eq !>(%.y) !>((~(has by devs:(need (tick (bt r pel db ~ | 20) (at 49)))) [pel db])))
    (expect-eq !>(%.n) !>((~(has by devs:(need (tick (bt r pel db ~ | 20) (at 50)))) [pel db])))
  ==
::
++  test-empty-room-lasts-five-minutes
  =/  r  (new &)
  =/  e  (need (tick r (at 30)))
  ;:  weld
    (expect-eq !>(%.y) !>(=(~ devs.e)))
    (expect-eq !>((at 30)) !>(idle.e))
    (expect-eq !>(%.y) !>(?=(^ (tick r (at 329)))))
    (expect-eq !>(%.y) !>(?=(~ (tick r (at 330)))))
    (expect-eq !>(%.y) !>(?=(~ (tick r (at 331)))))
    ::  somebody back in time keeps it
    (expect-eq !>(%.y) !>(?=(^ (tick (bt (need (tick r (at 100))) pel db ~ | 100) (at 429)))))
  ==
::
++  test-no-room-lasts-twelve-hours
  =/  r  (new &)
  ::  somebody was seen five seconds before the twelve hours are up
  =.  devs.r  (my ~[[[pel db] [(add t0 (sub ~h12 ~s5)) |]]])
  ;:  weld
    (expect-eq !>((add t0 ~h12)) !>((next r)))
    (expect-eq !>(%.y) !>(?=(^ (tick r (add t0 (sub ~h12 ~s1))))))
    (expect-eq !>(%.y) !>(?=(~ (tick r (add t0 ~h12)))))
    (expect-eq !>(%.y) !>(?=(~ (tick r (add t0 (add ~h12 ~s1))))))
  ==
::
++  test-a-seat-that-goes-while-another-stays
  =/  r  (new &)
  =.  idle.r  (at 30)
  =.  devs.r  (my ~[[[pel db] [(at 390) |]] [[nec dc] [(at 365) |]]])
  =/  e  (need (tick r (at 395)))
  ;:  weld
    ::  the room was empty once, long ago, and is not now
    (expect-eq !>((at 395)) !>((next r)))
    (expect-eq !>((ss ~[pel])) !>(~(key by (seats e))))
  ==
::  asking for a place before it was made gives the place
::
++  test-place-before-it-was-made
  =/  r  (bt (new &) pel db %play | 10)
  ;:  weld
    (expect-eq !>(0) !>((at-s r 9)))
    (expect-eq !>(0) !>((at-s r 0)))
    (expect-eq !>(0) !>((at-s r 10)))
    (expect-eq !>(1.000) !>((at-s r 11)))
  ==
::
++  test-leaving-an-empty-room-does-not-keep-it
  =/  e  (need (tick (new &) (at 30)))
  =/  l  (bt e pel db %leave | 200)
  (expect-eq !>((at 30)) !>(idle.l))
::
++  test-next
  =/  r  (new &)
  =/  p  (bt r pel db ~ | 10)
  =/  h  (bt p nec dc ~ & 12)
  ;:  weld
    ::  the starter's seat was seen at 0 and ends at 30
    (expect-eq !>((at 30)) !>((next r)))
    (expect-eq !>((at 30)) !>((next p)))
    ::  a hold ends at 27, before the seats
    (expect-eq !>((at 27)) !>((next h)))
    ::  an empty room ends at the five minutes
    (expect-eq !>((at 330)) !>((next (need (tick r (at 30))))))
    ::  nothing is later than twelve hours
    (expect-eq !>(%.y) !>((lte (next r) (add t0 ~h12))))
  ==
::
++  test-ship-device-cap
  =/  r  (new &)
  =/  eight  (fill r (turn (gulf 0 7) |=(n=@ud [pel (dv n)])))
  ;:  weld
    (expect-eq !>(8) !>((~(got by (seats eight)) pel)))
    (expect-eq !>(9) !>(~(wyt by devs.eight)))
    ::  a ninth is refused, an old one may beat, another ship may come
    (ok (no eight pel (dv 8) ~ | 1))
    (ok !(no eight pel (dv 7) ~ | 1))
    (ok !(no eight nec (dv 8) ~ | 1))
  ==
::
++  test-device-cap
  =/  all  (sy (turn (gulf 1 20) |=(n=@ud `@p`n)))
  =/  r  (start film %owner da & all fed t0)
  ::  ours is one, 31 more fill the room, in ships of eight
  =/  full  (fill r (turn (gulf 0 30) |=(n=@ud [`@p`(add 1 (div n 8)) (dv n)])))
  ;:  weld
    (expect-eq !>(32) !>(~(wyt by devs.full)))
    (ok (no full `@p`1 (dv 40) ~ | 1))
    (ok (no full `@p`9 (dv 40) ~ | 1))
    (ok !(no full `@p`4 (dv 24) ~ | 1))
  ==
::
++  test-ship-cap
  =/  all  (sy (turn (gulf 1 20) |=(n=@ud `@p`n)))
  =/  r  (start film %owner da & all fed t0)
  ::  ours is one ship, 15 more make 16
  =/  full  (fill r (turn (gulf 1 15) |=(n=@ud [`@p`n (dv 0)])))
  ;:  weld
    (expect-eq !>(16) !>(~(wyt by (seats full))))
    (ok (no full `@p`16 (dv 0) ~ | 1))
    ::  those who are here may bring a second device
    (ok !(no full `@p`15 (dv 1) ~ | 1))
    ::  and when one leaves, another can come
    (ok !(no (bt full `@p`3 (dv 0) %leave | 2) `@p`16 (dv 0) ~ | 3))
  ==
::
++  test-drop-ship
  =/  r  (bt (bt (bt (new &) pel db %play | 1) pel dc ~ & 5) nec da ~ | 6)
  =/  d  (drop-ship r pel (at 7))
  ;:  weld
    (expect-eq !>(%.n) !>((~(has in ships.d) pel)))
    (expect-eq !>(%.y) !>((~(has in ships.d) nec)))
    (expect-eq !>((ss ~)) !>((hold-ships d)))
    (expect-eq !>(%.n) !>((~(has by (seats d)) pel)))
    (expect-eq !>(%.y) !>((~(has by (seats d)) nec)))
    ::  and the place went on from where it stood
    (expect-eq !>(%.y) !>(play.d))
    (expect-eq !>(4.000) !>((at-s d 7)))
    (expect-eq !>(6.000) !>((at-s d 9)))
    ::  with the last seat the room is empty
    =/  e  (drop-ship (drop-ship (drop-ship r pel (at 7)) nec (at 8)) fed (at 9))
    ;:  weld
      (expect-eq !>((at 9)) !>(idle.e))
      (expect-eq !>((at 9)) !>(idle:(drop-ship e pel (at 20))))
      ::  a ship that was not there leaves the idle time alone
      (expect-eq !>(idle.r) !>(idle:(drop-ship r ~wes (at 7))))
    ==
  ==
::
++  test-views
  =/  r  (bt (bt (bt (new &) pel db ~ | 1) pel dc ~ & 2) nec da ~ | 3)
  ;:  weld
    (expect-eq !>(`(map ship @ud)`(my ~[[fed 1] [pel 2] [nec 1]])) !>((seats r)))
    ::  two devices of one ship, only one waits: the ship waits
    (expect-eq !>((ss ~[pel])) !>((hold-ships r)))
  ==
::  a room of state-4: a hold keeps its end, the first of two for one ship
::
++  test-from-4
  =/  old=room-4
    :*  film  %owner  da  &  t0  t0  (sy ~[pel nec])
        %-  ~(gas by *(map [ship @t] seat-4))
        :~  [[fed da] [(at 9) | *@da]]
            [[pel db] [(at 9) & (at 17)]]
            [[pel dc] [(at 9) & (at 20)]]
            [[nec db] [(at 9) | (at 60)]]
            [[nec dc] [(at 9) & (at 8)]]
        ==
        &  4.000  (at 9)
    ==
  =/  r  (from-4 old)
  ;:  weld
    (expect-eq !>(`(map ship @dr)`(my ~[[pel ~s8] [nec ~s0]])) !>(bank.r))
    (expect-eq !>((ss ~[pel])) !>((hold-ships (need (tick r (at 16))))))
    (expect-eq !>((ss ~)) !>((hold-ships (need (tick r (at 17))))))
    (expect-eq !>(5) !>(~(wyt by devs.r)))
  ==
--
