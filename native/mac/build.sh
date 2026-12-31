#!/bin/bash
# Builds the Mac library, and on request a signed test app around it. Downloads nothing. The real app comes from the packager.
#
#   native/mac/build.sh --library       library, checks and demo windows, needs no certificate
#   native/mac/build.sh --code <folder> also a test app from a folder with a package.json, with its exact name and id
#
# macOS keeps the permissions of an app only while its id and its certificate stay the same. So this stops
# with an error when the certificate is missing. It never signs with anything else.
set -euo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"; OUT="$HERE/build"
CODE=""
fail() { echo "ERROR: $*" >&2; exit 1; }
while [ $# -gt 0 ]; do case "$1" in
  --library) ;;
  --code) [ $# -gt 1 ] || fail "--code needs a folder"; CODE="$(cd "$2" && pwd)"; shift ;;
  *) fail "unknown option $1" ;;
esac; shift; done
[ "$(uname)" = Darwin ] || fail "this only works on a Mac"

# 1. The library. Node's plain C interface is stable, so one build works in Node and in Electron.
NODE_H="${NODE_INCLUDE:-$(dirname "$(dirname "$(command -v node)")")/include/node}"
[ -f "$NODE_H/node_api.h" ] || fail "node_api.h not found in $NODE_H. Set NODE_INCLUDE to its folder"
mkdir -p "$OUT"
FLAGS=(-O -swift-version 5 -target "$(uname -m)-apple-macos14.0" -import-objc-header "$HERE/bridge.h" -I "$NODE_H" -I "$ROOT/native/logins")
LOGINS=()
for f in store body monocypher; do
  clang -c -std=c11 -O2 -Wall -Wextra -Werror -fvisibility=hidden -target "$(uname -m)-apple-macos14.0" "$ROOT/native/logins/$f.c" -o "$OUT/$f.o" || fail "$f.c did not compile"
  LOGINS+=("$OUT/$f.o")
