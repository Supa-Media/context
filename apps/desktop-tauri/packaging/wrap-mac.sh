#!/usr/bin/env bash
# Put a built app in a dmg to install and a zip to update to.
#
#   bash packaging/wrap-mac.sh arm64|x64 [preview|release]
#
# With SIGNING_HASH set, the dmg is signed too.
set -euo pipefail
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
mac_build "$1" "${2:-preview}"

version="$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")"
zip="$out/${name// /-}-$version$([ "$arch" = arm64 ] && echo "-arm64" || true)-mac.zip"
dmg="$out/${name// /-}-mac-$arch.dmg"
rm -f "$zip" "$dmg"
ditto -c -k --sequesterRsrc --keepParent "$app" "$zip"
python3 -m venv "$out/venv"
"$out/venv/bin/pip" install --quiet --disable-pip-version-check "dmgbuild==1.6.5"
"$out/venv/bin/dmgbuild" -s "$tauri_folder/packaging/dmg.py" \
  -D app="$app" -D background="$repo_root/apps/desktop/build/background.png" "$name" "$dmg"
[ -z "${SIGNING_HASH:-}" ] || quietly codesign --force --timestamp --sign "$SIGNING_HASH" "$dmg"
weigh "$dmg" "$before" 15000000
