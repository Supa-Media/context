#!/usr/bin/env bash
# The import and the updater against what a Mac really has: Electron, the
# keychain, codesign. CI only, because it writes a keychain entry under the name
# the shipped app uses.
set -euo pipefail
[ "${CI:-}" = "true" ] || { echo "This writes to the login keychain; it only runs in CI." >&2; exit 1; }
root="$(cd "$(dirname "$0")/../../.." && pwd)"
CONTEXT_OLD_ELECTRON="$(cd "$root/apps/desktop" && node -p 'require("electron")' | tail -n 1)"
export CONTEXT_OLD_ELECTRON CONTEXT_TEST_KEYCHAIN=1
cd "$root/apps/desktop-tauri"
cargo test -p context-update
cargo test -p context-migrate
