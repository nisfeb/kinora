::  %kinora-action: a poke to the agent. JSON from the gateway, a noun from
::  our own agents and tests. A bad JSON poke crashes and is nacked.
::
/-  sur=kinora
/+  kinora-json
|_  act=action:sur
++  grab
  |%
  ++  noun  action:sur
  ++  json  action:dejs:kinora-json
  --
++  grow
  |%
  ++  noun  act
  --
++  grad  %noun
--
