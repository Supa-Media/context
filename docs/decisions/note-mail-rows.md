# Agent Mail's rows: one per message and thread, written from the note (2026-12-22)

Decided by the owner, 2026-12-22 (SUPA-292), on storing mail: "shouldnt it just be a row per message, and then have a
thread id, attached note id, and other things that help with quick sorting". Approved to build the same day.

## What was wrong

Mail is a block at the end of a note, and that stays. But every list of it was worked out again on each read: the
mail page read up to 500 mail notes' summaries, threads were derived from a whole note each time, a bot could not open
one thread without the whole note, and the page asked again every two minutes. A busy workspace held about 840 mail
notes and gained about 240 threads a day; the largest chat was over 500 KB.

## The decision

- **The note is the record.** Mail is written only through `write action mail`, as before. Nothing writes a row
  directly, and the rows can always be rebuilt from the notes.
- **Rows beside the notes**, in the workspace's own object (`apps/mcp/src/workspaceStore/mailRows/schema.js`): one per
  message, one per thread, one per note and side for listing chats, the words for search, and what each person last
  saw. They are written in the same step as the note's bytes (`texObjects` `onPut`), so they commit with it.
- **Every read is a page.** At most 50 items and a `next`. A note the reader may not see is dropped before anything is
  counted or a cursor is made, so no count can hint that it exists.
- **A live update never carries words.** It says which thread changed; the page asks for it through a read, where
  access is checked.
- **People and bots use the same reads and the same actions.**

## The parts, and the only places they meet

`workspaceStore/mailRows/`: `writer.js` (rows from the note, the fill and the repair), `reads.js` (the five reads and
the ask counts), `live.js` and `seen.js` (the socket and what a person last saw), joined in `index.js`. They call each
other only through `seams.js` (`changed`, `visibleNotes`) and `reads.js` `askCounts`. `seed.js` fills the rows with
made-up mail at ten times today's size, which every part tests and times against. This repository is public: no real
mail is ever a fixture.

## Two switches, both off to begin with

- `CONTEXT_MAIL_ROWS = "on"` on the gateway keeps the rows and serves from them (`switch.js`). Off, no table is made
  and mail is exactly as it was.
- The feature flag `mail.agent-mail-app` opens the new page for the people named on it.

## What a simplification would cost

- Writing rows anywhere but from the note makes two records that can disagree; the repair compares rows with notes and
  would have nothing to trust.
- Counting before filtering by access leaks that a hidden conversation exists.
- Putting words in a live frame moves the access check from one read to every socket.

Held by `apps/mcp/test/mailRowsBase.test.mjs` and each part's own tests.
