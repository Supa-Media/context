# App and console — typing by hand

### Typing by hand is held to what the page draws (2026-12-30)

Bullets, checkboxes and numbers are drawn, never shown as their Markdown, so a
key has to act on the thing somebody sees. `files/writing/writingKeys.ts` is
the one place that decides it, ahead of the Markdown package's own keys:

- **Enter on an empty item leaves it**, one level at a time, and never makes a
  list loose. Leaving a quote or a callout takes one Enter on an empty line.
- **The caret stays in the words.** Home, a click or an arrow stops after the
  marker, and Backspace there steps the item out, then makes it plain text.
- **An item moves with what is inside it**, and numbers close up after any
  edit. A list written `1. 1. 1.` is left as it is.
- **A list or quote button acts on every line picked**, not only the one with
  the caret. This reverses the earlier rule; headings stay one line.
- **A line at the margin under a list has left the list.** CommonMark would
  carry it on inside the last item, so whatever was typed after a list was
  drawn in it. `listUnderTextGrammar.ts` ends the list there, as the share page
  already did, and `public/note-reader-text.js` agrees. A wrapped line with any
  indent of its own still belongs to its item, and no note is rewritten.

`writingKeys.test.ts` holds each of these, and `noteReaderRhythm.test.ts` holds
the page's quick copy to the editor.

Bold, links and the rest are hidden marks, so the same goes for them while Show
Markdown is off:

- **An edit takes the letters on screen** (`writing/keepStyles.ts`). A mark goes
  only with all of its words. Where what is left would not read as Markdown, the
  formatting the edit touched is written again from its letters, and the rest of
  the paragraph keeps the marks it has. Deleted as characters, three selections
  in four that crossed formatting left stray stars.
- **Bold, `**` and `==` round any selection do what was asked or nothing**
  (`markerToggle.ts`, `writing/inlineStyles.ts`), a paragraph or a table at a time
  included. The result is read back before it is written.
- **The caret at the end of a link is outside it**, and an arrow never stops on
  a mark (`writing/caretPlace.ts`). At the end of a bold word somebody came back
  to, a letter is bold and a space is not.
- **`[[` closes itself**, and `]`, Enter and Tab go past the end
  (`writing/linkTyping.ts`). A list of notes that is open takes Enter and Tab first.
- **`/` at the start of a line's words offers what the line can be**
  (`writing/slashMenu.ts`), as the empty note has always said. What the line
  already is is left out. It is the editor's one list, drawn as the app's menu
  (`completionList.ts`), and so are notes, emoji and forms.
- **Enter inside bold words or a link leaves both halves what they were**, and
  is one step to undo with whatever it replaced. Pasted lines sit between two such
  halves (`writing/closeStyles.ts`).

`writingMarks.test.ts` holds each, and `writingSessions.test.ts` writes at random
by a fixed seed and checks the words and the caret after every edit. Break any of
these and it fails within a few hundred edits.
