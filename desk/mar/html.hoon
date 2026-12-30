::  %html: a file of the web app in /web
::
|_  txt=@t
++  grab
  |%
  ++  noun  @t
  ++  mime  |=([p=mite q=octs] `@t`q.q)
  --
++  grow
  |%
  ++  noun  txt
  ++  mime  [/text/html (as-octs:mimes:html txt)]
  --
++  grad  %mime
--
