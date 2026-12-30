::  %kinora-update: a fact on /gateway. Eyre turns it into JSON for the
::  gateway's subscription.
::
/-  sur=kinora
/+  kinora-json
|_  upd=update:sur
++  grab
  |%
  ++  noun  update:sur
  --
++  grow
  |%
  ++  noun  upd
  ++  json  (update:enjs:kinora-json upd)
  --
++  grad  %noun
--
