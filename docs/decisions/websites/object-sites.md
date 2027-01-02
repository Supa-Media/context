# A site on its workspace object asks the object, never Convex's rows

Convex's copy of a workspace's tree and rules stopped on Dec 26 2026 for every workspace on its object. The site went on
reading it: a page made since had no row, so the scan skipped it without a word, Publish answered "nothing changed",
and its address said "Nothing here"; a page made private since still read as published wherever only those rows were
asked. So where the notes live in the object, which notes exist, their rules, front matter and versions, and which
folder does the website's job come from it (`lib/websites/siteNotes.ts`), and so does the lookup behind a read nobody
signed in asked for (`lib/noteIds/consoleLayer.ts`). An object that does not answer publishes nothing new and fails the
scan; the old rows never stand in for it. `websiteObjectPages.test.ts` fails if any of this is reversed.

One limit: the object leaves out the facts of a note with over 2,000 links or 32,000 characters of front matter, so a
page's link to such a note is dropped rather than guessed readable.

## The site itself is being moved into the workspace's object (SUPA-93, Jan 2, 2027)

Part of taking everything but the account out of Convex. The object holds whether the site is on, the pages it publishes
and its last five versions with their words (`workspaceStore/siteRows.js`), and answers an address in one call
(`sitePage.js`). **Nothing asks it yet:** until the switch, the site everybody sees is still the one above.

- **Nothing is pending.** Each ask compares a mark of the published pages' notes, their folder and the rules with the
  last one worked out from, and where it moved, applies what narrowed before it answers (`siteScan.js`). There is no
  sweep and no generation, and no answer shows a page somebody withdrew.
- **The revision moves with the notes a page links to**, not only with the site's own: one that anyone with a link could
  open and now can't is off the pages that named it, and every kept copy of them is out of date.
- **A note that can't be read says nothing** about whether it is still published: its page is `incomplete`, and nothing
  is taken down for it, nor the notes its folder brought in.
- **Only the published pages are read again**, never the whole folder, so a folder grown past the site's limits stops a
  Publish and cannot stop a page from being taken down.
- **Words are kept by their own hash.** Five versions of an unchanged page are one copy. A page held back or encrypted
  loses its copies from every version at the next ask; a deleted one keeps them to go back to, as before.
- **A page of the site's own keeps the address it was published at** until the next Publish: another page's unpublished
  edit used to turn a layout nobody named any more into a page, and took it off the site.
- **The rules are shared, not copied**: which notes are pages, what leaves at once and where links go are plain
  functions in `packages/website`, which the gateway and Convex both import. They name their files with `.ts`, so the
  scripts that load the gateway with Node alone can read them.

`siteStore.test.mjs` holds what the object does; `scripts/sdk-guard.mjs` is one of the scripts that fail on the last.
