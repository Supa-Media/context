#!/usr/bin/env bash
# Build the Mac app for one processor, and print nothing a public log should not
# have.
#
#   bash packaging/build-mac.sh arm64|x64 [preview|release]
#
# `preview`, the default, is a separate app called Context Preview with its own
# identifier, folder and keychain entries, to try beside the installed one.
# `release` is Context itself.
#
# Either way the app comes out signed by nobody (`-`). `sign-mac.sh` signs it
# afterwards, so the job that compiles never holds Apple's certificate. It ends
# up at out/<name>.app.
set -euo pipefail
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
mac_build "$1" "${2:-preview}"
if [ "$kind" = release ]; then
  version="$(release_version)"
  extra=(--config "{\"version\":\"$version\"}")
else
  extra=(--config ../packaging/preview.conf.json)
fi

rustup target add "$target"
build_runner "$target"
bash "$tauri_folder/packaging/device-assets.sh"
(cd "$tauri_folder/app" && APPLE_SIGNING_IDENTITY="-" tauri build --target "$target" --bundles app \
  --config ../packaging/bundle.conf.json --config ../packaging/mac.conf.json "${extra[@]}" -- --locked)
built="$tauri_folder/target/$target/release/bundle/macos/$name.app"
codesign --verify --deep --strict "$built"

# The Electron app's updater names the installed app after the new one's program
# file. Any other name here turns Context.app into <that name>.app.
plist() { plutil -extract "$1" raw -o - "$built/Contents/Info.plist"; }
[ "$(plist CFBundleExecutable)" = Context ]
[ "$(plist LSMinimumSystemVersion)" = 13.0 ]
plist NSMicrophoneUsageDescription > /dev/null
plist NSSpeechRecognitionUsageDescription > /dev/null
plist NSAudioCaptureUsageDescription > /dev/null
links="$(plist CFBundleURLTypes || echo 0)" # `raw` on a list is its length
if [ "$kind" = preview ]; then
  [ "$(plist CFBundleIdentifier)" = lc.context.desktop.preview ]
  [ "$links" = 0 ] || { echo "::error::A preview must leave context:// links to the installed app."; exit 1; }
else
  [ "$(plist CFBundleIdentifier)" = lc.context.desktop ]
  [ "$(plist CFBundleShortVersionString)" = "$version" ]
  echo "Version $version"
  [ "$links" = 1 ]
fi
rm -rf "$app"
ditto "$built" "$app"
if [ "$arch" = arm64 ]; then
  library="$(bash "$repo_root/packages/recordings/mac/build.sh")"
  mkdir -p "$app/Contents/Frameworks"
  cp "$library" "$app/Contents/Frameworks/libContextASR.dylib"
  codesign --force --sign - "$app/Contents/Frameworks/libContextASR.dylib"
  codesign --force --sign - "$app"
  codesign --verify --deep --strict "$app"
fi
echo "Installed size: $(du -sk "$app" | cut -f1) KB"
