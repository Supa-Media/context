#!/usr/bin/env bash
# Before publishing: the apps in the Mac files of a signing run are signed as the
# released app is, notarized, and trusted by macOS, and the disk images they come
# in carry a signature that holds. Writes their checksums, which
# `publish.sh` compares with what it uploads.
#
#   bash packaging/check-signed.sh <folder of the run's files> <file for the checksums>
#
# Needs a Mac. Prints verdicts only: what Apple's tools say names the signer.
set -euo pipefail
files="$1" sums="$2"
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
work="$(mktemp -d)"

from_dmg() { # file, folder to put the app in
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/mnt" "$1"
  ditto "$work/mnt/Context.app" "$2/Context.app"
  hdiutil detach -quiet "$work/mnt"
}

# The rule an installed app holds an update to, taken from the release people have.
curl -fsSL -o "$work/released.dmg" https://github.com/Supa-Media/context/releases/latest/download/Context-mac-arm64.dmg
from_dmg "$work/released.dmg" "$work/released"
rule="$(codesign -d -r- "$work/released/Context.app" 2> /dev/null | sed -n 's/^#* *designated => //p')"
[ -n "$rule" ] || { echo "::error::The released app names no rule."; exit 1; }

checked=0
for file in "$files"/*-mac.zip "$files"/Context-mac-*.dmg; do
  app="$work/$(basename "$file")"
  case "$file" in
    *.zip) ditto -x -k "$file" "$app" ;;
    *) quietly codesign --verify --strict "$file"; from_dmg "$file" "$app" ;;
  esac
  quietly codesign --verify --deep --strict "-R=$rule" "$app/Context.app"
  quietly xcrun stapler validate "$app/Context.app"
  quietly spctl --assess --type execute "$app/Context.app"
  echo "$(basename "$file") holds an app signed as the released one is, and notarized."
  checked=$((checked + 1))
done
[ "$checked" = 4 ] || { echo "::error::Checked $checked Mac files, not 4."; exit 1; }
(cd "$files" && shasum -a 256 ./*-mac.zip ./Context-mac-*.dmg) > "$sums"
