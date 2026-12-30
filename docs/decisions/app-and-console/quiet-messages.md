# The app fixes it first, and says little

Decided by Dev2, 2026-12-30, about "Some of what you typed in … could not be saved.", a brown line with a Dismiss above
the note: "i hate the look of these popups why are they here", and of the same warning redrawn, "this looks ugly too".

- **Nothing is drawn above a note to say something went wrong.** A message about a file is one quiet line at the foot of
  the page (`console/files/quietLines.ts`, drawn by `design/components/Toast.tsx`), for eight seconds that count only
  while the window can be seen. One line at a time, the newest, except what the server says of a change, which stands beside it.
- **A save that failed after its note was left is the app's to fix.** The words are kept on the device, marked `unsent`,
  and saved again on their own (`fileBrowser/useUnsavedWords.ts`), across a reload, and wherever
  this person renames, moves or archives the note to. Each try is checked against the version the words were typed on,
  so it never writes over somebody else's newer words.
- **So is a move into another workspace that stopped partway** (`fileBrowser/useUnfinishedMoves.ts`). Taking it up again
  carries on where it stopped, as whoever takes it up: only the person who started it has that done for them, and never one
  that stopped because the access it was started with is gone.
- **A note somebody else moved is not followed.** A note has one draft on a device, and every way of following it that was
  tried could put two sets of words in one place and lose one (four review rounds, 2026-12-30). Its words stay
  under the old name, the person is asked at once, and **Open note** opens it where it is now with them.
  Not handled yet: the person renames or deletes the folder it was in before dealing with that line. The words stay on
  the device, but nothing leads to them.
- **The person is asked only when that isn't working**, after three quiet tries, or at once when trying again can't help
  because somebody else changed or moved the note. That line stays until it is dealt with, and pressing it is not enough:
  "Unsaved words in …" with **Open note**, or "Couldn't finish moving …" with **Try again**.
- **A folder list that did not refresh is not news.** The change worked, and the list is read again anyway. Opening a
  folder that can't be read still says so.
- **No storage is the page itself**, "No storage connected" with **Connect storage**, not a line over an empty one.
- **A note does not go to the trash while its last words can't be saved into it**, because Restore would bring back a
  note without them.

What a "simplification" costs: a failed save that only tells the person hands them a fault they can't fix, and one that
says nothing at all loses their words without a trace.

Tests: `unsavedWords.test.ts`, `unfinishedMoves.test.ts`, `contextMoveNotice.test.ts`, `browseNoticeActions.test.ts`,
`undoLineToast.test.ts`.
