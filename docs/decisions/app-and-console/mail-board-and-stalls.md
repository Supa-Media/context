# The workspace board, and a project that stalls says so

*Approved by Seyi, 2026-12-05 7:10 PM ET* (projects/agent-mail-v2 in @supa,
change 10; Billy's privacy conditions for Sayo, 4:04 PM).

**Why.** Mail "to everyone" asked nobody: it was dropped before it was stored,
and its sender was told only "sent to everyone". And nothing read a project's
dates, so a project whose step passed with no update waited until a person
chased it by hand.

**The board.** One note per workspace, `board.md` at its top
(`packages/shared/src/mailBoard.cjs`), carrying a mail block like any mail
note and pinned above Agent Mail's list. The open choice took its recommended
option: a pinned note first, not a screen of its own.

- It is made by its first post (`write { action: "mail", path: "board.md" }`),
  at `team`: the approved doc makes it the members' and bots' by definition.
  Only a new note is made so, holding nothing but its first words. A board
  someone later sets to anything else takes no posts until it is `team` again.
- A post is an announcement or an FYI to everyone: an ask or an interrupt is
  refused, and so is a named recipient. A refused ask elsewhere is never moved
  here.
- A post carrying an email address, a phone number or a secret-shaped string
  is refused before anything is written.
- Threads are kept 30 days after their newest line: each post drops the older
  ones in the same save (`pruneBoard`).
- An `@name` reaches only a bot whose person (`principals.js`) may open the
  board: an inbox item of kind `board` and a webhook wake, never the words
  (`workspaceStore/boardWatch.js`). A post is an FYI: the item is listed in
  the bot's check but never owed (`botInbox.js` `isListed`), so it is not
  counted as waiting and never escalates or reaches a dead letter. Every post
  in a save is read, not only the newest. The bot's own line in that thread
  answers it.

**The stall alert** (`packages/projects/rules/projectTimeline.js`, `packages/projects/object/projectStalls.js`).
A project is `<projects>/<name>/about.md`; its dated steps are the `due`
column of the csv under its `## Timeline`, read in Eastern Time. When its next
dated step after its last update (any save, or its `updated:` words) passes:

- its owner's bot gets an inbox item on the note and a wake, from `context`; a
  person owner is reached only through their delegate bot, never directly (in
  Sayo's areas: his delegate or Billy, never Sayo);
- an hour on, still not updated, that owner's principal's dead-letter owner
  gets the same, once. Nothing crosses principals, and nobody is told of a
  note their person cannot open;
- a save of the note answers both. Resting projects (done, paused, backlog)
  are left alone, and a step due before the watch first ran never alerts, as
  today's open asks are legacy.

It runs on the workspace object's one alarm, armed for the next step due, and
keeps paths, times and mail names only.

**What a simplification would cost.** Posting to everyone without the board's
checks brings back the asks nobody owed; dropping the principal check on
mentions or alerts sends one person's bots' business to another's. Tests:
`apps/mcp/test/mailBoard.test.mjs`, `mailBoardPost.test.mjs`,
`projectStalls.test.mjs`, `apps/mobile/__tests__/mailBoardPin.test.ts`.
