# The Rust desktop app

One Tauri window on the hosted console, a menu bar, and the native work behind
`window.desktop`. It is being built to replace `apps/desktop` (Electron), which
stays the shipped app until this one is proven.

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
