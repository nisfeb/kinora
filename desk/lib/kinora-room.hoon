::  kinora-room: the rules of a room for watching together. Pure.
::
::    docs/TOGETHER.md says what each rule is for. Time is an argument and
::    nothing here reads a clock. Every arm that takes a request gives ~
::    for a no, and the agent turns that into a nack.
::
/-  *kinora
|%
++  max-rooms    8                ::  on one ship
++  max-ships    16               ::  invited, and with a seat, in one room
++  max-devs     32               ::  seats in one room
++  max-ship-devs  8              ::  seats of one ship, so it cannot fill the room
++  max-invites  8                ::  open invitations from one ship
++  max-visits   128              ::  and from all
++  max-pos      172.800.000      ::  48 hours, in milliseconds
++  hold-for     ~s15             ::  the room waits this long for one ship
++  hold-min     ~s5              ::  which needs this much left to begin a hold
++  refill       4                ::  and gets a second back in this many
++  seat-for     ~s30             ::  a seat not seen for this long is dropped
++  empty-for    ~m5              ::  a room without a seat lasts this long
++  live-for     ~h12             ::  and no room lasts longer than this
::  ids from anywhere: 16 of a-z0-9, and 32 hex characters
::
++  ok-id
  |=  t=@t
  ^-  ?
  &(=(16 (met 3 t)) ?=(^ (rush t (star ;~(pose low nud)))))
++  ok-dev
  |=  t=@t
  ^-  ?
  &(=(32 (met 3 t)) ?=(^ (rush t (star ;~(pose nud (shim 'a' 'f'))))))
::  a ship from anywhere: no bigger than a comet
::
++  ok-ship  |=(s=@p ^-(? (lte (met 3 s) 16)))
::  milliseconds in a span
++  ms  |=(d=@dr ^-(@ud (div (mul d 1.000) ~s1)))
::  where a place that stood at pos at time at is now
::
++  drift
  |=  [moving=? pos=@ud at=@da now=@da]
  ^-  @ud
  ?.  &(moving (gth now at))  pos
  (min max-pos (add pos (ms (sub now at))))
