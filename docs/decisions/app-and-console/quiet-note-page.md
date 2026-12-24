# App and console: the quiet note page

## The note page is one column, one line of details and one bar (2026-12-22)

**Decided by the owner, 2026-12-22**, on the approved mocks: the note editor
looked like parts put together, and the owner asked for a page that feels
finished, from the UI guide's own principles. "Quiet" was picked from the
designs shown and approved to build. The rules, part by part, are in the
[UI guide, section 12](../../design/ui-guide/12-writing-notes.md).

- **The column is 640px, not a multiple of the type** (`noteColumnWidth` in
  `features/app/frame.ts`). A folder's page keeps a wider one (800), because it
  holds lists, not prose. This narrows the 50em of the guide's first version.
- **Spacing belongs to the line, decided in one place**
  (`livePreview/rhythm.ts`). Each block used to bring its own margin, so two
  neighbours added up or cancelled. Block widgets carry padding, never margins:
  CodeMirror does not measure a margin, and the caret drifts by its height.
- **The details line replaces the chips and the Properties card at rest**
  (`noteEditor/chips/`). Three values, then a count; the count opens every
  property as rows, where any can be typed. This reverses the faint chip per
  property, and with it the rule that only a note in Projects is offered them by
  name: one quiet "Add a property" names none.
- **One bar over a note.** Desktop: `NoteBar`. Phone: `PhoneNoteBar`, and
  nothing at the foot. What left the bar (reading, copy text, comment
  subscription, New note) is a row in •••, which is the same menu on both.
  `‹ ›` stay at the head of the path, where the owner put them.
- **The bar speaks only when there is something to know** (`noteSays.ts`). A
  phone printed "Saved" at the foot of every note; now the foot appears only for
  a state that needs somebody (a failed or queued save), and offline is a word
  in the bar.
- **The line telling a member that a list is filtered** can be answered on a
  phone's note. It stays, with nothing to press, on Folders and each folder's
  page, where the shorter list is.
- **While somebody types, the rest of the window fades** (`design/typingDim`).
  One attribute on `<html>`, so nothing renders on a keystroke. It listens to
  the DOM's `input` event, not the editor's changes: a collaborator's words and
  Tex's are changes too, and neither is this person typing.

What a "simplification" would cost: a bar that always says something is one
nobody reads when it says "Offline"; a dim that follows editor changes fades
the window of somebody only watching. `noteSays.test.ts`, `typingDim.test.ts`,
`notePropertyChips.test.ts`, `noteChrome/phoneNoteBar.test.ts`,
`livePreview/rhythm.test.ts` and `e2e/webkit/notePage.spec.ts` fail if these are
undone.
