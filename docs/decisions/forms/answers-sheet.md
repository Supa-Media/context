# A form's answers may be a sheet

Forms cut A2 (Steve Jobs, 2026-12-04; `@supa projects/forms-and-tables/about.md`): answers go to a CSV next to the
form, so a person collecting sign-ups gets the table they asked for, and a row added to it can wake Tex (A3).
`responses:` may name a `.csv`, and the extension alone chooses the shape (`apps/mcp/src/forms/csvResponses.js`).
The Markdown response file is unchanged and keeps working; nothing is converted.

The sheet is an ordinary one ([sheets](../sheets.md)): columns `Id`, `By`, `At` (a date), one per field in declaration order,
then `Votes` when votes are named. The rules above carry over, said the sheet's way:

- **It refuses what it did not write.** A CSV has no comment line for the marker, so the guard is the header, which
  must begin `Id,By,At`, and every row's `Id`, which must be a response id. A `responses:` line aimed at somebody's
  own sheet fails both and nothing is written. What the marker did and this does not: name the form. Two forms aimed
  at one sheet share it; the author chose both paths.
- **A person's own columns are kept.** Somebody running sign-ups adds a column to assign a role or tick a call-back.
  The gateway rewrites the cells it owns and copies every other column, and each column's type and layout, as they
  were. A field the form drops stays as a column of its own; a field it gains is added at the end. A sheet that does
  not read back whole (two columns with one name, a row wider than the header, an unclosed quote) is refused rather
  than rewritten, which is the "inert, never half-working" rule.
- **Nobody's answer rewrites another cell.** A cell whose answer didn't change is written back as it was typed, and a form
  field spelled as one of the sheet's columns but for its case is refused: adding it would make a sheet nobody can add to.
- **The round trip closes under hostile text, and a download is not a formula.** Values are stored as typed. A value
  a spreadsheet would run once the file is opened there (`=`, `@`, a tab or carriage return, or `+`/`-` followed by
  anything but a number, so a phone number stays as typed) is stored behind one `'`, and a value that already starts
  with `'` before one of those gets one more, so the escape reverses exactly. `Votes` and `By` are usernames the
  gateway writes and are stored as they are.

**What a "simplification" would cost.** Dropping the header guard lets a `responses:` line rewrite any sheet in the
workspace. Rebuilding the header from the form loses the columns a person added, with their answers. Dropping the
escape hands a stranger a formula in the owner's spreadsheet. `apps/mcp/test/forms/csvAnswers.test.mjs` fails on each
(sabotaged: the escape, the header guard), and `apps/convex/__tests__/formsCsvAnswers.test.ts` covers
the console and collect-link path.

## A new answers sheet is the owners' alone (Steve Jobs, 2026-12-04)

A form's answers can hold names, phone numbers and notes about people, and a team folder would otherwise hand every
member the whole sheet. So a new `.csv` answers sheet is created **private**, whatever its folder's tier, on every
road that creates one: an agent's save through the gateway and every control-plane save (the console's, an Obsidian
plugin's `vault.create`), each in its own `ensureFormResponseFiles`, narrowed before the bytes land, as a new private
note is. It fails closed: a narrowing that fails creates no sheet, and the author is told the form is not collecting
yet; a save mends it. Narrowing after the write was tried first and leaked twice (Pass 21): a failed narrowing left the
sheet at its folder's tier for good, since the retry found it made, and a plugin's save never narrowed at all. It only narrows, so the editor whose save made it needs no owner role. Submitting is unchanged: a
response file a submitter cannot read is the drop-box this design already had. An owner can widen the sheet by hand,
and an existing sheet keeps the tier it has. A Markdown response file keeps inheriting its folder as before. Folder
inheritance was considered and refused, because it would let every member of a team workspace read every answer. A
grant to one person waits until someone asks for one.

A site never serves an answers sheet. Routes are Markdown pages only, and a private row is outside every
publication's clearance besides.

**What a "simplification" would cost.** If the sheet inherits its folder, a sign-up sheet in a team folder is every
member's to read. `apps/mcp/test/forms/csvAnswers.test.mjs` and `apps/convex/__tests__/formsCsvAnswers.test.ts` each
fail when the narrowing is removed (sabotaged on both); `apps/convex/__tests__/formsSheetNarrowing.test.ts` fails when
it is removed or fails open (a narrowing that fails once, a plugin's save). The second also holds that a site never makes a route of a
`.csv`.
