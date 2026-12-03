# App and console: a CSV embedded in a note

## An embedded CSV is its first rows, and a private one is a gap (2026-12-03)

A note can hold a table as a CSV it embeds, `![[data/x.csv]]` on a line of its
own, rather than as a long Markdown table. Part of the doc-collaboration spec,
"Tables that look right".

- **In the app's editor the line is drawn as the table's first 20 rows**
  (`apps/mobile/features/console/files/csvEmbed/`), drawn as the
  doc-collaboration ui-spec draws the sheet grid read-only: type glyphs in
  the header, 34px rows, figures right-aligned, the last row faded when cut,
  and one caption under the frame (`data/x.csv · showing 20 of N rows`, and
  `Open full table ↗`, which opens the file in the sheet view). Never every row inline. The rows
  never wrap, so the box is exactly as tall as its row count and holds that
  height before the file arrives: the note under it does not jump. At 390px
  the table scrolls sideways inside its own box, never the page, with the
  first column pinned. The caret on the line gives the Markdown back, as a
  `list` fence does. The file is read through the list host's `readBody`, the
  same source a folder page reads a note's body from, at the viewer's
  clearance; the iOS editor asks its host with `sheet-load`, answered only
  for a `.csv` path. A surface with no such reader leaves the embed as text.
- **A missing or renamed file is a named gap**, "Embed not found:
  data/x.csv", never an empty box.
- **`read_note` describes each embedded CSV in its header**, never the body
  (the body stays byte-identical to the file, for `drawingEmbedLine`'s
  reason): the path, its row count, its header and its first 20 rows
  (`apps/mcp/src/notes/tableEmbeds.js`). **An embed the reader may not open,
  or that is not there, is named in the same words** (`embed not read:
  data/x.csv`) at the same cost, and none of its cells is quoted: a team note
  embedding a private CSV does not hand a team reader its rows. Reading the
  CSV itself is unchanged. At most five embeds are read per note; the rest
  are named as gaps.
- **Which file a target names, and the rows shown, are one shared module**
  (`packages/shared/src/csvEmbeds.cjs`), so an agent and a person are told
  the same file and the same rows. `data/x.csv` is rooted at the workspace,
  `./x.csv` and `../x.csv` are relative to the note, a bare `x.csv` is looked
  for beside the note, and a target that climbs out of the workspace names
  nothing.
- **A Markdown table over 10 rows gets a tip in the app's editor**,
  `<N> rows. Move this to a CSV and embed it.` in the hint blue with a ×
  that hides it for that table this session, for a person who can edit the
  note. It is never a
  warning on save: the gateway accepts a long table like any Markdown, and
  Markdown tables work unchanged.
- **Download as folders already carries the CSV**: the archive's note list is
  read with sheets (`notePaths` `withSheets`), so nothing changed there.

Simplifying this away costs: drawing every row (a 5,000-row file in a note),
quoting a private CSV through a shared note, or a missing file drawn as an
empty box. `apps/mobile/__tests__/csvEmbed.test.ts` and
`apps/mcp/test/tableEmbeds.test.mjs` fail if any of those come back.