::  the devices that the room waits for
::
++  hold
  |=  r=room
  ^-  (set [ship @t])
  %-  silt
  %+  murn  ~(tap by devs.r)
  |=  [k=[ship @t] q=seat]
  ?:(wait.q `k ~)
++  moving  |=(r=room ^-(? &(play.r =(~ (hold r)))))
++  pos-at  |=([r=room now=@da] ^-(@ud (drift (moving r) pos.r at.r now)))
::  ships, by how many devices they have in it
::
++  seats
  |=  r=room
  ^-  (map ship @ud)
  %+  roll  ~(tap by devs.r)
  |=  [[k=[s=ship @t] *] m=(map ship @ud)]
  (~(put by m) s.k +((~(gut by m) s.k 0)))
++  hold-ships
  |=  r=room
  ^-  (set ship)
  (silt (turn ~(tap in (hold r)) |=(k=[s=ship @t] s.k)))
::  what a member sees, and so what counts as a change
::
++  sig
  |=  [r=room now=@da]
  ^-  *
  [play.r (moving r) (pos-at r now) open.r (seats r) (hold-ships r)]
::  how long the room will still wait for a ship, as of at.r
::
++  left  |=([r=room who=ship] ^-(@dr (~(gut by bank.r) who hold-for)))
::  the place and what each ship has left, kept as of now. Waiting uses the
::  allowance up and it comes back while the ship does not wait. It is the
::  ship's and not the seat's, so a new seat does not bring a new one.
::
++  rebase
  |=  [r=room now=@da]
  ^-  room
  =/  gone=@dr  ?:((gth now at.r) (sub now at.r) ~s0)
  =/  held  (hold-ships r)
  =/  new=(map ship @dr)
    %-  ~(gas by *(map ship @dr))
    %+  turn  ~(tap in (~(uni in ~(key by bank.r)) held))
    |=  s=ship
    ^-  [ship @dr]
    =/  l  (left r s)
    :-  s
    ?.  (~(has in held) s)  (min hold-for (add l (div gone refill)))
    (sub l (min l gone))
  r(pos (pos-at r now), at now, bank new)
::
++  start
  |=  [=ref =pid starter=dev open=? ships=(set ship) our=ship now=@da]
  ^-  room
  :*  ref  pid  starter  open  now  now  ships
      (~(put by *(map [ship @t] seat)) [our starter] [now |])
      |  0  now  ~
  ==
::  the next moment at which something in the room ends by itself
::
++  next
  |=  r=room
  ^-  @da
  =/  d=@da  (add since.r live-for)
  =?  d  =(~ devs.r)  (min d (add idle.r empty-for))
  =.  d
    %+  roll  ~(val by devs.r)
    |=([s=seat e=_d] (min e (add seen.s seat-for)))
  %+  roll  ~(tap in (hold-ships r))
  |=([s=ship e=_d] (min e (add at.r (left r s))))
::  every deadline up to now, in order. ~ is a room that is over.
::
++  tick
  |=  [r=room now=@da]
  ^-  (unit room)
  |-  ^-  (unit room)
  =/  t=@da  (next r)
  ?:  (gth t now)  `r
  ?:  (gte t (add since.r live-for))  ~
  ::  ships that the room has waited for long enough
  =/  done=(set ship)
    (sy (skim ~(tap in (hold-ships r)) |=(s=ship (lte (add at.r (left r s)) t))))
  =.  r  (rebase r t)
  =/  had=?  !=(~ devs.r)
  =.  devs.r
    %-  ~(gas by *(map [ship @t] seat))
    %+  murn  ~(tap by devs.r)
    |=  [k=[=ship @t] s=seat]
    ^-  (unit [[ship @t] seat])
    ?:  (lte (add seen.s seat-for) t)  ~
    `[k s(wait &(wait.s !(~(has in done) ship.k)))]
  =?  idle.r  &(had =(~ devs.r))  t
  ?:  &(=(~ devs.r) (lte (add idle.r empty-for) t))  ~
  $(r r)
::  a device says it is here. who and dev make the seat. our is the room's
::  ship, whose starter may steer when the room is not open.
::
++  beat
  |=  [r=room who=ship =dev act=beat-act wait=? our=ship now=@da]
  ^-  (unit room)
  =/  t  (tick r now)
  ?~  t  ~
  =.  r  (rebase u.t now)
  ?.  |(=(who our) (~(has in ships.r) who))  ~
  ?.  ?|(?=(@ act) (lte pos.act max-pos))  ~
  =/  old  (~(get by devs.r) [who dev])
  =/  have  ~(tap by devs.r)
  ?:  ?&  ?=(~ old)
          ?|  (gte (lent (skim have |=([k=[s=ship @t] *] =(s.k who)))) max-ship-devs)
              (gte (lent have) max-devs)
              ?&  !(~(has by (seats r)) who)
                  (gte ~(wyt by (seats r)) max-ships)
          ==  ==
      ==
    ~
  ?:  =(%leave act)
    =.  devs.r  (~(del by devs.r) [who dev])
    =?  idle.r  &(?=(^ old) =(~ devs.r))  now
    `r
  ::  a hold of this ship goes on, or begins if it has enough left
  =/  may=?  |((~(has in (hold-ships r)) who) (gte (left r who) hold-min))
  =.  devs.r  (~(put by devs.r) [who dev] [now &(wait may)])
  ?.  |(open.r &(=(who our) =(dev by.r)))  `r
  ?@  act
    ?+  act  `r
      %play   `r(play &)
      %pause  `r(play |)
    ==
  `r(pos pos.act)
::  a ship is no more: its seats and its invitation go
::
++  drop-ship
  |=  [r=room who=ship now=@da]
  ^-  room
  =.  r  (rebase r now)
  =/  had  !=(~ devs.r)
  =.  devs.r
    %-  ~(gas by *(map [ship @t] seat))
    (skip ~(tap by devs.r) |=([k=[s=ship @t] *] =(s.k who)))
  =.  ships.r  (~(del in ships.r) who)
  =.  bank.r   (~(del by bank.r) who)
  =?  idle.r  &(had =(~ devs.r))  now
  r
::  a room of state-4. A hold that is on ends when it would have, since the
::  timer is set for that moment.
::
++  from-4
  |=  r=room-4
  ^-  room
  =/  bank=(map ship @dr)
    %+  roll  ~(tap by devs.r)
    |=  [[k=[s=ship @t] q=seat-4] m=(map ship @dr)]
    ?.  wait.q  m
    =/  l=@dr  ?:((gth late.q at.r) (sub late.q at.r) ~s0)
    (~(put by m) s.k (min l (~(gut by m) s.k l)))
  :*  ref.r  pid.r  by.r  open.r  since.r  idle.r  ships.r
      (~(run by devs.r) |=(q=seat-4 ^-(seat [seen.q wait.q])))
      play.r  pos.r  at.r  bank
  ==
--
