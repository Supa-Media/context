/**
 * The row index beside today's own reading of a lifecycle (SUPA-542, step 3 of the CSV design): each time a sheet is
 * handed over, the steps in its text are held against the rows the index answers with. Projects still answers from its
 * own tables. Everything those keep is worked out from these cells, so equal cells give equal answers.
 *
 * Counted by what differs, never by what a cell says: the log names a note's ID, columns and numbers.
 */
import { reviewEvidence } from "../../../../../packages/shared/src/lifecycleGraph.cjs";
import { parseCsvRecords } from "../../../../../packages/shared/src/sheetCsv.cjs";
import { drawnRows, drawnSheet } from "./projectSheets.js";

/** What today's tables keep of a cell that may hold a check's receipt (`drawnSheet`). */
const TODAY = { evidence: reviewEvidence, check_run: (value) => /\bfails (\d{1,4})\b/.exec(value)?.[1] ?? "" };

/** `{steps, twice, missing, extra, moved, columns}`: steps whose ID an earlier step has, which the index leaves out and marks
 * the file for, steps only the text has, only the rows have, out of order, and the columns that differ. */
export function compareRows(text, rows, columnNames) {
  const [head = [], ...body] = parseCsvRecords(String(text ?? "")).records.map((record) => record.cells);
  // As `lifecycleSteps` and `drawnSheet` read a header: the name as spelt, its type left off. The index also takes
  // `waiting on` for `waiting_on`, which today's reading misses, so that shows here as a difference.
  const names = head.map((cell) => cell.trim().toLowerCase().replace(/:[a-z]+$/, ""));
  const at = new Map(columnNames.map((name) => [name, names.findIndex((each) => each === name || (name === "done_when" && each === "done when"))]));
  const cell = (cells, name) => (at.get(name) < 0 ? "" : TODAY[name]?.(String(cells[at.get(name)] ?? "").trim()) ?? String(cells[at.get(name)] ?? "").trim());
  const steps = body.filter((cells) => cell(cells, "id") !== "" && cell(cells, "step") !== "");
  const byId = new Map(rows.map((row) => [row.id, row]));
  const columns = new Set();
  const found = new Set();
  const ids = new Set();
  let twice = 0;
  let missing = 0;
  for (const cells of steps) {
    const id = cell(cells, "id");
    const row = byId.get(id);
    if (ids.has(id)) {
      twice += 1;
      continue;
    }
    ids.add(id);
    if (row === undefined) {
      missing += 1;
      continue;
    }
    found.add(row);
    for (const name of columnNames) if (cell(cells, name) !== (row.values[name] ?? "")) columns.add(name);
  }
  const lines = [...found].map((row) => row.line);
  const moved = lines.some((line, each) => each > 0 && line < lines[each - 1]);
  return { steps: steps.length, twice, missing, extra: rows.length - found.size, moved, columns: [...columns].sort() };
}

/**
 * Whether the text the List would get from the rows is today's, to the letter. Not asked of a file with a row left out,
 * which today's own copy goes on answering for, or without any, which has no steps either way.
 */
const drawnAlike = (text, rows, whole) => (whole && rows.length > 0 ? { drawn: drawnRows(rows) === drawnSheet(text) } : {});

/** `state` is how the index read the file (`sheetFlags`). One it keeps no rows of, being locked or too large, is only named.
 * `sized`: the file's row says how long it is; one that doesn't is answered from today's copy (`projectSheets.js`). */
export function logRowsCheck(noteId, text, rows, columnNames, { state = "ok", bad = [] } = {}, sized = true) {
  const found = state === "ok" || state === "columns" ? { ...compareRows(text, rows, columnNames), ...drawnAlike(text, rows, state === "ok" && bad.length === 0) } : null;
  const same = found !== null && found.drawn !== false && !found.moved && found.twice + found.missing + found.extra + found.columns.length === 0;
  console.log(JSON.stringify({ event: "lifecycle_rows_check", noteId, state, same, ...found, ...(sized ? {} : { sized }) }));
}
