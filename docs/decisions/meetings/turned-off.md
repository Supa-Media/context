# Meetings turned off

Part of [meetings](../meetings.md).

### Meetings is an app with a switch, and it is on until an owner turns it off

Decided by the lead of the apps work (SUPA-543), 2026-12-31. Meetings is
registered like Projects (`apps/mcp/src/apps/bindings/catalog.js`), so Settings
› Apps has two switches for it: the app, `context-app-meetings`, and what
assistants can use, `context-meetings`, which keeps the id it had so whoever
turned the two tools off keeps them off.

- **A workspace that never chose keeps Meetings.** So does one whose switches
  can't be read, unless this device last heard it is off. Projects starts off; Meetings doesn't, because people record
  with it today.
- **Off is about what is offered, never about a recording.** New meeting,
  Record, Join, Resume, the Meetings tab, the table and the automatic summary
  go. Nothing that saves a meeting reads the switch: `useMeetingsSetup`, the
  recording pill and the notice for one that wasn't saved stand above the
  console and stay, so a meeting already recording keeps its page and End, and
  ends as one note even if the app is stopped in between.
- **What can't be saved is named where the app was turned off**, in Settings ›
  Apps, with Send now, Copy and Delete.
- **Your own workspace's switch counts everywhere.** Meetings are filed in the
  recorder's own workspace, so with it off there no other workspace offers to
  record either.
- **This device remembers what it last heard** (`features/meetings/switchedOff.ts`),
  so nothing appears or vanishes as a workspace opens, and the phone widget's
  Record, which opens before any workspace is read, starts nothing. A device
  that can't be read leaves Meetings on. Sign-out forgets
  it, and an answer that arrives after a sign-out is dropped.
- **Remembered off, one's own workspace is asked again** at the start and each
  time the app is opened (`useOwnSwitchAgain.ts`), so turning Meetings on again
  on another device brings it back here even for somebody who stays in a shared
  workspace. The phone's page waits for that answer four seconds at most. The
  other way round, off elsewhere is heard only when this device next opens that
  workspace; until then a recording started here is saved like any other.
- **Notes stay files**, open and searchable, and turning it on again finds the
  same meetings. Settings › Meetings keeps the two yes-or-no answers about sound
  leaving the device, since dictation asks them too.

- **The desktop app's menu bar follows it** (2027-01-02, Seyi: off "should
  remove the UI and stop the functionality of the app"). The console says
  whether the person's own workspace has Meetings off with the day's meetings
  (`meetingsOff` in `packages/desktop-bridge/src/calendar.ts`), and the app keeps
  it in its settings, so it holds with no window open. Off, the menu has no
  Record, Take notes or Watch for meetings, no call is looked for, and the
  recorder refuses one started from there. A recording that runs keeps End and
  is filed. The page's own Record is not refused by the app: the page knows its
  switch first. In the desktop app the page asks the person's own workspace
  each time it starts or comes to the front, and says only what was answered:
  nothing remembered is no answer. Signing out says nothing.

An app from before this still shows Record in its menu. On a Mac the recording
is the page's to start, and with Meetings off the page starts none; on Linux it
is recorded, and saved like any other. The old Electron shell
(`apps/desktop`), now only a development harness, does not know the switch.

`list_meetings` and `read_meeting` now share the workspace's budget for app
calls, as Projects' tools do, so a very busy workspace can be told to try again
in a minute.

Held by `apps/mobile/__tests__/consoleChrome/meetingsOff.test.ts` (turned off in
the middle of a recording, on a computer and a phone, the app stopped or not),
`meetingsSwitch.test.ts`, `appLayoutGate.test.ts` (the calendar) and
`apps/mcp/test/meetingsApp.test.mjs`. In the desktop app the recorder's refusal
is held by `apps/desktop-tauri/crates/meetings/tests/turned_off.rs`; what its menu
leaves out has no test of its own.
