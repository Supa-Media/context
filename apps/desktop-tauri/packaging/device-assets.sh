#!/usr/bin/env bash
# Bundle only public static resources. No workspace data or development server.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$repo_root"
if [ -n "${GITHUB_ACTIONS:-}" ] || [ ! -d apps/mobile/node_modules ]; then
  npx --yes pnpm@9.15.4 install --filter "@context/mobile..." --filter "@context/desktop..." --frozen-lockfile --ignore-scripts
fi
CONTEXT_DEVICE_BUILD=1 node engine/local/console/build.cjs
if [ -e "$out/dist/device" ]; then mv "$out/dist/device" "$(mktemp -d)/previous"; fi
mkdir -p "$out/dist/device/spelling"
cp engine/local/console/index.html engine/local/console/dist/main.{js,css} apps/mobile/public/{libron.css,context-fonts.css,*.woff2} "$out/dist/device/"
for ext in aff dic; do
  cp "apps/mobile/node_modules/dictionary-en/index.$ext" "$out/dist/device/spelling/en-US.$ext"
  cp "apps/mobile/node_modules/dictionary-en-gb/index.$ext" "$out/dist/device/spelling/en-GB.$ext"
done
