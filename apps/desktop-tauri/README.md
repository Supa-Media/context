# The Rust desktop app

One Tauri window on the hosted console, a menu bar, and the native work behind
`window.desktop`. The public Mac release has used this shell since the Rust rollout.
The Electron launcher under `engine/local/console/desktop` is a development harness.

## Workspaces on this Mac

A workspace hosted on this Mac opens in the main window, beside the ones in Context Cloud. The console sends the app
one command at a time over the bridge (`localNotes`), and the app answers for the signed-in account's hosted workspaces
only. The app links Context Engine directly: no HTTP listener, no Python process. Hosting, and moving a workspace here
or back, are in the console under **Settings → Hosting**.

Each Mac user owns a local catalog under `~/Library/Application Support/lc.context.desktop/device-workspaces/`. Anyone
using that Mac account can read it, even after signing out of Context. Files are plaintext. Quit Context after saves
finish, then back up that entire folder, including SQLite sidecars.

### The separate window is gone

Until December 2026 these notes opened only in a second window, **On this Mac** (SUPA-544). An older app still has it,
and the console offers it there. Three things could be done only in that window:

- **Workspaces made or imported there, which no account hosts.** The console can't open them. The
  Context menu offers **Save Notes Kept on This Mac…**, which copies the newest text of every note into a folder of the
  person's choosing, as Markdown (`engine/src/keepsake.rs`). It also covers what the signed-in account hosts here, even
  if the cloud no longer lists it, and the backups returns leave. It never changes or removes the original.
- **Importing a `workspace.sqlite`.** Use the engine's own command line.
- **Sharing chosen folders with one member, while the window was open.** Nothing in the app starts such a share now. The
  code for it stays in `crates/device-link` (`Shares`), with the gateway's side, for a console way in.

From this directory, run `cargo test -p context-device-link` for host tests. With the JS dependencies installed, run
`cargo test -p context-device-link gateway_to_mac_and_back -- --ignored` for a share through a disposable SQLite
workspace, loopback WebSocket, gateway and reader. The test substitutes account and Cloudflare bindings.

The signing workflow checks that the signed app creates, writes and reads a workspace in a new disposable profile before
a build can be published.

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
