# A workspace on this Mac opens in the main window (SUPA-544, 2026-12-31)

Dev2, 2026-12-30: "why cant we mix local and cloud workspaces? the separate window will confused people, everything
should work the same local or cloud".

Notes kept on a Mac used to open only in a second window, with a console of its own built from a copy of the parts. The
main window asked the cloud for them and failed. Now the one file browser runs on the Mac app's own notes
(`localNotes`), and the second window, its page and its build step are gone from the app.

**The console may read and write local notes, within one bound.** The app answers for workspaces hosted for the
signed-in account, and for nothing else on the Mac: not another account's, and not one that no account hosts. The
console never gets a path or a credential.

**Nobody loses notes the console can't open.** The old window could make and import workspaces that no account hosts. A
workspace hosted here may also be gone from the cloud, or its owner may no longer be one, and each return leaves a
`backup-<n>`. While a Mac has any of these, or any hosted workspace, the app's Context menu offers **Save Notes Kept on
This Computer…**: a copy of every note as Markdown, in a folder the person picks. It covers workspaces no account hosts and
those of the signed-in account, whatever the cloud says of them, and never another account's. The originals are never
changed or removed.

**Older Mac apps keep their window** until they update: `openLocalWorkspaces` stays optional in the bridge's contract,
and Settings, Hosting offers it only where `localNotes` is missing.

**What reversing it costs.** Two windows, two sets of features, and one product that works differently by where a
workspace lives. `preload/localWorkspaces.test.mjs` fails if the bridge can open a second window again;
`engine/src/keepsake.rs` holds the copy.

## What stays on the Mac beside the notes (2026-12-31)

- **The address.** A local workspace's note is named after the `#` (`/console/@cabin#note=…`), which a browser never
  sends. As `?note=` a reload asked the web server for it by name. `noteUrlAnchor.test.ts`, "a workspace on a Mac".
- **Everything that asks the cloud by path** takes `cloudIdOf` or `cloudContext`, never the workspace's own id:
  comments, sources, metrics, routines, seats, bot runs, and what the Tex chat is told is open.
  `localWorkspaceStaysHome.test.ts`.
- **Unsent words follow the workspace.** Opening it takes over what was typed while it lived on the other side
  (`features/offline/otherSide.ts`). Each keeps the version it was typed on, so it arrives as a conflict to resolve
  and overwrites nothing. It waits for the server's own word on where the workspace lives, never a remembered list.
- **Which Mac.** "Local" says a Mac holds it, not which. The Mac app answers `not_here` for one it doesn't hold, and the
  window then goes through the gateway to the Mac that does, and stops saying "On this computer".

## Linux keeps a workspace too, and either can stay awake (2026-12-31)

Dev2, 2026-12-31: "'its on a mac' is not correct, it could also be hosted on linux right?", then "yes add keep awake
switch and linux hosting".

- **The desktop app hosts on Linux as on a Mac**: the same engine, connection and moves (`app/src/device.rs`). The page
  asks for the bridge's members and never for the system, so an older app that lacks them offers nothing.
- **What people read says "computer"**, in the app, in what AI apps are told and in the refusals. Names in the code
  (`onAMac`, `mac_asleep`, `to: "mac"`) are kept: older apps and gateways say them to each other.
- **"Stay awake while plugged in"** (Settings, Hosting) is the owner's to turn on, and starts off: a computer that never
  sleeps is not something to decide for somebody. It holds only while a workspace of the signed-in account is kept
  here and the computer is on mains power (`app/src/awake.rs`), through `caffeinate` or `systemd-inhibit`. A closed lid
  still sleeps, and the row says so.
- **Saving the notes kept here** is in the tray menu on Linux, and on Ctrl+Shift+S, because the application menu is
  hidden there.
- **A Linux computer with no keyring** keeps the app's sign-in in memory only, as before: after a restart its notes wait
  for the owner to connect it again. A server has no window to do that in, and is the runner's job, not this app's.
