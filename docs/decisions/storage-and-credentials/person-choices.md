# A person's small choices live in their own object

2027-01-02, SUPA-93 ("nothing except sign-in reads or writes Convex"). Light or Dark and the last What's new a person
read each had a table in the control plane, and every opening of the app asked it about both. They are now in the object
of the person's own workspace (`apps/mcp/src/workspaceStore/personChoices.js`), read and written over the access socket
the app already holds (`useAccountChoice.ts`).

- **One copy.** The app carries each choice over once: the object leaves out a choice it has never heard of, the app
  reads that one from the control plane and hands it over, and a carry never lands over a choice already there. After
  that nothing about it asks the control plane. "The person never chose" is carried too, or it would be asked for ever.
- **No falling back.** Until the object answers, the device's own copy stands. Reading the old table instead would
  bring back a choice the person has changed since.
- **Changes wait.** A Light or Dark pick is marked pending on the device and sent when the object next answers.
- **Only the person's own.** The topic and its writes refuse any reader but the one the object is pinned to, and each
  choice keeps its named fields only.
- **They go with the account**, in the same call that ends its phones and Tex sessions, and nothing comes back after.

**An app from before this still writes the old tables.** A Light or Dark picked there is sent up when that device
updates, because its copy is the newer one. So these wait until the next app release closes those doors:

- **The Feedback switches.** Somebody who turns crash reports or recordings off on an old app must be heard everywhere
  at once, and one who turns them off on a new app must be heard by the old one.
- **Spelling and added words.** A word added on an old app would be lost when it updates.

Also left out: which calendars offer Join, and the answer about cloud transcription, because the control plane itself
reads them. They move with the calendar and with meetings.

Tests: `apps/mcp/test/personChoices.test.mjs`, `apps/mobile/__tests__/useAccountChoice.test.ts`,
`apps/mobile/__tests__/appearanceChoice.test.ts`.
