#!/usr/bin/env bash
# Build the Mac app for one processor, as a dmg to install and a zip to update to.
#
#   bash packaging/package-mac.sh arm64|x64 [preview|release]
#
# `preview`, the default, is a separate app called Context Preview with its own
# identifier. It is not signed by Apple, so it must not take the place of the
# installed one: macOS would drop that app's permissions, and it could never
# update again. `release` is Context itself, signed as APPLE_SIGNING_IDENTITY
# says; the release workflow supplies Apple's certificate and notary key through
# the names Tauri reads.
set -euo pipefail
arch="$1"
kind="${2:-preview}"
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
case "$arch" in
  arm64) target=aarch64-apple-darwin; before=132607182 ;;
  x64) target=x86_64-apple-darwin; before=139214951 ;;
  *) echo "arm64 or x64, not $arch" >&2; exit 1 ;;
esac
case "$kind" in
  preview) name="Context Preview"; extra=(--config ../packaging/preview.conf.json); export APPLE_SIGNING_IDENTITY="-" ;;
  release) name="Context"; extra=(); : "${APPLE_SIGNING_IDENTITY:?a release says who signs it}" ;;
  *) echo "preview or release, not $kind" >&2; exit 1 ;;
esac

rustup target add "$target"
build_runner "$target"
(cd "$tauri_folder/app" && tauri build --target "$target" --bundles app \
  --config ../packaging/bundle.conf.json ${extra[@]+"${extra[@]}"} 2>&1 | bash "$repo_root/apps/desktop/build/redact-signing-log.sh")
app="$tauri_folder/target/$target/release/bundle/macos/$name.app"
codesign --verify --deep --strict "$app"

version="$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")"
suffix="$([ "$arch" = arm64 ] && echo "-arm64" || true)"
zip="$out/${name// /-}-$version$suffix-mac.zip"
dmg="$out/${name// /-}-mac-$arch.dmg"
rm -f "$zip" "$dmg"
ditto -c -k --sequesterRsrc --keepParent "$app" "$zip"
python3 -m venv "$out/venv"
"$out/venv/bin/pip" install --quiet --disable-pip-version-check "dmgbuild==1.6.5"
"$out/venv/bin/dmgbuild" -s "$tauri_folder/packaging/dmg.py" \
  -D app="$app" -D background="$repo_root/apps/desktop/build/background.png" "$name" "$dmg"
[ "$APPLE_SIGNING_IDENTITY" = "-" ] || codesign --sign "$APPLE_SIGNING_IDENTITY" "$dmg"
echo "Installed size: $(du -sk "$app" | cut -f1) KB"
weigh "$dmg" "$before" 15000000
