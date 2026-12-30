#!/usr/bin/env bash
# Put desk/ on a test ship as %kinora and commit it (installing it the first
# time), then wait until the agent answers.
#   scripts/deploy.sh fed pel        (or dur)
# DESK=<folder> deploys another desk than desk/.
set -euo pipefail
cd "$(dirname "$0")/.."
VERE=${VERE:-$(ls -d ~/software/vere-v4.6-mdnsfix-linux-x86_64)}
export VERE
khan() { # pier hoon
  printf '%s\n' "[0 %fyrd [%base %khan-eval %noun [%ted-eval '${2//\'/\\\'}']]]" |
    "$VERE" eval --jam -n 2>/dev/null |
    socat -T 120 -,ignoreeof UNIX-CONNECT:"$1/.urb/conn.sock" 2>/dev/null |
    "$VERE" eval --cue -n 2>/dev/null | tail -1
}
poke() { khan "$1" "=/  m  (strand ,vase)  ;<  =bowl  bind:m  get-bowl  ;<  ~  bind:m  (poke [our.bowl %hood] $2)  (pure:m !>(1))" | grep -q 'avow 0 %noun 1' || { echo "poke failed on $1: $2" >&2; exit 1; }; }
# the web app that the ship serves when there is no gateway
[[ -n ${DESK:-} ]] || (cd client && ../scripts/capped npm run -s build:ship -- --logLevel warn)
web=$([[ -n ${DESK:-} ]] && echo kinora || echo kinora-web) # an older desk has one agent
one() {
  local ship=$1 pier=$HOME/fleet/piers/$1 i new=
  if [[ ! -d $pier/kinora ]]; then
    poke "$pier" "%kiln-merge !>([%kinora our.bowl %base da+now.bowl %init])"
    sleep 2
    poke "$pier" "%kiln-mount !>([/(scot %p our.bowl)/kinora/(scot %da now.bowl) %kinora])"
    for i in {1..60}; do [[ -d $pier/kinora ]] && break; sleep 1; done
    [[ -d $pier/kinora ]] || { echo "~$ship: the desk did not mount" >&2; return 1; }
    # Vere aborts if the folder changes while it is still writing it
    local n=-1 m; while m=$(find "$pier/kinora" -type f | wc -l); [[ $m != "$n" ]]; do n=$m; sleep 2; done
  fi
  # a first run that died after the mount leaves the folder, so ask the ship
  khan "$pier" "=/  m  (strand ,vase)  ;<  =bowl  bind:m  get-bowl  ;<  r=?  bind:m  (scry ? /gu/kinora/\$)  (pure:m !>(?:(r 1 0)))" | grep -q 'avow 0 %noun 1' || new=1
  rsync -a --checksum --delete --exclude tests "${DESK:-desk}/" "$pier/kinora/"
  poke "$pier" "%kiln-commit !>([%kinora |])"
  [[ -z $new ]] || { sleep 3; poke "$pier" "%kiln-install !>([%kinora our.bowl %kinora])"; }
  sleep 3 # Vere reads the files after the poke. The scry below then waits for the build
  for i in {1..90}; do
    khan "$pier" "=/  m  (strand ,vase)  ;<  =bowl  bind:m  get-bowl  ;<  r=?  bind:m  (scry ? /gu/kinora/\$)  ;<  w=?  bind:m  (scry ? /gu/$web/\$)  (pure:m !>(?:(&(r w) 1 0)))" | grep -q 'avow 0 %noun 1' && { echo "~$ship: %kinora is running"; return; }
    sleep 1
  done
  echo "~$ship: %kinora did not start (see its dojo)" >&2; return 1
}
for s in "$@"; do one "$s"; done
