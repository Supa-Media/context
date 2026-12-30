# Device hosting preview

This local experiment runs a Rust host and a stand-in relay in one process. Only the host has a SQLite handle. It opens one trusted workspace read-only and connects out over WebSocket. The relay serves the existing browser reader on an ephemeral loopback address. It holds no database or durable copy. This is separate from the signed app.

1. From the repository root, run `cargo run --locked --manifest-path engine/hosting/Cargo.toml -- /path/to/test-workspace`. Use a test directory containing a Context Engine `workspace.sqlite`.
2. Open the printed loopback URL. In Terminal type `on` and paste the temporary reader code into the viewer. Keep the code private. Anyone on this computer with the code can read the workspace's guest-visible notes.
3. Type `off` to revoke new requests or `quit` to stop. Each `on` creates a fresh code. The owner can edit locally throughout. Content already displayed or copied cannot be recalled.

The reader can list, search and read through the engine's guest role. A private ancestor hides its descendants. Supa imports have private roots, so an empty listing is expected. The preview cannot change permissions. There is no cloud enrollment, account-based sharing, public URL, or mobile or MCP routing. Keep both sockets on loopback. The in-process session must be replaced by verified, revocable workspace membership before a remote relay can be used.

To repeat the test, build both binaries and run the browser test with the repository dependencies installed and Playwright Chromium available.

```sh
cargo build --locked --manifest-path engine/Cargo.toml
cargo build --locked --manifest-path engine/hosting/Cargo.toml
node engine/hosting/smoke.cjs
```

The test creates a disposable database. It checks private descendants, search, live owner edits, rejected reader writes, revocation, code rotation and continued local access after the host exits. Set `CHROMIUM` to a system Chromium executable if needed.
