#!/usr/bin/env bash
# The gateway's tests, with their films in a folder that is deleted at the
# end. /tmp is often in memory, and the tests leave gigabytes behind.
#   scripts/gateway-tests.sh [test files]
cd "$(dirname "$0")/../gateway"
mkdir -p ~/.cache
export TMPDIR=$(mktemp -d ~/.cache/kinora-test.XXXXXX)
trap 'rm -rf "$TMPDIR"' EXIT
../scripts/capped node --test "$@"
