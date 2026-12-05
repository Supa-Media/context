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

## A ```csv fence in a note is drawn as the same table (2026-12-03)

A fenced block tagged `csv` is a table in the note, not code (owner, Seyi,
2026-12-03: "fix this asap"; forms Cut A, A1).

- **It is drawn with the embed's grid** (`csvGrid` in `csvEmbed/widget.ts`,
  the fence's own widget in `csvEmbed/fenceWidget.ts`): header with type
  glyphs, 34px rows, figures right-aligned, first column pinned, at most 20
  rows with the last faded, and a caption `csv · N rows` (`showing 20 of N rows`
  when cut). The rows are the note's own text, so nothing is read from a host
  and every surface that draws the editor draws the table.
- **Which fences count** (`csvEmbed/fence.ts`): closed, tagged `csv` in any
  case, outside the frontmatter, with something in them. An unclosed fence is
  somebody still typing and stays text; an empty one stays code; one inside a
  longer fence is that fence's text. A body over the sheet row cap is drawn as
  the code it is.
- **The raw text is one press away**: the caret on the fence gives the Markdown
  back (the reveal rule a `list` fence follows), and the caption has
  `Copy CSV`, which copies exactly the fence's body, and `Show source`, which
  puts the caret on the fence.
- **`read_note` and the file are unchanged**: the body stays byte-identical, and
  a fence needs no stub because its rows are already in the body.
- **An old Markdown table takes the CSV view's look and stays editable**
  (forms cut A1, Steve Jobs 2026-12-04, option 1). It is still the grid in
  `livePreview/tableWidget.ts`, typed into cell by cell and reshaped by its
  handles, because cell editing that people use is not traded for a closer
  match. From the CSV view it takes the frame, 34px rows, figures
  right-aligned in a column of figures (what the delimiter row says still
  wins), the first column pinned, and a caption `table · N rows` with
  `Copy CSV`, which copies the table as CSV. Every row is shown: a Markdown
  table is never cut. The file is never rewritten
  (`livePreview/tableCsvView.ts`; `__tests__/tableCsvView.test.ts`).

Simplifying this away costs: a `csv` fence back to plain code (the report that
started it), a long paste drawn as a long page, or a table with no way to the
raw text. `apps/mobile/__tests__/csvFence.test.ts` fails if any come back.
