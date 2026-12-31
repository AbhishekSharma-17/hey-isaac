#!/bin/bash
# The whole Isaac on a real Mac, with a pretend AI service and an empty data folder: no cost, and nothing leaves the computer.
# It runs inside "Isaac Test", which has its two permissions already, and works only in its own demo windows.
# It starts once nobody has touched the Mac for 20 seconds, and ends at once if somebody does or if another window comes to the front.
#   scripts/mac-app/run.sh [words]       only the walks whose name has these words. SKIP_BUILD=1 takes the last build
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"; APP="$HOME/Library/Application Support/Isaac Test/Isaac Test.app"; CALLER=
CODE="$(mktemp -d -t isaac-mac-app)"; OUT="$(mktemp -t isaac-mac-app)"; CALLS="$(mktemp -d -t isaac-mac-app)"; trap 'rm -rf "$CODE" "$OUT" "$CALLS"; kill $CALLER 2>/dev/null' EXIT
if [ "${SKIP_BUILD:-}" != 1 ]; then
  # The same places as in the repository, so that the pretend service finds what it needs.
  mkdir -p "$CODE/lib" "$CODE/test"; ln -s lib "$CODE/app"
  cp "$HERE"/{main.js,walks.js,door-walks.js,record-walks.js,fence.js,package.json} "$CODE/"; cp "$ROOT"/app/{launch,login,windows-apps,window-only}.js "$CODE/lib/"
  cp -R "$ROOT/assets" "$CODE/"; cp -R "$ROOT/test/isaac" "$CODE/test/"; rm -rf "$CODE/test/isaac/mac"
  swiftc -O "$HERE/hand.swift" -o "$CODE/hand"
  "$ROOT/native/mac/build.sh" --code "$CODE" >&2
fi
# Requests from other programs must come from outside: whatever the app itself starts is refused. So this shell makes the calls.
# A file "1.ask" says how in its first line and what in the second. What came back lands in "1.out", the code in "1.code".
HEY="$APP/Contents/Resources/hey-isaac"
calls() {
  while sleep 0.1; do
    for f in "$CALLS"/*.ask; do
      [ -f "$f" ] || continue
      n="${f%.ask}"; { read -r how; read -r words; } < "$f"; rm "$f"
      ( case "$how" in
          script) /usr/bin/python3 -c 'import subprocess, sys; sys.exit(subprocess.call(sys.argv[1:]))' "$HEY" "$words" > "$n.out" 2>&1 & ;;
          mcp) { printf '%s\n' "$words"; sleep 1; } | "$HEY" mcp > "$n.out" 2>&1 & ;;
          *) "$HEY" "$words" > "$n.out" 2>&1 & ;;
        esac
        echo $! > "$n.pid"; code=0; wait $! || code=$?; echo $code > "$n.end"; mv "$n.end" "$n.code" ) &
    done
  done
}
calls & CALLER=$!
open -g -n -W --env "ISAAC_CALLS=$CALLS" --env "ISAAC_OUT=$OUT" --env "ISAAC_ONLY=${1:-}" "$APP"
cat "$OUT"
case "${1:-door}" in *door*) sleep 1; echo "      a call while Isaac quit: $(cat "$CALLS/quit.out"), code $(cat "$CALLS/quit.code")"; [ "$(cat "$CALLS/quit.code")" = 3 ] ;; esac
grep -q '^ALL PASSED' "$OUT"
