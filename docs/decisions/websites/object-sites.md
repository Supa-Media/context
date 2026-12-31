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
