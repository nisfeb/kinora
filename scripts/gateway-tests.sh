#!/usr/bin/env bash
# The gateway's tests, with their films in a folder that is deleted at the
# end. /tmp is often in memory, and the tests leave gigabytes behind.
#   scripts/gateway-tests.sh [test files]
cd "$(dirname "$0")/../gateway"
# Five tests are skipped without the films, and the run would still pass.
if [ ! -e ~/.cache/kinora-fixtures/Movies/'Glass Garden (2015)/Glass Garden (2015).mkv' ] && [ -z "$KINORA_NO_FIXTURES" ]; then
  echo "The test films are missing. Make them with fixtures/make.sh, or set KINORA_NO_FIXTURES=1 to run without them." >&2
  exit 1
fi
mkdir -p ~/.cache
export TMPDIR=$(mktemp -d ~/.cache/kinora-test.XXXXXX)
trap 'rm -rf "$TMPDIR"' EXIT
../scripts/capped node --test "$@"
