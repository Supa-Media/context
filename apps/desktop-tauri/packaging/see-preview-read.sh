#!/usr/bin/env bash
# Install a Context Preview from its zip and check that the Messages check sees
# it look at them as installed, and not with a folder of its own.
#
#   bash packaging/see-preview-read.sh <zip>
#
# CI only: it installs the app and watches the files it opens. Needs the
# desktop app's packages (`pnpm install --filter "@context/desktop..."`).
set -euo pipefail
[ "${CI:-}" = "true" ] || { echo "This installs an app; it only runs in CI." >&2; exit 1; }
installed="/Applications/Context Preview.app"
rm -rf "$installed"
ditto -x -k "$1" /Applications
node "$(dirname "$0")/../../desktop/verify/src/run.mjs" --app "$installed" --runs 0 --messages --reads --only messages --out "$RUNNER_TEMP/messages.json"
