#!/usr/bin/env bash
# Called by pnpm check from the repository root, or directly from any directory.
set -euo pipefail
cd "$(dirname "$0")"
cargo fmt --check
cargo clippy --locked --all-targets --features parity -- -D warnings
cargo test --locked --features parity
cargo build --locked --features parity
python3 tests/smoke.py
python3 -B local/console/test_copy.py
CONTEXT_LOCAL_TEST_DEBUG=1 python3 local/test_import.py
node --test local/adapter.test.mjs
node --test ../apps/mcp/test/workspaceStore.test.mjs
node tests/parity.mjs
