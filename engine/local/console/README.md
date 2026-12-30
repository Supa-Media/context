# Context console on this device

This experimental build imports the real React Native Web console from apps/mobile. It uses ConsoleFrame, BrowsePane, Explorer, the palette, the note editor and the editor reducer. It follows the shared console's visitor provider pattern. The static browser supplies inert capabilities. Browser reads, edits, tree updates and search go through the workspace adapter to Rust instead of using fixture notes. Only this build substitutes disconnected hooks for cloud auth and Convex. The shipped mobile, web and desktop entry points stay unchanged.

## Mac verification

Follow [the desktop setup](desktop/README.md) to launch the existing Electron console window with a private profile and a writable Supa copy. The separate local entry point does not install or update Context. It opens **Supa · Local** by default. **Supa** stays read-only. Neither allows reader codes.

The optional `--writable-copy` flag on the browser launcher uses the same storage. The first run makes a SQLite backup including committed WAL records, checks integrity and foreign keys and publishes it under `HOME/supa-local`. Keep the original directory in place. Relaunching with the same paths preserves changes. Use a fresh home to start over. Neither copy syncs. Avoid iCloud Drive or other synced folders for this plaintext data.

## Browser start

Use a checkout with the repository's pnpm dependencies installed, the engine Rust toolchain and Cargo dependencies cached, and Python 3.10+. Prepare a private imported workspace as described in ../README.md. Use a separate private directory outside this checkout for writable workspaces. Both locations contain plaintext.

```sh
engine/local/console/run "$HOME/Library/Application Support/Context Local/Supa" "$HOME/Library/Application Support/Context Local/Devices"
```

Choose a new random code of at least 16 ASCII letters or digits at the hidden prompt. Open http://127.0.0.1:7411/ on the same machine, enter that code, and use New workspace to create a writable local workspace. The imported Supa workspace is always read-only and cannot grant reader codes. Stop with Ctrl+C. Start with the same paths to reopen the workspaces. The host grants no reader access on restart. The local server must be running, even offline. A browser configured to block loopback will also block the app.

The console helper serves only bundled UI assets, fonts, spelling dictionaries and a small API on loopback. It starts the native Rust engine for each workspace with a distinct process-only token. The engine checks versions and stores Markdown, revisions, folder relationships, properties and full-text indexes in its own SQLite database. New workspaces support ordinary Markdown editing, note and folder creation, moves and renames. Wait for the save acknowledgement before closing. Search covers literal body phrases and loaded names. The harness does not implement the full production feature set. Archive, attachments, drawings, copies, history UI, collaboration, background sync and cloud services are outside this experiment.

## Test reader

The owner can enable a test reader for one new workspace. Use its temporary code in another private browser window on the same computer. This permits reading the **entire selected test workspace** only. It does not reproduce accounts or original ACLs. Turn off access invalidates the code server-side and the reader checks for revocation every two seconds and on focus. Previously read or copied text cannot be recalled. Closing the owner's browser alone does not stop the host. Stop the host to revoke all sessions. No external listener or production registration is created.

## Verification

After building, run `node engine/local/console/smoke.cjs` with Playwright Chromium installed, or set CHROMIUM to a local Chromium executable. The test uses temporary data, blocks off-origin browser requests, drives the real editor and a second mobile-sized browser, revokes access, saves again, restarts the host, checks search and rejects a stale write. It does not require the private import.

To test a private import, close other viewers and run `node engine/local/console/writable-smoke.cjs "/path/to/Supa"` after building. The test creates a temporary writable snapshot, edits a new note, restarts, searches for that edit, checks the original checksum and removes the test snapshot. Allow at least the size of the original database in free temporary storage.

## How a real device workspace would become reachable

The packaged context-machine process already pairs with the workspace object and reconnects its signed outbound WebSocket (apps/machine-runner/src/conn.rs). Its current ServerMsg in src/protocol.rs has no workspace read command. Do not run notes requests as jobs or give a bot implicit access. Add a distinct, revocable workspace-host capability and typed request and reply frames on that existing connection. A paired runner must not imply opt-in.

Local reads and writes always take the direct path. After opt-in, expose workspace identity and availability to authorized accounts in the directory. Authenticate the caller at the existing web, mobile or MCP entry point and authorize each operation against current workspace permissions at the host. Never use an owner token for guest calls. Disconnect, sleep or a revoked grant must stop remote reads, invalidate outstanding work and show the host as unavailable. Reconnection requires a valid current grant. A device-only workspace must stay unregistered. Cache policy, metadata disclosure, backup, key recovery and concurrent writes need explicit decisions before deployment.
