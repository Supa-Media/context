/**
 * A form's answers kept as a sheet: `responses:` names a `.csv` (forms cut A2).
 *
 * The Markdown response file stays exactly as it was; this is the second shape a
 * response file may take, chosen by the path's extension and nothing else. The
 * columns are `Id`, `By`, `At`, one per declared field, then `Votes` when the form
 * keeps named votes. It is an ordinary sheet (`packages/shared/src/sheetCsv.cjs`,
 * `docs/decisions/sheets.md`): the grid draws it, `fetch` reads it, and a person
 * may add columns of their own (a role to assign, a "called back" tick). Those
 * columns, and the type and layout a person gave any column, are kept on every
 * rewrite: the gateway rewrites the cells it owns and copies the rest.
 *
 * Two rules carried over from the Markdown file, said the sheet's way:
 *
 * - **It refuses what it did not write.** A CSV has no comment line for the
 *   marker, so the guard is the header: it must start `Id,By,At`, and every row's
 *   `Id` must be a response id. Somebody's own sheet aimed at by a `responses:`
 *   line fails that, and nothing is written into it.
 * - **The round trip closes under hostile text.** Values are stored as typed,
 *   with one escape: a value a spreadsheet would run as a formula once the file
 *   is downloaded (`=`, `@`, a tab or carriage return, or a `+`/`-` that is not
 *   just a number such as a phone number) is stored behind one `'`, and a value
 *   already starting with `'` gets one more, so the escape reverses exactly.
 */

import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { isSheetPath, parseSheet, serializeSheet } from "../sheets/csv.js";
import { RESPONSE_ID_RE } from "./grammar.js";

const META = ["Id", "By", "At"];
const VOTES = "Votes";

/** Whether a form's answers go to a sheet rather than a Markdown note. */
export function isCsvResponses(config) {
  return isSheetPath(config?.responses);
}

/** Whether a `responses:` path names a file a form can keep answers in: a note or a sheet. */
export function isResponsesFilePath(path) {
  return isNotePath(path) || isSheetPath(path);
}

function ownColumns(config) {
  const names = [...META, ...config.fields.map((field) => field.name)];
  if (config.votes === "named") names.push(VOTES);
  return names;
}

function freshColumn(name) {
  return name === "At" ? { name, type: "date" } : { name, type: "text" };
}

/* ------------------------------ the escape ------------------------------- */

// A number-ish `+`/`-` value (a phone number, "-5") is left alone: a spreadsheet
// reads it as a number or as text, never as a call.
const PLAIN_SIGNED = /^[+-][\d\s().-]*$/;

function needsQuote(value) {
  if (value === "") return false;
  const first = value[0];
  if (first === "'" || first === "=" || first === "@" || first === "\t" || first === "\r") return true;
  if (first === "+" || first === "-") return !PLAIN_SIGNED.test(value);
  return false;
}

export function escapeSheetValue(value) {
  const text = value == null ? "" : String(value);
  return needsQuote(text) ? `'${text}` : text;
}

export function unescapeSheetValue(value) {
  const text = value == null ? "" : String(value);
  return text.startsWith("'") && needsQuote(text.slice(1)) ? text.slice(1) : text;
}

/* ------------------------------- rendering ------------------------------- */

/** A brand-new answers sheet: the header row alone. */
export function emptyCsvResponses(config) {
  return serializeSheet({ columns: ownColumns(config).map(freshColumn), rows: [] });
}

/**
 * The whole sheet. `previous` is what `parseCsvResponses` read, when there was a
 * file: its columns keep their order, type and layout, a person's own columns
 * stay where they are, and a field the form gained is added at the end.
 */
export function renderCsvResponses(config, responses, previous) {
  const own = ownColumns(config);
  const columns = previous?.columns?.length ? previous.columns.map((column) => ({ ...column })) : [];
  const present = new Set(columns.map((column) => column.name));
  for (const name of own) if (!present.has(name)) columns.push(freshColumn(name));

  const rows = responses.map((response) => {
    const row = { ...(response.extra ?? {}) };
    row.Id = response.id;
    row.By = response.by;
    row.At = response.at;
    for (const field of config.fields) {
      const value = response.values[field.name] ?? "";
      const held = response.cells?.[field.name];
      // A cell nobody changed stays as it was written: a person may have typed `@name` or a formula there themselves.
      row[field.name] = held !== undefined && unescapeSheetValue(held) === value ? held : escapeSheetValue(value);
    }
    // Usernames, written by the gateway and never by a submitter, like `By`.
    if (config.votes === "named") row[VOTES] = votesCell(response.votes);
    return row;
  });
  return serializeSheet({ columns, rows });
}

function votesCell(votes) {
  return votes && votes.length ? votes.join(", ") : "";
}

/* -------------------------------- parsing -------------------------------- */

export function parseCsvResponses(text, config) {
  if (typeof text !== "string") return { error: "the response file is unreadable" };
  const sheet = parseSheet(text);
  if (sheet.tooLarge) return { error: "the answers sheet is too large to add to; point the form at a new .csv" };
  if (!sheet.columns.length) return { error: "that file is not a form's answers sheet (it has no header row)" };
  const names = sheet.columns.map((column) => column.name);
  if (META.some((name, index) => names[index] !== name)) {
    return { error: "that file is not a form's answers sheet: its first columns must be Id, By, At" };
  }
  // A lossy problem (two columns with one name, a row wider than the header)
  // means a rewrite would drop a cell somebody wrote, so nothing is written.
  const lossy = sheet.errors.find((problem) => problem.lossy || /never closed/.test(problem.message));
  if (lossy) {
    return {
      error:
        `the answers sheet does not read back whole (line ${lossy.line}: ${lossy.message}), and an answer is ` +
        "written by rewriting the whole sheet, so nothing has been written. Fix the sheet, then try again.",
    };
  }

  const own = new Set(ownColumns(config));
  // Column names are told apart whatever their case, so adding this one would make a sheet nobody can add to.
  const clash = names.find((name) => !own.has(name) && [...own].some((mine) => mine.toLowerCase() === name.toLowerCase()));
  if (clash !== undefined) return { error: `the answers sheet has a column "${clash}" that the form spells another way; give one of them another name` };
  const extraNames = names.filter((name) => !own.has(name));
  const responses = [];
  for (const row of sheet.rows) {
    const id = row.Id ?? "";
    if (!RESPONSE_ID_RE.test(id)) return { error: `"${id}" is not a response id` };
    const values = {};
    const cells = {};
    for (const field of config.fields) {
      cells[field.name] = row[field.name] ?? "";
      values[field.name] = unescapeSheetValue(cells[field.name]);
    }
    const votes = config.votes === "named" ? parseVotes(row[VOTES] ?? "") : [];
    const extra = {};
    for (const name of extraNames) extra[name] = row[name] ?? "";
    responses.push({ id, by: row.By ?? "", at: row.At ?? "", values, cells, votes, extra });
  }
  return { responses, columns: sheet.columns };
}

function parseVotes(value) {
  return value
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}
