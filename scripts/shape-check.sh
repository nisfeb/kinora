#!/usr/bin/env bash
# shape-check.sh: are the types that ships keep and send still those of an
# older commit? Nests each one both ways, offline. An old state that changed
# would not load after an update, and a friend's ship would refuse a changed
# shelf or peer noun.
#
#   VERE=<vere binary> scripts/shape-check.sh [commit]
set -euo pipefail
cd "$(dirname "$0")/.."
old=${1:-705d5ec}  # the last commit before state 6
root=$PWD tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/sur"
git show "$old:desk/sur/kinora.hoon" > "$tmp/sur/was.hoon"
cp desk/sur/kinora.hoon "$tmp/sur/now.hoon"
{
  printf '%s\n' '/-  was, now' '/+  *test' '|%' \
    '++  same' '  |=  [a=type b=type]' '  ^-  ?' \
    '  &((~(nest ut a) | b) (~(nest ut b) | a))'
  for t in state-1 state-2 state-3 state-4 state-5 item library peer shelf-fact; do
    printf '%s\n' "++  test-$t" "  (expect !>((same -:!>(*$t:was) -:!>(*$t:now))))"
  done
  # and that it can tell two shapes apart
  printf '%s\n' '++  test-it-sees-a-change' '  (expect !>(!(same -:!>(*limits:now) -:!>(*limits-5:now))))' '--'
} > "$tmp/shapes.hoon"
: > "$tmp/none.conf"
cd "$tmp"
HOON_TEST_CONF="$tmp/none.conf" python3 "$root/scripts/hoon-test-kit/offline-test.py" shapes.hoon
