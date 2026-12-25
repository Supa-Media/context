#!/usr/bin/env bash
# After publishing: take the app as a person does. An untouched copy of an older
# release has to find the newest one and install it, and the download link has to
# give the same version, trusted by macOS.
#
#   bash packaging/check-public.sh 0.2.4
#
# CI only: it replaces /Applications/Context.app.
set -euo pipefail
from="$1"
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
work="$(mktemp -d)"
installed="/Applications/Context.app"
# shellcheck source=update-lib.sh
source "$(dirname "$0")/update-lib.sh"
[ "${CI:-}" = "true" ] || { echo "This replaces $installed; it only runs in CI." >&2; exit 1; }
[ ! -e "$installed" ] || { echo "::error::There is already a $installed."; exit 1; }
case "$(uname -m)" in arm64) dmg=Context-mac-arm64.dmg link=mac ;; *) dmg=Context-mac-x64.dmg link=mac/intel ;; esac
newest="$(newest_release)"
echo "The newest release is $newest."

install_dmg() { # file, app to make
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/mnt" "$1"
  ditto "$work/mnt/Context.app" "$2"
  hdiutil detach -quiet "$work/mnt"
}

curl -fsSL -o "$work/new.dmg" "https://context.lc/download/$link"
install_dmg "$work/new.dmg" "$work/downloaded/Context.app"
[ "$(version_of "$work/downloaded/Context.app")" = "$newest" ] || { echo "::error::The download is $(version_of "$work/downloaded/Context.app")."; exit 1; }
quietly codesign --verify --deep --strict "$work/downloaded/Context.app"
quietly spctl --assess --type execute "$work/downloaded/Context.app"
echo "context.lc/download/$link gives $newest, and macOS trusts it."

curl -fsSL -o "$work/old.dmg" "https://github.com/Supa-Media/context/releases/download/v$from/$dmg"
install_dmg "$work/old.dmg" "$installed"
take_update "$newest"
quietly spctl --assess --type execute "$installed"
"$installed/Contents/MacOS/Context" --smoke 2>&1 | redact | grep -F "[smoke]"
