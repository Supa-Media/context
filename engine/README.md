# Context Engine · local prototype

See [Local workspace](local/README.md) to import a download, browse it read-only and measure local reads.

One Rust library and one executable. The library owns consistency and permissions. The CLI and loopback HTTP server call the same [command contract](CONTRACT.md). This is an independent prototype. No Cloudflare account, Convex, external API or production data is needed.

## Run

Use Rust 1.90 and a C toolchain for bundled SQLite. From the engine directory run

```sh
cargo build --locked
bin=target/debug/context
dir=$(mktemp -d)
"$bin" "$dir" exec '{"op":"create","kind":"note","name":"Review.md","markdown":"---\ntype: meeting\n---\nApprove the launch"}'
"$bin" "$dir" exec '{"op":"query","properties":{"type":"meeting"},"text":"launch"}'
"$bin" "$dir" export "$dir/snapshot"
"$bin" "$dir/restored" import "$dir/snapshot"
"$bin" "$dir/restored" exec '{"op":"list"}'
```

For HTTP, use a private workspace directory and a fresh owner token. In the same shell run

```sh
export CONTEXT_TOKEN=$(openssl rand -hex 32)
export CONTEXT_GUEST_TOKEN=$(openssl rand -hex 32)
"$bin" "$dir" serve 7400 &
pid=$!
# Wait for the listening message.
curl -sS -H "Authorization: Bearer $CONTEXT_GUEST_TOKEN" \
  -H 'Content-Type: application/json' -d '{"op":"list"}' \
  http://127.0.0.1:7400/v1/execute
kill "$pid"
```

## Verify

```sh
cargo test --locked
cargo clippy --all-targets -- -D warnings
cargo build --locked
python3 tests/smoke.py
```

The Python standard-library smoke test exercises the actual compiled executable on an ephemeral loopback port. It uses synthetic data and stops its own server. Rust tests cover tree invariants, property types, access changes, competing writes, rollback, restart, reindex and revision restore.

## Storage and boundaries

Each directory contains workspace.sqlite plus SQLite's temporary WAL and shared-memory files. Use local disk. The nodes table stores identity, parent, name, privacy and version. The revisions table stores Markdown text by note ID and content version. SQLite transactions commit Markdown and derived indexes together. Paths and inherited privacy follow the ancestor chain. A folder move updates one node. Descendant versions do not change. Moving a public child out of a private ancestor may make it visible to guests.

The CLI export creates a new directory with manifest.json and ID/version.md files, including private nodes and historical text. Keep it private. Import only trusted snapshots into an empty workspace. A failed export may leave an incomplete directory. Import rolls back on failure. Export is a point-in-time copy, not a live folder of editable files.

The server processes requests serially. Anyone with local filesystem access to the database can act as owner. Keep this prototype on loopback. No multi-user identity service, live collaborative editing, remote hosting, replication, attachment storage or production protocol compatibility is claimed. Large queries are unpaginated. YAML patches reformat headers and discard header comments. Deleted notes lose all revisions.

## WorkspaceStore compatibility

From a checkout with pnpm dependencies installed, Rust (including rustfmt and Clippy), Python 3 and Node 22.15+ or 24, run `bash engine/check.sh`. The full repository precheck runs this lane for changes under engine/ and changes to the reference suite. Engine-only changes omit the mobile typecheck. Mixed changes retain normal check selection. The shared-server quick precheck has a time budget, so also run this script directly there.

The lane first runs apps/mcp/test/workspaceStore.test.mjs normally. A Node module hook then redirects only that file's import of serveWorkspaceStore to a bridge that starts the Rust parity binary per request. The original test source, client, key predicate, ticket validation and assertions stay in JavaScript. The key predicate test makes no storage calls. Missing binaries, skipped cases and transport failures fail the lane. To check the guard, run the bridge before building the binary in a fresh checkout. The storage-dependent tests must fail.

The optional parity feature adds a trusted local fixture protocol. It is absent from the normal build and is never exposed over HTTP. The engine persists Markdown through its revision and indexing code. Replicated gateway rows can arrive before parents and can share paths, so compatibility tables preserve their wire clocks, paths, tombstones and rule versions separately. This suite exercises the Rust implementation of that protocol. It does not establish equivalence for the native command API, every gateway operation, or production authorization. The adapter supports synthetic ASCII rule fixtures, metadata for empty membership, home and encryption state markers, and Markdown body calls. It does not implement production encryption, account grants, network routing or migration. Use disposable test directories only.
