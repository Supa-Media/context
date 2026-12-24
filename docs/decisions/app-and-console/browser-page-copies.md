# The browser's copy of opened pages

## A browser tab shows the project, bot and folder pages it opened before, on the same terms (2026-12-24)

The owner's yes of 2026-12-22 covered pages as well as notes; on 2026-12-23 the owner asked for it to go to everyone
with no staff-only step. `app.browser-copy` is now on by default for notes and pages, and is the off switch for both.

- **What is kept** (`offline/pageCopies.ts`): one record per page somebody *opened*, never one read ahead: its notes'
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
  Sign-out, leaving a workspace and a membership that ended clear them too, verified by re-listing (`forget.ts`).
- Reversing it: `pageBrowserCopy.test.ts` and `offlineMirrorForget.test.ts` fail.
