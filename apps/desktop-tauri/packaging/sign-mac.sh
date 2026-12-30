#!/usr/bin/env bash
# Sign the built app with Apple's certificate and have Apple notarize it.
#
#   bash packaging/sign-mac.sh arm64|x64 [preview|release]
#
# Needs SIGNING_HASH from `signing-keychain.sh`, and the three ASC_ values that
# `apps/desktop/build/notarize.cjs` reads. It sends the app to Apple and to
# nobody else.
set -euo pipefail
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
mac_build "$1" "${2:-preview}"
: "${SIGNING_HASH:?run signing-keychain.sh first}"

sign() { quietly codesign --force --timestamp --options runtime --sign "$SIGNING_HASH" "$@"; }
# From the inside out: the app's signature covers the runner's. Named rather
# than searched for, and `--deep --strict` below fails if there is another.
sign "$app/Contents/MacOS/context-machine"
if [ "$arch" = arm64 ]; then sign "$app/Contents/Frameworks/libContextASR.dylib"; fi
sign --entitlements "$tauri_folder/packaging/entitlements.plist" "$app"
quietly codesign --verify --deep --strict "$app"

APP_NAME="$name" APP_FOLDER="$out" node -e '
  const { default: notarize, credentials } = require(process.argv[1]);
  if (!credentials(process.env)) throw new Error("the notary key is not set");
  notarize({
    electronPlatformName: "darwin",
    appOutDir: process.env.APP_FOLDER,
    packager: { appInfo: { productFilename: process.env.APP_NAME } },
  }).catch((error) => { console.error(error.message); process.exit(1); });
' "$repo_root/apps/desktop/build/notarize.cjs" 2>&1 | redact

quietly xcrun stapler validate "$app"
quietly spctl --assess --type execute "$app"
echo "Signed, notarized and stapled: $name for $arch."
