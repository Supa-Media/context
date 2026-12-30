# Context Local on Mac

This opt-in build uses the Context Electron app's console window, keyboard shortcuts and application menu with the [offline console](../README.md). It leaves the installed app and its profile alone. Only the local Rust engine receives edits. There is no login, sync, updater, machine connection or meeting capture. Anyone using this Mac account can open the plaintext workspace.

1. **Prepare once while online.** From the repository root, use Node 22.6+, pnpm 9.15.4, Python 3.10+ and the Rust toolchain from the [import instructions](../../README.md). Cache the dependencies. Skip commands already completed.

   ```sh
   pnpm install --frozen-lockfile
   node apps/desktop/node_modules/electron/install.js
   (cd engine && cargo build --locked --release --bin context --target-dir target)
   ```

2. **Disconnect Wi-Fi and launch.** Stop the previous viewer. Point `import` at the existing folder containing `workspace.sqlite`. Choose a separate private directory outside the checkout and outside synced folders. Allow at least another workspace's worth of disk space.

   ```sh
   import="$HOME/Library/Application Support/Context Local/Supa"
   devices="$HOME/Library/Application Support/Context Local/Offline Devices"
   engine/local/console/desktop/run "$import" "$devices" --writable-copy
   ```

3. **Verify persistence.** In **Supa · Local**, create a note with a distinctive phrase. Wait for the save acknowledgement, quit with Cmd-Q and repeat the launch command offline. Search for the phrase and reopen the note. Use the account menu at the foot of the explorer to switch to **Supa** to confirm the original stays read-only and unchanged.

The account menu also contains **New workspace** and **Settings**. Settings shows storage and edit access. Press Escape to return to Notes. The right rail opens Search and meeting notes indexed with `type: meeting`. Calendar sync, capture and cloud apps are unavailable offline.

The first launch snapshots the database into `$devices/supa-local`. Future launches reuse the snapshot. Keep both paths. The Python helper starts the loopback host on a fresh port and passes a temporary owner code to Electron through a pipe. The isolated desktop profile is removed on normal exit. Closing Terminal can interrupt a save.

For a synthetic window and write check after the build, run `python3 -B engine/local/console/desktop/smoke.py` in a graphical session. It uses temporary data only.
