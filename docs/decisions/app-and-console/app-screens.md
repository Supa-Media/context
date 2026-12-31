# An app's screens draw with the SDK's controls

SUPA-542, 2026-12-30. An app such as Projects has to be a package that Context
can ship without, so its screens can't import the console. They still have to
look like the console.

- **The SDK holds the contract and the host holds the code.** App screens import
  `@context/sdk/screens`. `packages/sdk/screens/index.d.ts` says what is there.
  `apps/mobile/features/sdk/screens.ts` supplies the app's own design controls,
  and `apps/mobile/sdkHost.js` tells every builder of the console to use it:
  Metro, jest and the Mac app's on-device console. There is one copy
  of each control, so a design change reaches every app, and no wrapper is added
  around it. A host that supplies nothing fails with a sentence.
- **A control goes in only when it fits a second app.** On this date the Areas
  and Meetings screens were typechecked against the contract, and what both
  asked for was added. Dialogs, switches and notices are left for the first app
  that moves and needs them.
- **Nothing in the controls' contract names an app's fields, statuses or words.**

Copying the design system into the SDK was the other choice. It would have moved
files about 1,200 others import, for the same screens.

Reversing it puts console imports back in the app, and Context stops building
without it. `sdkScreens.test.ts` holds the contract to what the host supplies.

## The console calls an app, never its files

The folder page, the org chart and a bot's panel used to import about forty
names from the Projects screens. They now call one contract in three parts,
`packages/sdk/folder/app.d.ts`, and the only console files that name Projects'
screens are `appReads.ts`, `appItems.ts` and `appViews.ts` in
`folderPage/appHost/`. One file there still borrows a request from the old
Projects folder (`lifecycleNoInbox.ts`), which has to become an SDK action
before that folder goes.

New Projects screens live in `packages/projects/screens` and reach the console
through `plugins/bundledScreens.ts`, one page at a time: each page is rebuilt or
moved there and its old file deleted. "Next action" and "Project controller"
(`Checks.tsx`) were the first.

- **Three parts, not one object.** The console's reads need Projects' query
  before any screen is drawn. One object would make every read import every
  screen, and the screens import the reads, so the modules would load in a loop.
- **The host makes the page's writes.** The app is handed them with their Undo
  and their refusal. One write is the app's own: a project's panel saves its
  lifecycle sheet through `SheetHost`, as the reader. It can name any path the
  reader may change, so this is a convenience and not a permission boundary.
- **The org chart and the people on it are lent.** They belong to Organization,
  so each is optional and Projects works by titles without them.
- **What only Projects needs stays in Projects**: lifecycle sheets, ranks,
  health and pull request lines. Reading notes, statuses, owners, faces and
  rows are what the Areas pages use too, and are in the SDK's contract.

`appBoundary.test.ts` fails when a console file imports a Projects screen
outside those three, or a Projects screen imports the console. Reversing it
puts the forty names back, and no page can be replaced on its own.
