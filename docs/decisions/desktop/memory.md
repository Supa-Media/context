# What the Rust app holds in memory

Nearly all of it is the page. The app itself is about 50 MB; WebKit's page
process, drawing the same console Electron draws, was 340 MB or more.

## Measured

Dev's Mac (M2 Pro, 16 GB), signed in, about 13,000 notes among 29,000 files in
eight workspaces, 24 December 2026. One run each, so read small differences as
nothing.

| | Rust | Electron 0.2.4 |
|---|---|---|
| Window closed, 90 s later | 47 MB | 446 MB |
| Window in front, 1 minute | 408 MB | 440 MB |
| Window in front, 6 minutes | 435 MB | 493 MB |
| Highest while in front | 669 MB | 651 MB |
| Highest during the first full download | 624 MB | not measured |

Before this work the Rust app reached 1,461 MB during the first download and
stayed near 1,040. Electron's window was hidden by a command rather than its red
button; its own close hides the window too.

A page in a hidden or covered window sleeps and its memory stops moving, so a
figure counts only with the window in front.

## The page goes when the window has been closed for a minute

Closing the window hides it. After 60 s `app/src/rest.rs` ends the page, and the
app stays in the menu bar. Opening it again builds the page from the kept copy,
at the address, size and place it had: the window was back in 0.3 s and the
console drawn in 1.1 s.

It waits while a meeting is recording, while a sign-in is half done, and until
the console has come up.

- **The page's process has to be ended.** Closing the view alone left it there
  with 92 MB. Ending it uses private WebKit calls, each asked for before it is
  used; where one is missing, the process stays and nothing else changes.
- **What the page did in the background stops with it:** downloading notes and
  live updates. Sending what was typed has had the minute; what could not be
  sent is on this disk.
- **It looks in every half hour.** The menu bar's meetings, and the question
  before each, come from the page, one day at a time. Without this a window
  closed yesterday would mean no question today. The page is built again unseen,
  stays half a minute after it is up, and goes. A meeting added or moved while
  the window is closed can be up to half an hour late.

Reversing this costs about 380 MB whenever the window is closed. The desktop
speed bench's window-closed job (`bench/window-closed.mjs`) fails if the page's
process survives.

## One list of the notes, not many

The growth with the window open was throwaway objects, not note text. WebKit
keeps much of the room they pass through.

- **The parsed list is held once** (`mirrorHeld.ts`) for a store only this page
  writes, checked against the store's own count of changes, and only changed
  rows are written back. Every question used to parse several megabytes again.
- **The tree is reused by identity** (`mirrorTree.ts`), so a small change does
  not rebuild it or make the sidebar look through every folder again.
- **An unchanged list is put down unread** (`mirrorListing.ts` `markToAsk`). The
  five minute check used to unpack every workspace's whole list. An answer with
  the same SHA-256 as the last is the same list. Once an hour it is read all the
  same, and always when a download choice changed or the copy is not whole.

What is handed out is shared, so nothing may change it: `updateIndex` hands out
a draft. `offlineMirrorHeld.test.ts` and `offlineMirrorSameList.test.ts` hold
these rules.

## What is left with the window open

Not fixed, 24 December 2026, all from single runs on the same Mac.

- **About 360 MB is in use.** With WebKit told to collect once a minute, the app
  fell back to 343 to 360 MB each time, some 280 of it the page. Everything above that is
  leftovers, up to 210 MB in a minute. Collecting more often cannot go lower.
- **The jumps are whole file lists.** A pass follows each change in a workspace,
  at most once a minute, and the gateway's walk has no change log to answer
  from. So one changed note in a workspace of 16,000 files loads and compares
  all of them. The next step is to compare the list in Rust, against the rows it
  already stores, and hand the page only what changed.
- An unchanged list is put down unread, but a busy workspace's never is the
  same, and one longer than a page (10,000 entries) carries no mark. The newest
  build was no better for it: 474 MB after six minutes and 930 MB at the highest,
  while the Mac was in use.
