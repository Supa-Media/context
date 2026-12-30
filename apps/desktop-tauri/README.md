# The Rust desktop app

One Tauri window on the hosted console, a menu bar, and the native work behind
`window.desktop`. The public Mac release has used this shell since the Rust rollout.
The Electron launcher under `engine/local/console/desktop` is a development harness.

## Workspaces on this Mac

In a packaged build, open **Context → Workspaces on This Mac…**. Name a workspace, then create it or import a private copy of a trusted `workspace.sqlite` from Context Engine. The picker never edits the source. Open the account menu at the foot of the explorer to switch or create workspaces. Settings shows storage and access. The right rail offers Search and notes with `type: meeting`.

Each Mac user owns a local catalog under `~/Library/Application Support/lc.context.desktop/device-workspaces/`. Anyone using that Mac account can read it, even after signing out of Context. Files are plaintext. Quit Context after saves finish, then back up that entire folder, including SQLite sidecars. Cloud sync, recordings and attachment import are unavailable inside the device window. The hosted console stays separate.

### Sharing from a Mac

The Mac build offers **Cloud** and **This Mac** at creation. Browsers and phones skip that choice. To grant access, connect the Mac to Context and open the local workspace's **Settings → Sharing → Share notes…**. Pick a shared workspace you own, one member, and the top-level notes or folders to share. Both the owner’s account and the team must use WorkspaceStore for access. The picker checks up to 200 members. Selecting a folder includes future contents except private descendants. The recipient can browse and search under **Shared with me → Notes from computers**.

The Mac initiates an outbound TLS connection. Requested content passes through Context’s gateway. No full database upload or incoming listener is required. Sessions start read-only. **Allow editing** requires an editor or owner on the shared workspace. **Allow MCP** independently lets that person’s authorized MCP apps use the selection with their permitted scopes. See [the device tools](../mcp/SETUP.md#live-shares-from-a-mac).

Local and remote edits lock the same workspace engine. The Mac checks folder scope and version before writing and checks consent before commit. A conflict keeps the remote draft in memory. Copy it before leaving. If a reply is lost, read the note before deciding whether to try again. No automatic write retries or offline remote queue.

The Mac must be awake, online, and running Context with the local window open. Stop sharing in Settings, close the window or disconnect the account to revoke access. Anything a reader already copied stays with them. Local editing works offline.

From this directory, run `cargo test -p context-device-link` for host tests. With the JS dependencies installed, run `cargo test -p context-device-link gateway_to_mac_and_back -- --ignored` for a disposable SQLite workspace, loopback WebSocket, gateway and reader. The test substitutes account and Cloudflare bindings.

For an interactive test, install repository dependencies using Node 24 and pnpm 9.15.4. From this directory run

```sh
CONTEXT_DEVICE_DEMO=1 cargo test --locked -p context-device-link gateway_to_mac_and_back -- --ignored --nocapture
```

Open the printed **Browser** URL and select **Test workspace → Shared notes → Allowed.md**. Connect a local Streamable HTTP client to the printed **MCP** URL. Use only sample text. These loopback addresses expire after ten minutes and use a synthetic editor identity. The fixture uses a fresh temporary workspace and never opens the installed app’s data. Test a conflict by starting a browser draft, updating the same note over MCP and then trying to save the draft.

`packaging/build-mac.sh` builds the offline assets and includes them as signed resources. The app links Context Engine directly. The device window has its own capability and a fixed local origin, with no HTTP listener, Python process or cloud fallback. The signing workflow checks creation, writing and reading in a new disposable profile before a build can be published.

```sh
cd apps/desktop-tauri
CONTEXT_DESKTOP_UI_URL=https://context.lc/console cargo run
```

A debug build with no address set opens `http://localhost:8081`, which is
`expo start`. Linux needs `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`
and `librsvg2-dev`.

## Where things are

| Path | What |
|---|---|
| `app/` | The Tauri app. The only crate that knows about a window. |
| `app/src/services.rs` | Where native work is plugged in, and the hook that runs before any state is opened. |
| `app/src/window.rs` | The window, what it may show, the first load, the scripts that run before the page. |
| `crates/bridge` | `window.desktop` on the side that answers it: channels, payloads, one trait per service. |
| `crates/connection` | This machine's grant on the gateway, renewed when needed. |
| `crates/settings` | `settings.json`. |
| `crates/messages` | This person's Messages, read in place when asked. |
| `crates/mac-link` | The line this Mac holds open so its workspace can ask it something. |
| `crates/messages-service` | The two joined, behind the person's switch. |
| `preload/` | The page's half of the bridge, over the Electron app's own `core/shell/bridge.ts`. |

## Adding a service

1. Make a crate under `crates/`, with no Tauri in it, that implements its trait
   from `context_desktop_bridge::services`.
2. Build it in `native()` in `app/src/services.rs` from the `Plumbing` it is given.
3. An `Err` is a sentence a person reads. Never put an upstream error, a path or
   an address in one.

`crates/bridge/tests/contract.rs` reads `packages/desktop-bridge/src/contract.ts`
and fails when the two disagree.

## The page's script

`app/src/preload.generated.js` is built from `preload/` and committed, so
`cargo build` needs no Node. After changing `preload/` or the shared bridge:

```sh
node apps/desktop-tauri/scripts/build-preload.mjs
```

## Trying a launch

`--smoke` starts the app, prints what came up and exits with the verdict.
`--smoke-load` also waits for the console. `--user-data-dir=<full path>` keeps
settings, credential and web storage apart from the copy you use, and
`--fake-signals` keeps the credential in memory.

Why it is built this way: [rust-shell](../../docs/decisions/desktop/rust-shell.md).
