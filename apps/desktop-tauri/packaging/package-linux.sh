#!/usr/bin/env bash
# Build the Linux packages for this computer's own processor.
#
#   bash packaging/package-linux.sh
#
# The .deb uses the web view the distribution already has. The AppImage carries
# one, so that it runs anywhere, and is most of its size.
set -euo pipefail
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
case "$(uname -m)" in
  x86_64) deb=amd64; appimage=x86_64; deb_before=101264360; appimage_before=127199474 ;;
  aarch64) deb=arm64; appimage=arm64; deb_before=96339200; appimage_before=128381609 ;;
  *) echo "no Linux build for $(uname -m)" >&2; exit 1 ;;
esac
# A release's own number (`lib.sh`). Anything else keeps the committed one.
version=()
[ -z "${RELEASE_RUN:-}" ] || version=(--config "{\"version\":\"$(release_version)\"}")
target="$(rustc -vV | sed -n 's/^host: //p')"
build_runner "$target"
rm -rf "$tauri_folder/target/release/bundle"
# linuxdeploy's own strip is older than the libraries it meets.
(cd "$tauri_folder/app" && NO_STRIP=true APPIMAGE_EXTRACT_AND_RUN=1 \
  tauri build --bundles deb,appimage --config ../packaging/bundle.conf.json --config ../packaging/links.conf.json \
  ${version[@]+"${version[@]}"} -- --locked)
# The names `context.lc/download/linux` already points at.
cp "$tauri_folder"/target/release/bundle/deb/*.deb "$out/Context-linux-$deb.deb"
cp "$tauri_folder"/target/release/bundle/appimage/*.AppImage "$out/Context-linux-$appimage.AppImage"
weigh "$out/Context-linux-$deb.deb" "$deb_before" 15000000
weigh "$out/Context-linux-$appimage.AppImage" "$appimage_before" 110000000
