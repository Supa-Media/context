#!/usr/bin/env bash
# Let an installed Electron app update itself into the new one, on a CI Mac.
#
#   bash packaging/rehearse-update.sh "Context test signing"
#
# The last Electron release will do this once on every Mac, with
# electron-updater and Squirrel.Mac, and there is no second try. So: today's
# Electron app is built here, signed with a throwaway identity, pointed at a feed
# on this machine and installed; the new app is offered to it as the next
# version; and the Electron app is quit.
set -euo pipefail
identity="$1"
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
[ "${CI:-}" = "true" ] || { echo "This replaces /Applications/Context.app; it only runs in CI." >&2; exit 1; }
mac_build arm64 release
work="$(mktemp -d)"
installed="/Applications/Context.app"
[ ! -e "$installed" ] || { echo "::error::There is already a $installed."; exit 1; }
sign() { quietly codesign --force --deep --sign "$identity" "$1"; }

bash "$(dirname "$0")/build-mac.sh" arm64 release
sign "$app"
version="$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")"
mkdir "$work/feed"
# Only one of the two is real. A Mac asks for its own processor's.
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/feed/Context-$version-arm64-mac.zip"
cp "$work/feed/Context-$version-arm64-mac.zip" "$work/feed/Context-$version-mac.zip"
node "$tauri_folder/packaging/write-feed.mjs" "$version" "$work/feed" > /dev/null

(cd "$repo_root/apps/desktop" \
  && CONTEXT_DESKTOP_SIGNED=true pnpm run build > /dev/null \
  && CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac dir --arm64 --config electron-builder.yml \
    --publish never --config.extraMetadata.version=0.1.900 --config.directories.output="$work/electron" > /dev/null)
ditto "$work/electron/mac-arm64/Context.app" "$installed"
printf 'provider: generic\nurl: http://127.0.0.1:8123/\nupdaterCacheDirName: context-rehearsal\n' \
  > "$installed/Contents/Resources/app-update.yml"
sign "$installed"

python3 -m http.server 8123 --bind 127.0.0.1 --directory "$work/feed" > "$work/requests" 2>&1 &
server=$!
"$installed/Contents/MacOS/Context" > "$work/said" 2>&1 &
electron=$!
# Squirrel leaves the swap to a helper that outlives the app, with its own log.
shipit="$HOME/Library/Caches/lc.context.desktop.ShipIt"
report() {
  kill "$server" "$electron" 2> /dev/null || true
  echo "The Electron app said:"
  grep -F "[update]" "$work/said" || true
  cut -d'"' -f2 "$work/requests"
  echo "The helper said:"
  cat "$shipit"/ShipIt_std*.log 2> /dev/null | redact || true
  ls -la "$shipit" /Applications/Context.app /Applications/Context.app/Contents 2>&1 || true
}
trap report EXIT

# It first looks a minute after it opens.
for _ in $(seq 150); do
  ! grep -q "ready to install" "$work/said" || break
  sleep 1
done
grep -q "ready to install" "$work/said" || { echo "::error::The Electron app did not take the update."; exit 1; }
sleep 10 # Squirrel fetches its own copy after that line
kill -TERM "$electron"
for _ in $(seq 180); do
  [ ! -x "$installed/Contents/MacOS/context-desktop" ] || break
  sleep 1
done
[ "$(plutil -extract CFBundleShortVersionString raw -o - "$installed/Contents/Info.plist")" = "$version" ]
[ ! -e "$installed/Contents/Frameworks/Electron Framework.framework" ]
quietly codesign --verify --deep --strict "$installed"
"$installed/Contents/MacOS/context-desktop" --smoke --fake-signals "--user-data-dir=$work/data"
echo "The Electron app updated itself to $version, and that opens."
