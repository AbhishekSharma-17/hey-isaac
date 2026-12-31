#!/bin/bash
# Builds and signs "Isaac Test", then runs the screen test in it. Uses only its own demo windows, so nobody has to be there.
# "Isaac Test" needs two permissions once: control apps, and see the screen. They stay after every build.
#   scripts/mac-screen/run.sh [words]      only the tests whose name has these words
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"
[ "${SKIP_BUILD:-}" = 1 ] || "$ROOT/native/mac/build.sh" --code "$HERE" >&2
OUT="$(mktemp -t isaac-screen)"; trap 'rm -f "$OUT"' EXIT
# `open` makes the app answer for its own permissions, not the terminal.
open -n -W "$HOME/Library/Application Support/Isaac Test/Isaac Test.app" --args "--out=$OUT" "--only=${1:-}"
cat "$OUT"
grep -q '^ALL PASSED' "$OUT"
