# The Areas app in the console

What steps app-8 and app-9 build. The pages in `packages/areas/screens/app/` know nothing of notes; these files read the notes and hand the pages what they draw. All are in `apps/mobile/features/console/files/folderPage/areas/app/`.

| File | What it is |
|---|---|
| `areasModel.ts` | Everything worked out from notes, with no React in it (step app-8) |
| `useCheckIns.ts` | Reads every check-in's note and answers (app-9) |
| `drawings.tsx` | The ring, the tape, the pencil line and the face (app-9) |
| `AreasAppPage.tsx` | Picks the page and wires every press (app-9) |
| `AreasAppSlot.tsx` | `useAreasAppSlot`: the app where a note would be, or null (app-9) |

`folderPage/AreasPage.tsx` hands `useAreasAppSlot` on, and `noAreasPage.tsx` has one that always answers null. Nothing outside `areas/` may import `areas/app/` in any other way, and `areas/` may not import Organization.

## areasModel.ts

`ReadCheckIn` is `{ checkIn, aboutPath, text, answers }`; a `Problem` is `{ problem: string }`, a sentence to show.

| Function | Answers |
|---|---|
| `flatSeats(tree)` | Every area in the tree below its top, nested ones too, each once |
| `dayWords(at, now, timeZone?)` | `Today`, `Yesterday`, `tomorrow`, the weekday when fewer than 7 days away either side, else `Dec 7`. Days are counted on the calendar of that time zone, never as 24 hours |
| `checkInSources(sources)` | The data sources whose note says `source: check-in` |
| `readCheckIn(source, text, sheet)` | The first form block of `text` (`parseFormBlocks`) through `checkInOf`, then the sheet's rows (`parseResponsesFile`) through `answersOf`. No sheet means no answers yet. Null for a note that isn't a check-in |
| `appAreas({ seats, notes, readingOf, checkIns, now })` | What the pages draw, below |
| `saidAbout(area, checkIns)` | Every answer about it, newest first |
| `flowItems(checkIns, areas, me, now)` | One item for each area the reader still has to answer (`isAsked`, `stillToAnswer`), with `from`: the check-in it belongs to. An area that isn't there any more gives none |
| `isAskedAnything(checkIns, me)` | Whether any running check-in asks the reader |
| `nextWords(checkIns, me, now)` | When the soonest of those asks again, as `dayWords` in its own time zone; "" for none |
| `quickCheckIn(area, checkIns, me)` | The check-in the box at an area's foot answers: it asks the reader, is about this area, has `standing`, and requires nothing else. Else null |
| `quickValues(checkIn, area, standing, words)` | The values for it: the words go to the first `text` or `line` question. Words with no question to keep them in is a `Problem`, never thrown away in silence |
| `valuesOf(checkIn, area, values)` | The form's `{ field, value }` list. `area` goes first, and only when the check-in is about more than one |
| `newArea(root, name, good, seats, notes)` | `{ target, changes }` for the new area's `about.md`, or a `Problem`. The folder's name is `cardSlug` |
| `newCheckIn({ dataFolder, area, me, timeZone, taken })` | `{ path, text }` of a whole new check-in note: weekly, Monday at 9:00 AM, asking `me`, about this area. Its two questions are How’s it going? and What’s happening?. Write the form with `renderFormBlock`; quote a title, a handle and a path; a form's id has at most 40 characters |
| `withQuestion(text, question)` | The note with one more line at the end of its form's fields, and not one other line changed, or a `Problem`. Make the line with `renderFormBlock`, then read the result back and refuse it unless it has exactly one more field. The column's name comes from the words; where that name is taken, reserved, secret, `area`, `standing` or not a name at all, use `question`, then `question_2` |
| `addedEdit(seat, name, target)` | The seat's edit with one more metric behind the main one, or a new goal where it has that metric |
| `introOf(text)` | The note's own words: after its front matter and title, before its first fence |

`appAreas`, for each seat:
- **Number.** `headlineOf` gives the value and the goal's words. Only a reading whose status is `ok` counts. A goal that is only proposed judges nothing, draws no goal line and has no aim.
- **Standing.** Judge each point with `verdictOf` (the point's own shown value, the goal, the reading's start, now) and hand the list to `standingOf` with the check-ins.
- **Line.** Needs two values. Its `limit` is the goal. A point's day that is one of the last seven is said as `dayWords` says it, so a face finds its day.
- **Part.** `alongOf`, never under .1; .55 when there is no number to go by.
- **Weeks.** From the first running check-in about the area: eight rounds back with `roundAt`, Slipping if anybody said so in that round, else Good if anybody did, else null. Leave out the empty rounds before the first answer.

## Where it opens

`useAreasAppSlot(compact, { host, listings, selected, onSelect, submit })` draws the app when **all** of these are true, and otherwise answers null, so the page that was there before is drawn:
- `useRebuiltAreas()` is true (staff only, and it stays so) and `useAreasOn()` is exactly `true`;
- there is a host (a visitor has none);
- `selected` is the Areas folder (`areasFolderNow()`), or a folder under it that is an area. A note, a plain folder inside an area and any other folder are not.

It reads the notes with `useFolderNotes`, and passes no host while it is closed, so nothing is read. A failed read answers null. Until the notes have settled it draws an empty page (`areas-app-loading`).

## What each press does

- An area, All areas and Back: `onSelect(folder)`, so the address, the browser's back and a shared link all work. Opening another folder closes whatever was open on the last one.
- Check in, Add an area and a check-in's note are drawn in the same place and kept in state. Check in is there only for somebody a running check-in asks. The items are fixed when it opens.
- An answer: `submit({ formId, values }, aboutPath)`, then the check-ins are read again.
- Edit, and who, about and Open as text on a check-in: `onSelect` of that `about.md`.
- Add a number: `RebuiltPicker`, as `AreasView` hands it, with no metric picked and no goal; it saves `seatChanges(addedEdit(...))`.
- Add a check-in: `host.tasks.io.create`, then opens the note it made. A failure is said with `host.tasks.say`.
- How often and Pause: `host.source.setProperties` on the check-in's note (`whenChanges`; `paused` is `"true"` or null).
- Add a question: `host.tasks.io.edit`, new: it reads the note with its version, changes the text and writes it back with that version, so a save in between is refused and never lost.
- New area: the page's own `chooseMany` with `creates` true.
- Each is null, so not drawn, for somebody who can't do it: `canEdit` is false for a reader, who can still answer.
- With no area yet, a writer sees the first visit's page. Its way out, with nothing made, is `onSelect("")`.

`submitForm(submission, at?)` in `files/browser/contract.ts` and `fileBrowser/useWritesAndImages.ts` gets the second argument: the form's own note, for a page that answers without opening it. Without it nothing changes.

Not part of this: sending a check-in to people on a schedule, looking up who holds a position, telling anybody that an area slipped, moving routines. Leave them out.
