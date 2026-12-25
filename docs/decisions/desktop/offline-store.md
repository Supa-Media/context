# The Rust app keeps the offline copy in a file of its own

_Part of [the desktop shell](../desktop.md)._

The Rust app gives the page a store on disk: `window.desktop.offlineStore`,
over `apps/desktop-tauri/crates/offline-store`. The page still owns the rules.
It decides what is downloaded, what a clearance may read, and how a conflict is
merged. The app stores strings. (Claude, for Dev, 2026-12-24.)

Nothing watches a folder, and there is no folder of notes to watch: nothing
written from outside the app is picked up
([storage-and-credentials](../storage-and-credentials.md)).

### Unsent typing has two copies, and neither is trusted alone

`localStorage` stays the store the page reads, as in a browser. WebKit writes it
to disk a moment after the write returns, so a crash can take the last
keystrokes. Each write to a key that is the only copy of something also goes to
the app, which answers once it is on disk. A launch compares the two and puts
back whichever side is behind.

When the page cannot tell which side is newer it keeps the words. An edit sent
twice ends in a merge, and a dropped one is lost work. Moving the queue out of
`localStorage` was tried first and dropped: every read would wait for the app,
and the Electron app could no longer open the same data.

Held by `offlineNativeCopy.test.ts`, which stops the app at 300 points in a
sequence of writes and checks that no words are missing.

### Two databases, because one may be deleted and the other may not

`notes.db` is a copy of what the server has. If it will not open, it is deleted
and downloaded again. `queue.db` can hold the only copy of somebody's words, so
a damaged one is set aside, never deleted, and every row that can still be read
is carried into the new one. One database for both would make a damaged cache
cost somebody their edits.

### The member is optional, and the bridge version did not move

`offlineStore` is absent in the Electron app and when the store will not open.
`offlineStoreOf` answers `null` unless every method is there, and the page then
uses the browser's storage as it does today. A half-present store is never used.
`tests/call.rs` reads the page's list of methods and fails when Rust does not
answer one.

The channel is in the app's own list and not in `contract.ts`, for the same
reason as the spelling check. An error on it is one fixed sentence: what the
page sent is not repeated, because it can be note text.
