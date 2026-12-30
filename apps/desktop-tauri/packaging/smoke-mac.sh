#!/usr/bin/env bash
# Open each dmg and start the app inside it against the live console.
#
#   bash packaging/smoke-mac.sh <dmg>...
#
# `--smoke-load` ends by itself with a verdict. The app ends itself after a
# minute if it hangs, and the watchdog here covers a hang before that.
set -euo pipefail
for dmg in "$@"; do
  mount="$(mktemp -d)"
  data="$(mktemp -d)"
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mount" "$dmg"
  app="$(find "$mount" -maxdepth 1 -name '*.app' -print -quit)"
  codesign --verify --deep --strict "$app"
  CONTEXT_SMOKE_DEVICE=1 "$app/Contents/MacOS/Context" --smoke-load --fake-signals "--user-data-dir=$data" &
  pid=$!
  (sleep 150; kill -9 "$pid" 2> /dev/null) &
  watchdog=$!
  status=0
  wait "$pid" || status=$?
  kill "$watchdog" 2> /dev/null || true
  hdiutil detach -quiet "$mount" || hdiutil detach -force "$mount"
  [ "$status" = 0 ] || { echo "::error::$(basename "$dmg") did not start (exit $status)."; exit 1; }
  echo "$(basename "$dmg") started and loaded the console."
done
