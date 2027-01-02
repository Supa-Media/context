# A person's small choices live in their own object

2027-01-02, SUPA-93 ("nothing except sign-in reads or writes Convex"). Light or Dark, the Feedback switches, the
editor's spelling settings with the person's added words, and the last What's new they read each had a table in the
control plane, and every opening of the app asked it about all four. They are now in the object of the person's own
workspace (`apps/mcp/src/workspaceStore/personChoices.js`), read and written over the access socket the app already
holds (`useAccountChoice.ts`).

- **One copy.** The app carries each choice over once: the object leaves out a choice it has never heard of, the app
  reads that one from the control plane and hands it over, and a carry never lands over a choice already there. After
  that nothing about it asks the control plane. "The person never chose" is carried too, or it would be asked for ever.
- **No falling back.** Until the object answers, the device's own copy stands. Reading the old table instead would
  bring back a choice the person has changed since.
- **Changes wait.** A Light or Dark or Feedback change is marked pending on the device and sent when the account's copy
  next arrives. Spelling changes wait in memory, in order, and go before the account's copy is taken.
- **Only the person's own.** The topic and its writes refuse any reader but the one the object is pinned to. Each
  choice keeps its named fields only, and a word must look like one word, so this can't become a store for text.
- **They go with the account**, in the same call that ends its phones and Tex sessions.

An app from before this still writes the old tables, and what it changes there stays there. Those doors close with the
next app release. Left out: which calendars offer Join, and the answer about cloud transcription, because the control
plane itself reads them. They move with the calendar and with meetings.

Tests: `apps/mcp/test/personChoices.test.mjs`, `apps/mobile/__tests__/useAccountChoice.test.ts`.