done
swiftc "${FLAGS[@]}" -emit-library -module-name IsaacMac "$HERE"/Sources/*.swift "${LOGINS[@]}" -o "$OUT/isaac.node" -Xlinker -undefined -Xlinker dynamic_lookup &
A=$!
swiftc "${FLAGS[@]}" -module-name IsaacChecks $(ls "$HERE"/Sources/*.swift | grep -v /Door.swift) "${LOGINS[@]}" "$ROOT"/test/isaac/mac/checks/*.swift -o "$OUT/checks" &
B=$!
swiftc -O -swift-version 5 "$ROOT"/test/isaac/mac/demo/main.swift -o "$OUT/demo" &
C=$!
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" "$HERE"/hey-isaac/main.swift -o "$OUT/hey-isaac" &
D=$!
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" "$HERE"/isaac-admin/main.swift -o "$OUT/isaac-admin" &
E=$!
wait $A || fail "the library did not compile"
wait $B || fail "the checks did not compile"
wait $C || fail "the demo windows did not compile"
wait $D || fail "hey-isaac did not compile"
wait $E || fail "isaac-admin did not compile"
echo "built $OUT/isaac.node"
[ -n "$CODE" ] || exit 0

# 2. The certificate. Checked before anything is replaced.
IDS="$(security find-identity -v -p codesigning | awk '/"Apple Development:/{print $2}')"
[ -n "$IDS" ] || fail "no 'Apple Development' certificate on this Mac. Open Xcode > Settings > Accounts > Manage Certificates. Nothing was signed"
[ "$(echo "$IDS" | wc -l)" -eq 1 ] || [ -n "${ISAAC_SIGN_ID:-}" ] || fail "more than one 'Apple Development' certificate. Set ISAAC_SIGN_ID to one of: $(echo $IDS)"
ID="${ISAAC_SIGN_ID:-$IDS}"
echo "$IDS" | grep -qx "$ID" || fail "ISAAC_SIGN_ID is not a valid 'Apple Development' certificate on this Mac"

# 3. The app: Electron, our code, our library. It lives outside Documents, where macOS asks extra questions.
get() { node -p "const p=require('$CODE/package.json'); $1"; }
NAME="$(get 'p.productName')"; BUNDLE="$(get 'p.build?.appId')"
[ "$NAME" != undefined ] && [ "$BUNDLE" != undefined ] || fail "$CODE/package.json needs productName and build.appId"
HOME_DIR="${ISAAC_APPS:-$HOME/Library/Application Support}/$NAME"; APP="$HOME_DIR/$NAME.app"; NEW="$HOME_DIR/new.app"
FROM="${ISAAC_ELECTRON:-$ROOT/node_modules/electron/dist/Electron.app}"
[ -d "$FROM" ] || fail "no Electron at $FROM. Run 'npm ci' first, or set ISAAC_ELECTRON to an app built with the same Electron"
mkdir -p "$HOME_DIR"; rm -rf "$NEW"; cp -Rc "$FROM" "$NEW" 2>/dev/null || cp -R "$FROM" "$NEW"
R="$NEW/Contents/Resources"; rm -rf "$R/default_app.asar" "$R/app.asar" "$R/app.asar.unpacked" "$R/app-update.yml" "$R/app"
rm -f "$NEW/Contents/embedded.provisionprofile"
mkdir "$R/app"
cp -R "$CODE"/. "$R/app/"; mkdir -p "$R/app/lib"; cp -R "$ROOT/app/isaac" "$R/app/lib/"
cp "$OUT/isaac.node" "$OUT/demo" "$OUT/hey-isaac" "$OUT/isaac-admin" "$R/"
P="$NEW/Contents/Info.plist"; pl() { plutil -replace "$1" -string "$2" "$P"; }
# Its own name and icon. Electron finds its helper programs by CFBundleName, so they are renamed with it.
OLD="$(plutil -extract CFBundleName raw "$P")"
mv "$NEW/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$P")" "$NEW/Contents/MacOS/$NAME.tmp"; mv "$NEW/Contents/MacOS/$NAME.tmp" "$NEW/Contents/MacOS/$NAME"
for kind in "" " (GPU)" " (Plugin)" " (Renderer)"; do
  H="$NEW/Contents/Frameworks/$NAME Helper$kind.app"; mv "$NEW/Contents/Frameworks/$OLD Helper$kind.app" "$H"
  mv "$H/Contents/MacOS/$OLD Helper$kind" "$H/Contents/MacOS/$NAME Helper$kind"
  plutil -replace CFBundleExecutable -string "$NAME Helper$kind" "$H/Contents/Info.plist"
  plutil -replace CFBundleName -string "$NAME Helper$kind" "$H/Contents/Info.plist"
  plutil -replace CFBundleDisplayName -string "$NAME Helper$kind" "$H/Contents/Info.plist"
  K="${kind//[ ()]/}"; plutil -replace CFBundleIdentifier -string "$BUNDLE.helper${K:+.$K}" "$H/Contents/Info.plist"
done
pl CFBundleIdentifier "$BUNDLE"; pl CFBundleDisplayName "$NAME"; pl CFBundleName "$NAME"; pl CFBundleExecutable "$NAME"
sips -Z 512 -s format icns "$ROOT/assets/icon.png" --out "$R/icon.icns" >/dev/null; pl CFBundleIconFile icon.icns
pl NSHumanReadableCopyright "Copyright © $(date +%Y) $(node -p "require('$ROOT/package.json').author")"
pl NSMicrophoneUsageDescription "$NAME listens while voice control is active."
pl NSContactsUsageDescription "$NAME finds the people you name. Their details stay on this Mac."
pl NSCalendarsFullAccessUsageDescription "$NAME adds the events you ask for."
pl NSRemindersFullAccessUsageDescription "$NAME adds the reminders you ask for."
plutil -remove ElectronAsarIntegrity "$P" 2>/dev/null || true
plutil -remove CFBundleURLTypes "$P" 2>/dev/null || true

# 4. Signing from the inside out. codesign --deep does not give the helpers their rights.
sign() { codesign --force --options runtime --timestamp=none -s "$ID" "$@" 2>&1 | grep -v 'replacing existing signature' >&2 || [ "${PIPESTATUS[0]}" -eq 0 ] || fail "signing failed. Is the Mac unlocked?"; }
ENT="$HERE/entitlements.plist"; F="$NEW/Contents/Frameworks"
sign "$R/isaac.node" "$R/demo" "$R/hey-isaac" "$R/isaac-admin"
while IFS= read -r -d '' f; do if file -b "$f" | grep -q Mach-O; then sign "$f"; fi; done < <(
  find "$R/app" -type f \( -name '*.node' -o -name '*.dylib' \) -print0
  find "$F" -type f \( -name '*.dylib' -o -name '*.node' -o -name chrome_crashpad_handler -o -name ShipIt \) -print0)
for x in "$F"/*.framework; do sign "$x"; done
for x in "$F"/*.app; do sign --entitlements "$ENT" "$x"; done
sign --entitlements "$ENT" "$NEW"
codesign --verify --deep --strict "$NEW" || fail "the signature is not valid, the old app was kept"
WHO="$(codesign -d --verbose=2 "$NEW" 2>&1 || true)"; [[ "$WHO" == *"Authority=Apple Development"* ]] || fail "signed with the wrong certificate, the old app was kept"
# macOS ties the permissions to this line. If it differs, they are gone.
rule() { codesign -d -r- "$1" 2>/dev/null | sed 's/^# //' || true; }
if [ -d "$APP" ] && [ "$(rule "$APP")" != "$(rule "$NEW")" ] && [ "${ISAAC_NEW_ID:-}" != 1 ]; then
  fail "this would be another app for macOS, and its permissions would be lost. The old app was kept. Set ISAAC_NEW_ID=1 if you want that"
fi

# 5. Only now the old one goes. Its running copy is found by its exact path.
pkill -f "^$APP/Contents/MacOS/" 2>/dev/null || true
for _ in $(seq 50); do pgrep -f "^$APP/Contents/MacOS/" >/dev/null || break; sleep 0.1; done
pgrep -f "^$APP/Contents/MacOS/" >/dev/null && fail "the running app does not end, the old app was kept"
rm -rf "$APP"; mv "$NEW" "$APP"
echo "signed $APP ($BUNDLE)"
