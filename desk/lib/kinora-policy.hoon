::  kinora-policy: who may see what. Pure. The one place that decides.
::
::    Every arm fails closed: a broken chain, an unknown rating or a
::    missing item is a no.
::
/-  *kinora
|%
::  $agg: what an item has after inheriting. rating is made by +join.
::  cover says that the item or an ancestor is in limits.items.
::
+$  agg  [rating=(unit @t) labels=(set @t) cover=? lows=(set @t)]
+$  memo  (map iid (unit agg))      ::  ~ is a broken chain
::
++  no-limits
  ^-  limits
  [~ ~ ~ %.y ~ ~ %.y ~ ~ ~]
::
++  nothing
  ^-  limits
  =/  b=limits  *limits
  b(libs `~)
::  ratings
::
++  ages
  ^~
  %-  ~(gas by *(map @t @ud))
  ^-  (list [@t @ud])
  :~  ['g' 0]  ['pg' 10]  ['pg13' 13]  ['r' 17]  ['nc17' 18]  ['x' 18]
      ['tvy' 0]  ['tvy7' 7]  ['tvy7fv' 7]  ['tvg' 0]  ['tvpg' 10]
      ['tv14' 14]  ['tvma' 17]
      ['u' 0]  ['12a' 12]  ['15a' 15]  ['r18' 18]
      ['al' 0]  ['alle' 0]  ['btl' 0]  ['tp' 0]  ['touspublics' 0]
      ['k7' 7]  ['k12' 12]  ['k16' 16]  ['k18' 18]
      ['0' 0]  ['6' 6]  ['7' 7]  ['9' 9]  ['10' 10]  ['11' 11]  ['12' 12]
      ['14' 14]  ['15' 15]  ['16' 16]  ['18' 18]
  ==
::  +age-of: a rating as printed, as a minimum age. Never guesses: any
::  part that is not known makes the whole thing unknown. Several parts
::  ("TV-14 / 12") take the highest.
::
++  age-of
  |=  rating=@t
  ^-  (unit @ud)
  =/  parts=(list tape)  (split (trip rating))
  =|  top=@ud
  |-  ^-  (unit @ud)
  ?~  parts  `top
  =/  one  (part i.parts)
  ?~  one  ~
  $(parts t.parts, top (max top u.one))
::
::  +least: the highest age among the parts that are known. An unknown
::  rating is at least this.
::
++  least
  |=  rating=@t
  ^-  @ud
  %+  roll  (split (trip rating))
  |=  [t=tape n=@ud]
  (max n (fall (part t) 0))
::
++  split
  |=  t=tape
  ^-  (list tape)
  =|  [out=(list tape) cur=tape]
  |-  ^-  (list tape)
  ?~  t  (flop [(flop cur) out])
  ?:  ?=(^ (find ~[i.t] "/,;|"))
    $(t t.t, out [(flop cur) out], cur ~)
  $(t t.t, cur [i.t cur])
::
++  part
  |=  t=tape
  ^-  (unit @ud)
  =.  t  (cass t)
  ::  a country or "rated" before a colon: "us:", "gb:", "Rated:"
  =/  at  (find ":" t)
  ?:  ?&  ?=(^ at)
          ?|  =(0 u.at)
              (gth u.at 24)
              !(levy (scag u.at t) |=(c=@tD |(=(c ' ') &((gte c 'a') (lte c 'z')))))
      ==  ==
    ~
  =?  t  ?=(^ at)  (slag +((need at)) t)
  =.  t  (skip t |=(c=@tD |(=(c 9) ?=(^ (find ~[c] " -_+.")))))
  =.  t  (cut-front "rated" t)
  =.  t  (cut-front "fsk" t)
  =.  t  (cut-front "ab" t)
  (~(get by ages) (crip t))
::
++  cut-front
  |=  [p=tape t=tape]
  ^-  tape
  ?:(=(p (scag (lent p) t)) (slag (lent p) t) t)
::  +effective: an item with its owner's edit on top
::
++  effective
  |=  [i=item e=(unit edit)]
  ^-  item
  ?~  e  i
  %=  i
    title        (fall title.u.e title.i)
    sort         (fall sort.u.e sort.i)
    year         ?~(year.u.e year.i year.u.e)
    rating       ?~(rating.u.e rating.i rating.u.e)
    labels       (fall labels.u.e labels.i)
    summary      (fall summary.u.e summary.i)
    genres       (fall genres.u.e genres.i)
    collections  (fall collections.u.e collections.i)
  ==
::  +chain: the item, then its ancestors. ~ when one is missing or on a loop.
::
++  chain
  |=  [id=iid items=(map iid item)]
  ^-  (list item)
  =|  [out=(list item) seen=(set iid)]
  =/  cur=(unit iid)  `id
  |-  ^-  (list item)
  ?~  cur  (flop out)
  =/  i  (~(get by items) u.cur)
  ?:  |(?=(~ i) (~(has in seen) u.cur))  ~
  $(cur parent.u.i, out [u.i out], seen (~(put in seen) u.cur))
::
++  known
  |=  i=item
  ^-  ?
  &(?=(^ rating.i) ?=(^ (age-of u.rating.i)))
::  +join: a rating under an inherited one. A known one replaces it. One
::  that says "not rated" is kept beside it ("PG / NR"), so the item is
::  unrated and still no milder than its parent. A friend can send a very
::  deep chain of these, so a long one becomes the strictest unrated one.
::
++  join
  |=  [up=(unit @t) i=item]
  ^-  (unit @t)
  ?~  rating.i  up
  ?:  |(?=(~ up) (known i))  rating.i
  ?:  (gth (add (met 3 u.up) (met 3 u.rating.i)) 256)  `'NR / 18'
  `(rap 3 u.up ' / ' u.rating.i ~)
::  +rating-in: the rating of the first of a chain
::
++  rating-in
  |=  l=(list item)
  ^-  (unit @t)
  ?~  l  ~
  (join $(l t.l) i.l)
::
++  labels-in
  |=  l=(list item)
  ^-  (set @t)
  %+  roll  l
  |=  [i=item s=(set @t)]
  (~(uni in s) labels.i)
::  one step down the chain
::
++  step
  |=  [lim=limits host=ship up=agg i=item]
  ^-  agg
  :^    (join rating.up i)
      (~(uni in labels.up) labels.i)
    |(cover.up (~(has in items.lim) [host iid.i]))
  (~(uni in lows.up) (low labels.i))
::  +resolve: the agg of an item, walking up until it meets a root, a
::  known ancestor, a gap or a loop. Every item on the way is remembered,
::  so a whole catalog costs one visit per item, however deep it is.
::
++  resolve
  |=  [lim=limits host=ship items=(map iid item) m=memo id=iid]
  ^-  [a=(unit agg) m=memo]
  ::  path grows toward the root, so it is already root first
  =|  [path=(list [iid item]) seen=(set iid)]
  =/  cur=(unit iid)  `id
  |-  ^-  [a=(unit agg) m=memo]
  ?~  cur  (fold lim host `[~ ~ %.n ~] path m)
  =/  hit  (~(get by m) u.cur)
  ?^  hit  (fold lim host u.hit path m)
  =/  i  (~(get by items) u.cur)
  ?:  |(?=(~ i) (~(has in seen) u.cur))  (fold lim host ~ path m)
  $(cur parent.u.i, path [[u.cur u.i] path], seen (~(put in seen) u.cur))
::  +fold: from the known end down to the item, remembering each step
::
++  fold
  |=  [lim=limits host=ship base=(unit agg) up=(list [iid item]) m=memo]
  ^-  [a=(unit agg) m=memo]
  ?~  up  [base m]
  =/  a=(unit agg)  ?~(base ~ `(step lim host u.base +.i.up))
  $(base a, up t.up, m (~(put by m) -.i.up a))
::  +low: labels without regard to case, so that "Gore" also stops "gore"
::
++  low
  |=  s=(set @t)
  ^-  (set @t)
  (~(run in s) |=(t=@t (crip (cass (trip t)))))
::  +verdict: the rules, in order, for an item whose agg is known
::
++  verdict
  |=  [lim=limits host=ship i=item a=(unit agg) now=@da what=?(%play %load)]
  ^-  (unit reason)
  ?~  a  `%missing
  ?:  ?&(?=(^ until.lim) (gte now (need until.lim)))  `%expired
  =/  g=agg  u.a
  ?.  ?|(?=(~ libs.lim) cover.g (~(has in (need libs.lim)) [host lid.i]))
    `%library
  ?:  &(!=(~ allow.lim) =(~ (~(int in (low allow.lim)) lows.g)))
    `%label
  ?.  |(=(~ block.lim) =(~ (~(int in (low block.lim)) lows.g)))
    `%label
  =/  down=(unit reason)  ?:(&(?=(%load what) !downloads.lim) `%downloads ~)
  ?~  age.lim  down
  ?~  rating.g  ?:(unrated.lim down `%unrated)
  ?:  (gth (least u.rating.g) u.age.lim)  `%rating
  ?:  |(unrated.lim ?=(^ (age-of u.rating.g)))  down
  `%unrated
::
++  judge
  |=  [lim=limits host=ship id=iid items=(map iid item) now=@da what=?(%play %load)]
  ^-  (unit reason)
  =/  i  (~(get by items) id)
  ?~  i  `%missing
  (verdict lim host u.i a:(resolve lim host items ~ id) now what)
::  +run: every item that +judge lets play, with its agg
::
++  run
  |=  [lim=limits host=ship items=(map iid item) now=@da]
  ^-  (list [id=iid i=item a=agg])
  =|  out=(list [id=iid i=item a=agg])
  =/  m=memo  ~
  =/  l  ~(tap by items)
  |-  ^-  (list [id=iid i=item a=agg])
  ?~  l  out
  =/  r  (resolve lim host items m p.i.l)
  =.  m  m.r
  ?.  =(~ (verdict lim host q.i.l a.r now %play))  $(l t.l)
  ?~  a.r  $(l t.l)
  $(l t.l, out [[p.i.l q.i.l u.a.r] out])
::
++  visible
  |=  [lim=limits host=ship items=(map iid item) now=@da]
  ^-  (set iid)
  (~(gas in *(set iid)) (turn (run lim host items now) |=([id=iid *] id)))
::  +public: what a viewer may be told. The first five would admit that
::  the item exists.
::
++  public
  |=  r=reason
  ^-  reason
  ?+  r  r
    ?(%library %rating %unrated %label %expired)  %missing
  ==
::  +for-shelf: the visible items. One whose parent is hidden loses it and
::  keeps what it inherited, so the friend's own limits still apply.
::
++  for-shelf
  |=  [lim=limits host=ship items=(map iid item) now=@da]
  ^-  (map iid item)
  =/  all  (run lim host items now)
  =/  vis=(set iid)  (~(gas in *(set iid)) (turn all |=([id=iid *] id)))
  %-  ~(gas by *(map iid item))
  %+  turn  all
  |=  [id=iid i=item a=agg]
  ^-  [iid item]
  ?:  |(?=(~ parent.i) (~(has in vis) u.parent.i))  [id i]
  [id i(parent ~, rating ?~(rating.a rating.i rating.a), labels labels.a)]
::  +shelve: the most a shelf may hold. A parent ranks before its children, so
::  what goes is a leaf. Tracks go first, then episodes. A small one is as is.
::
++  tier
  |=  k=kind
  ^-  @ud
  ?:  |(=(k %season) =(k %album))  1
  ?:  =(k %episode)  2
  ?:(=(k %track) 3 0)
++  shelve
  |=  [max=@ud l=(list item)]
  ^-  (list item)
  ?:  (lte (lent l) max)  l
  =/  at=(list (list item))
    %+  turn  `(list @ud)`~[0 1 2 3]
    |=(r=@ud (skim l |=(i=item =(r (tier kind.i)))))
  (scag max `(list item)`(zing at))
--
