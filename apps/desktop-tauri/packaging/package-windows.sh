#!/usr/bin/env bash
# Build the Windows installer, unsigned. For Git Bash on a Windows computer.
#
#   bash packaging/package-windows.sh
#
# It installs for one person and never asks for an administrator. The runner
# behind "Let Tex use this Mac" is not in it: that has not been built for
# Windows yet.
set -euo pipefail
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
budget=15000000
mkdir -p "$out"
rm -rf "$tauri_folder/target/release/bundle"
(cd "$tauri_folder/app" && tauri build --bundles nsis \
  --config ../packaging/bundle.conf.json \
  --config ../packaging/links.conf.json \
  --config ../packaging/windows.conf.json -- --locked)
setup="$out/Context-windows-x64-setup.exe"
cp "$tauri_folder"/target/release/bundle/nsis/*-setup.exe "$setup"
size="$(wc -c < "$setup" | tr -d ' ')"
line="$(awk -v n="$(basename "$setup")" -v a="$size" 'BEGIN { printf "%s: %.1f MB", n, a / 1e6 }')"
echo "$line"
[ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "- $line" >> "$GITHUB_STEP_SUMMARY"
[ "$size" -le "$budget" ] || { echo "::error::$(basename "$setup") is over its budget of $budget bytes."; exit 1; }
