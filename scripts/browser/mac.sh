#!/bin/bash
# The checks of Isaac's own browser on a Mac, see mac.js. Opens windows, so it starts only when the Mac is idle.
#   ISAAC_NODE_MODULES=<folder with electron in it> scripts/browser/mac.sh [words]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export KEYS="$(mktemp -d -t isaac-browser)" ONLY="${1:-}"; trap 'rm -rf "$KEYS"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$KEYS/key.pem" -out "$KEYS/cert.pem" -days 2 -subj /CN=test 2>/dev/null
"${ISAAC_NODE_MODULES:-$HERE/../../node_modules}/electron/dist/Electron.app/Contents/MacOS/Electron" "$HERE/mac.js" 2>&1 | grep -v ':ERROR:\|:WARNING:'
exit "${PIPESTATUS[0]}"
