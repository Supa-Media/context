# The browser's copy of opened pages

## A browser tab shows the project, bot and folder pages it opened before, on the same terms (2026-12-24)

The owner's yes of 2026-12-22 covered pages as well as notes; on 2026-12-23 the owner asked for it to go to everyone
with no staff-only step. `app.browser-copy` is now on by default for notes and pages, and is the off switch for both.

- **What is kept** (`offline/pageCopiesKept.ts`): one record per page somebody *opened*, never one read ahead: its notes'
  front matter, its about note's words, its lifecycle sheets and its rows. Filed by workspace and clearance, at most 40
  pages, 1.5 MB each, 30 days. In an IndexedDB database of its own, because `localStorage` is what the queue of unsent
  edits depends on. The apps keep a mirror and none of these.
- **Read-only** (`folderPage/savedPage.ts`): until the server has answered for the notes, the about's words and the
  listing, the page is handed a host with every write taken off it (`readOnlyHost`), so a new control is read-only by
  having nothing to call rather than by remembering to check. An unfinished or partial answer does not count as current.
- **The project index's lifecycles** (SUPA-310) are kept with the page and drawn until the index answers. They are never
  taken as the answer (`indexedLifecycles.ts` `savedIndexedAt`), so each is still read, and a refusal drops them too.
- **Labeled**: the first failed read says "Cached copy. Read-only until it refreshes." with Try again. Nothing marks the
  copy before that, as with a note.
- **A refusal drops every page kept for the workspace**, since a page above the refused folder holds the same notes.
  The drop is in the read itself (`pageCacheForget.ts` `orForget`), so it holds when the reader has already left the page: the
  first version did it in the page, and a refusal landing after somebody moved on left the copy to be drawn again.
  Sign-out, switching to another account, leaving a workspace and a membership that ended clear them too, verified by
  re-listing (`forget.ts`). While a clear that failed is still owed (`savedCopies.ts`), none is shown or added to.
- **A whole answer with no notes in it is treated the same for that folder** (`pageCacheForget.ts` `forgetEmptied`): it is
  what a member is told of a folder made owners-only, never a refusal. Every copy naming something in the folder goes, a
  page above it included. A folder somebody emptied looks the same and loses its copies too, which costs one slower
  open. An answer that is not whole clears nothing.
- **Sign-out holds for every tab.** The epoch that drops late writes is one tab's memory, and a second tab saves a page
  about two seconds after opening it. So the store carries a mark (`pageCopies.ts` `SESSION`, a random word) that a
  sign-out replaces before it removes anything, and a save is written only while the mark is the one its page was
  opened under, checked in the write's own transaction. A tab that finds itself signed out drops what it holds and
  clears again (`useForgetPagesSignedOut.ts`), for pages read while the sign-out was still on its way to the server.
- **Forgetting is in the first load; keeping and drawing are not.** `pageCopies.ts` and `pageCacheForget.ts` load at once, so
  a sign-out or a refusal never waits for a download. What keeps, finds and draws a copy (`pageCopiesKept.ts`,
  `pageParts.ts`, `savedPage.ts`) and the project index (`indexedLifecycles.ts`) come with the folder page
  (`workspaceViews.ts`). Imported from the page cache, they put the first load over its budget (2026-12-24).
- Reversing it: `pageBrowserCopy.test.ts`, `pageCopiesLeftBehind.test.ts` and `offlineMirrorForget.test.ts` fail.
