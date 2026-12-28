#!/bin/bash
# Build "Context recording test.app" for both kinds of Mac.
#
#     mac/build-test-app.sh <folder to put it in>
#
# Signed only for the machine it is built on, so a downloaded copy has to be
# allowed once under System Settings, Privacy & Security.
set -euo pipefail

out=$(mkdir -p "$1" && cd "$1" && pwd)
cd "$(dirname "$0")/.."
export MACOSX_DEPLOYMENT_TARGET=13.0

for target in aarch64-apple-darwin x86_64-apple-darwin; do
  rustup target add "$target"
  cargo build --release --locked -p context-meetings --example recording_test --target "$target"
done

app="$out/Context recording test.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp mac/Info.plist "$app/Contents/Info.plist"
lipo -create -output "$app/Contents/MacOS/recording-test" \
  ../../target/{aarch64,x86_64}-apple-darwin/release/examples/recording_test
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$app"
