# The offline list is read once, and an unchanged one is put down unread

A person with 29,000 files in eight workspaces has megabytes of file lists. The
page used to unpack and rebuild all of them over and over, and WebKit and
Chromium both keep much of the memory that passes through.

- **An unchanged list is not unpacked** (`mirrorListing.ts`, `markToAsk`). The
  five minute check asks the gateway for every workspace's whole list, unless the
  workspace gave a marker to ask with (`tree-changes.md`). An answer
  with the same SHA-256 as the last is the same list. It is read all the same
  once an hour, when a download choice changed, when the copy is not whole, and
  when a note no list had named was saved here: if its reader then loses it, the
  list looks as it did before, and would have left the note on the device.
  A note saved while the list was on its way counts too: "nothing changed" is then
  not an answer, and the list is asked for again within a minute (`stillStands`).
  A list longer than a page (10,000 entries) carries no mark.
- **A workspace with nothing to download is finished before the next one's list
  is asked for**, so all of them are never held at once.
- **Parts of the tree that did not change are the same objects** (`mirrorTree.ts`),
  so a small change does not make the sidebar look through every folder again.
- **Only a row that changed is written** (`mirrorRows.ts`): a walk that confirms
  a note is not a change to it, except once a day.
- **The parsed list is held** (`mirrorHeld.ts`), but only for a store that can
  say nothing else wrote to it. A browser's can be written by another tab, so it
  is read each time, as before. What is held is shared: `updateIndex` hands out a
  draft, and nothing may change the original.
- **The search's words are let go** two minutes after the last search.

**A store kept by the shell.** `packages/desktop-bridge/src/offlineStore.ts` is
what the desktop app in Rust offers the page: the notes' copy and a second copy
of unsent typing (`nativeCopy.ts`). A browser, a phone and the Electron app offer
none, and nothing about them changes.

**ASCII in `String.raw`.** One curly apostrophe left in a template makes a
browser hold the whole main script at two bytes a letter instead of one.
`asciiRawStrings.test.ts` fails on the next one.

Tests: `offlineMirrorHeld.test.ts`, `offlineMirrorSameList.test.ts` and
`offlineNativeCopy.test.ts`; each names what to break to see it fail.
