# A meeting is the note page with a little added

Decided by the owner on 2026-12-27, from an approved mock: "keep it using the
existing note page just with a little bit of additions", then "This is perfect,
go ahead and implement this end to end please".

This reverses three earlier decisions in [ui-surfaces](./ui-surfaces.md): that a
meeting opens only in the side panel (2026-09-19), that a computer has no page
listing meetings (2026-10-21), and that a phone's recording bar floats at the
foot of the screen.

## What it is

- **While it records, a meeting is a page that reads as a note**
  (`packages/meetings/screens/MeetingPage.tsx`): the title, one quiet line of facts
  (when, who), the person's own notes, the transcript folded right under them,
  and a small bar floating over the foot with the sound, the clock, Pause and End
  (`RecorderBar.tsx`). The bar stays above the phone's keyboard, so a meeting can
  be ended from the middle of a sentence. What scrolls under it leaves it room
  (`BAR_ROOM`, and `footRoom` in the editor), so no line is typed behind it in a
  browser or the Mac app. Its
  strip is as tall as the bar, because Android gives a view no touch outside its
  parent. On a phone it is `/meetings/<id>`; on a computer it is
  where a note would be, at `?meeting=<id>`, with the files still beside it.
- **Once its note is filed, the note is the page.** Nothing is drawn for a
  finished meeting that is not the file: the facts line is read from its front
  matter (`noteFacts`), and `## Transcript` is folded to one row by the editor
  (`features/console/files/transcript/`).
- **Resume is beside the facts under that note's title** (`NoteResume`, drawn by
  `PropertyChips`): "where is the resume state". It records into the same note and
  the clock carries on, in the same floating bar (`features/meetings/host/MeetingNoteFrame.tsx`). The
  frame is around every note, so starting to record never mounts the editor
  again and loses the caret.
- **A recording pill is at the top of every page but the meeting's own**
  (`RecordingPill.tsx`): "so you can see you are recording the meeting no matter
  where you are". It has the time and a word, and only the time over a note. A
  press goes back to the meeting. It has no End: ending is done where the notes
  are, or from the side panel's card.
- **The side panel is a list again**: the meeting recording now, today's, and the
  past ones, with "See all". Every row goes somewhere. The meeting next up has the
  one solid button, and Resume is on the row of the meeting it carries on.
- **Discard asks in a dialog**, the app's own, and says what goes.
- **The Mac's card is the same recorder** (`apps/desktop-tauri/app/src/meeting-panel.html`):
  one thing on the desktop at a time, the closed strip or the open card, with the
  same Pause and End. A side that is not being recorded is one line in the card
  with the button that fixes it.
- **Every meeting is in one table** (`AllMeetings.tsx`), newest first,
  narrowed by person and by words with the rule `list_meetings` uses
  (`packages/meetings/src/filter.js`). `?meeting=all` on a computer, `/meetings`
  on a phone, from a row under Pinned on Home.

## One recorder and one row (Dev2, 2026-12-29)

Dev2 found the meeting screens "extremely ugly", asked for "a floating bar" with
better buttons, and for only the app's own components to be used. So:

- The full-width row and its bare pause mark became the floating bar, with the
  shared buttons. The row an ended meeting had at the foot is gone; its length was
  already in the facts, and Resume moved up beside them.
- Every meeting in a list is the shared `ListRow`: today's, past ones, the phone's.
- The pill's dot became the same moving sound the bar has.

## What must not be simplified away

- **The folded transcript is only drawn folded.** The words stay in the Markdown,
  so they save, merge, search and export. Nothing folded away may be changed
  unseen: a match found in it, a comment on it and typing in it all open it, and
  a delete at its edge opens it in place of deleting a whole meeting. Held by
  `noteTranscript.test.ts`.
- **Only a note that says `type: meeting` is folded.** A phone's editor holds the
  note without its front matter, so the page tells it the length over the bridge
  (`{ type: "meeting" }`), and tells it again when the web view says it is ready.
  Without that the phone shows the whole transcript open. Held by
  `webviewBridge/meetingLength.test.ts`.
- **A page claims the meeting only while it has the focus** (`shownMeeting.ts`). A
  phone keeps the page under the one pushed over it, and a claim that outlived
  its turn on screen would leave a recording with nothing on screen saying so.
- **A live meeting is matched to a note by path and workspace together.** Two
  workspaces can hold the same path. Held by `meetingNoteFrame.test.ts`.
- **A list looks like a list while it is typed, and is saved as Markdown.** The
  field draws `•` and `☐` and turns a dash typed at the head of a line into a
  bullet; what it hands on is `- ` and `- [ ] ` (`screens/logic/lineMarks.ts`). Held by
  `apps/meetings/lineMarks.test.ts`.
- **A key press never loses the keyboard's place.** Pause gives way to Resume, End
  takes itself away and the page gives way to its note; the focus goes along each
  time (`PauseButton.tsx`, `features/meetings/page/keepsPlace.ts`). Held by
  `apps/meetings/keepsPlace.test.ts`.
- **One clock for everything that ticks at the same pace** (`useNow`), or the pill
  and the panel's card say two different seconds side by side.
- **One that did not land is a page, not a sentence.** A row in the panel or the
  table with no note opens the meeting's page, where the reason, Try again and
  Copy text are (`Outcome.tsx`, in the words of `landing.ts`).

`meetingRoute.test.ts` holds the addresses, `apps/meetings/words.test.ts` the rows,
`phoneShell/meetingsRow.test.ts` the way in on a phone, and
`meetingsScreens/` what the page may claim.
