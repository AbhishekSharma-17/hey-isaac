#!/bin/bash
# npm run test:linux: the real app on a virtual desktop in a container without a
# network. OUT=<folder> keeps pictures of Isaac's windows, ONLY=<words> runs one part.
set -euo pipefail
if [ -z "${INSIDE:-}" ]; then
  root=$(cd "$(dirname "$0")/../../.." && pwd)
  modules=$(readlink -f "$root/node_modules")
  desktop() {
    docker run --rm --init --network none --cpus 6 --shm-size 1g \
      --user "$(id -u)" --env INSIDE=1 --env "ONLY=${ONLY:-}" --env "LOGINS=$1" \
      --volume "$root:/app:ro" --volume "$modules:/app/node_modules:ro" \
      ${OUT:+--volume "$OUT:/out" --env OUT=/out} \
      isaac-linux-screen:1 bash /app/test/isaac/linux/screen.sh
  }
  # The logins have a desktop of their own, beside the other one.
  said=$(mktemp)
  trap 'rm -f "$said"' EXIT
  desktop 1 >"$said" 2>&1 &
  beside=$!
  failed=0
  desktop "" || failed=1
  wait "$beside" || failed=1
  cat "$said"
  exit "$failed"
fi
export HOME=/tmp/home XDG_RUNTIME_DIR=/tmp/run DISPLAY=:9 LANG=C.UTF-8
mkdir -p "$HOME/.local/share/applications" -m 700 "$XDG_RUNTIME_DIR"
# Chrome's own sandbox needs rights that a container doesn't have.
chrome=$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome | head -1)
cat >"$HOME/.local/share/applications/chromium.desktop" <<END
[Desktop Entry]
Type=Application
Name=Chromium
Exec=$chrome --no-sandbox --disable-gpu --no-first-run --user-data-dir=/tmp/web http://127.0.0.1:8001/
END
Xvfb "$DISPLAY" -screen 0 1440x900x24 >/dev/null 2>&1 &
until xdpyinfo >/dev/null 2>&1; do sleep 0.1; done
exec dbus-run-session -- bash -c '
openbox >/dev/null 2>&1 & sleep 0.5
exec /app/node_modules/electron/dist/electron --no-sandbox --disable-gpu \
  --ozone-platform=x11 --force-device-scale-factor=1 /app/test/isaac/linux/screen.js 2> >(grep -v ":ERROR:" >&2)'
