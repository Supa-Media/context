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
