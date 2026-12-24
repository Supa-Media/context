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
#
# It is done twice. The first time the next version is another Electron build,
# which is the update everybody already gets. If that breaks here too, the fault
# is in this rehearsal or this macOS and not in the new app.
set -euo pipefail
identity="$1"
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
[ "${CI:-}" = "true" ] || { echo "This replaces /Applications/Context.app; it only runs in CI." >&2; exit 1; }
mac_build arm64 release
work="$(mktemp -d)"
installed="/Applications/Context.app"
# Squirrel leaves the swap to a helper that outlives the app, with its own log.
shipit="$HOME/Library/Caches/lc.context.desktop.ShipIt"
[ ! -e "$installed" ] || { echo "::error::There is already a $installed."; exit 1; }
sign() { quietly codesign --force --deep --sign "$identity" "$1"; }
version_of() { plutil -extract CFBundleShortVersionString raw -o - "$1/Contents/Info.plist" 2> /dev/null || echo none; }
running() { pgrep -fl "^$installed/" || true; }

newest="$(newest_release)"
bash "$(dirname "$0")/build-mac.sh" arm64 release > "$work/build.log" 2>&1 || { tail -40 "$work/build.log"; exit 1; }
sign "$app"
(cd "$repo_root/apps/desktop" \
  && CONTEXT_DESKTOP_SIGNED=true pnpm run build > /dev/null \
  && CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac dir --arm64 --config electron-builder.yml \
    --publish never --config.extraMetadata.version="$newest" --config.directories.output="$work/electron" > /dev/null)
electron="$work/electron/mac-arm64/Context.app"
printf 'provider: generic\nurl: http://127.0.0.1:8123/\nupdaterCacheDirName: context-rehearsal\n' \
  > "$electron/Contents/Resources/app-update.yml"
next="$work/next/Context.app"
mkdir "$work/next"
ditto "$electron" "$next"
plutil -replace CFBundleShortVersionString -string "$(after "$(after "$newest")")" "$next/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$(after "$(after "$newest")")" "$next/Contents/Info.plist"
sign "$electron"
sign "$next"

mkdir "$work/feed"
python3 -m http.server 8123 --bind 127.0.0.1 --directory "$work/feed" > "$work/requests" 2>&1 &
server=$!
trap 'kill $server 2> /dev/null || true' EXIT

report() {
  echo "The Electron app said:"
  grep -F "[update]" "$work/said" || true
  echo "The helper said:"
  cat "$shipit"/ShipIt_std*.log 2> /dev/null | redact || true
  plutil -p "$shipit/ShipItState.plist" 2> /dev/null | redact || true
  echo "What is installed ($(version_of "$installed")):"
  find "$installed" -maxdepth 3 2>&1 | head -30
  echo "Still running:"
  running
  find "$HOME/Library/Logs/DiagnosticReports" /Library/Logs/DiagnosticReports -name 'ShipIt*' 2> /dev/null || true
}

# Install the Electron app, offer it `$1`, quit it, and see `$1` in its place.
update_to() {
  local new="$1" version app_pid
  version="$(version_of "$new")"
  rm -rf "$installed" "$shipit" "$HOME/Library/Caches/context-rehearsal" "$work"/feed/*
  ditto "$electron" "$installed"
  # Only one of the two is real. A Mac asks for its own processor's.
  ditto -c -k --sequesterRsrc --keepParent "$new" "$work/feed/Context-$version-arm64-mac.zip"
  cp "$work/feed/Context-$version-arm64-mac.zip" "$work/feed/Context-$version-mac.zip"
  node "$tauri_folder/packaging/write-feed.mjs" "$version" "$work/feed" > /dev/null

  "$installed/Contents/MacOS/Context" > "$work/said" 2>&1 &
  app_pid=$!
  # It first looks a minute after it opens.
  for _ in $(seq 150); do
    ! grep -q "ready to install" "$work/said" || break
    sleep 1
  done
  grep -q "ready to install" "$work/said" || { report; echo "::error::The Electron app did not take $version."; return 1; }
  sleep 20 # Squirrel fetches and unpacks its own copy after that line
  kill -TERM "$app_pid"
  wait "$app_pid" || true
  # The helper gives up when any part of the app is still open.
  for _ in $(seq 30); do
    [ -n "$(running)" ] || break
    sleep 1
  done
  for _ in $(seq 120); do
    [ "$(version_of "$installed")" != "$version" ] || break
    sleep 1
  done
  if [ "$(version_of "$installed")" != "$version" ] || ! quietly codesign --verify --deep --strict "$installed"; then
    report
    echo "::error::Quitting did not put $version in place."
    return 1
  fi
  echo "The Electron app updated itself to $version."
}

control=0
update_to "$next" || control=1
[ "$control" = 0 ] || echo "The control failed: an ordinary Electron update breaks here too."
update_to "$app"
[ "$control" = 0 ]
# The helper can also put an app beside the old name.
[ "$(find /Applications -maxdepth 1 -iname '*context*' | wc -l | tr -d ' ')" = 1 ] || {
  find /Applications -maxdepth 1 -iname '*context*'
  echo "::error::The update left more than one Context app."
  exit 1
}
[ ! -e "$installed/Contents/Frameworks/Electron Framework.framework" ]
"$installed/Contents/MacOS/Context" --smoke --fake-signals "--user-data-dir=$work/data"
echo "And the new app opens."
