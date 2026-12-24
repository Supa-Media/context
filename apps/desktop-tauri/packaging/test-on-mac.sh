#!/usr/bin/env bash
# The import and the updater against what a Mac really has: Electron, the
# keychain, codesign. CI only, because it swaps the default keychain.
set -euo pipefail
[ "${CI:-}" = "true" ] || { echo "This changes the default keychain; it only runs in CI." >&2; exit 1; }
root="$(cd "$(dirname "$0")/../../.." && pwd)"
CONTEXT_OLD_ELECTRON="$(cd "$root/apps/desktop" && node -p 'require("electron")' | tail -n 1)"
export CONTEXT_OLD_ELECTRON CONTEXT_TEST_KEYCHAIN=1
cd "$root/apps/desktop-tauri"
cargo test -p context-update
cargo test -p context-migrate --no-run

# The old release, started earlier in this job, made its own entry in the login
# keychain. Touching that asks the person, and there is nobody here to answer.
keychain="$(mktemp -d)/empty.keychain-db"
security create-keychain -p empty "$keychain"
security set-keychain-settings "$keychain"
security unlock-keychain -p empty "$keychain"
security list-keychains -d user -s "$keychain"
security default-keychain -d user -s "$keychain"
cargo test -p context-migrate
