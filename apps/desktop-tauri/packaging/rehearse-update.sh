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
# shellcheck source=update-lib.sh
source "$(dirname "$0")/update-lib.sh"
[ "${CI:-}" = "true" ] || { echo "This replaces /Applications/Context.app; it only runs in CI." >&2; exit 1; }
mac_build arm64 release
work="$(mktemp -d)"
installed="/Applications/Context.app"
[ ! -e "$installed" ] || { echo "::error::There is already a $installed."; exit 1; }
sign() { quietly codesign --force --deep --sign "$identity" "$1"; }

newest="$(newest_release)"
bash "$(dirname "$0")/build-mac.sh" arm64 release > "$work/build.log" 2>&1 || { tail -40 "$work/build.log"; exit 1; }
sign "$app"
(cd "$repo_root/apps/desktop" \
  && CONTEXT_DESKTOP_SIGNED=true pnpm run build > /dev/null \
  && CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac dir --arm64 --config electron-builder.yml \
    --publish never --config.extraMetadata.version="$newest" --config.directories.output="$work/electron" > /dev/null)
electron="$work/electron/mac-arm64/Context.app"
read_our_feed
next="$work/next/Context.app"
mkdir "$work/next"
ditto "$electron" "$next"
plutil -replace CFBundleShortVersionString -string "$(after "$(after "$newest")")" "$next/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$(after "$(after "$newest")")" "$next/Contents/Info.plist"
sign "$electron"
sign "$next"

serve_feed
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
