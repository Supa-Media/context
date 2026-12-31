/**
 * The CSV files an app uses, as its manifest declares them, and what they hold (@supa
 * `projects/independent-context-apps/migrate-projects/csv-tables.md`). The app owns the columns. People fill in the
 * values, and may add columns of their own, which are kept and never read here.
 *
 * Pure: the gateway checks a save with it, and the workspace object indexes rows with it, so both read a file alike.
 */
import sheetCsv from "../shared/src/texShared/sheetCsv.cjs";

const { cellProblem, parseCsvRecords, parseSheet } = sheetCsv;

/** A file past any of these still opens and saves; its rows are not indexed. */
export const INDEXED_ROWS = 2_000;
export const INDEXED_BYTES = 1024 * 1024;

const NEVER_CLOSED = "a quoted cell is never closed";

/** Cells a file may have: its commas and line ends, and its columns times its rows, since a short row costs a full one. */
const READ_CELLS = 50 * INDEXED_ROWS;
const encoder = new TextEncoder();

/** Whether a file is small enough to read, told before anything is made of it: a megabyte of blank lines fills the memory. */
function readable(text) {
  if (text.length > INDEXED_BYTES || encoder.encode(text).byteLength > INDEXED_BYTES) return false;
  let marks = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 10 || code === 13 || code === 44) marks += 1;
  }
  return marks <= READ_CELLS;
}

/** A file's cells, line by line, its blank lines left out. */
const recordsOf = (text) => parseCsvRecords(text).records.map((record) => record.cells).filter((row) => !(row.length === 1 && row[0] === ""));

/** The file parsed, or null for one past what is read. */
function parsedSheet(text) {
  if (!readable(text)) return null;
  const records = recordsOf(text);
  if ((records[0]?.length ?? 0) * records.length > READ_CELLS) return null;
  const parsed = parseSheet(text);
  return parsed.tooLarge ? null : parsed;
}

const plain = (name) => String(name ?? "").trim().toLowerCase();
const cell = (value) => String(value ?? "").trim();
const short = (value) => value.slice(0, 40);
/** A file's column in the app's words: `estimate min` and `Estimate_Min` are one name, and a type we have no such word for is no part of it. */
const same = (name) => plain(name).replace(/:[a-z]+$/, "").replace(/[\s-]+/g, "_");

/** `gone` of `gone (slugs)`. By hand: a pattern for it takes minutes over a cell made to be slow. */
function withoutReason(value) {
  if (!value.endsWith(")")) return value;
  const at = value.search(/\s\(/);
  return at > 0 && at + 2 < value.length - 1 ? value.slice(0, at).trimEnd() : value;
}

/**
 * What the app may read of a cell whose column `keeps` a part of it: the number after a word, or the text before a mark
 * that opens the brackets ending the cell. By hand: a cell can be a megabyte, and a pattern over one can take minutes.
 */
function keptPart(keeps, value) {
  if (keeps === undefined || value === "") return value;
  if (keeps.before !== undefined) {
    const at = value.endsWith("]") ? Math.max(...keeps.before.map((mark) => value.lastIndexOf(mark))) : -1;
    return at < 0 || value.indexOf("]", at) !== value.length - 1 ? value : value.slice(0, at).trimEnd();
  }
  const word = keeps.numberAfter;
  for (let at = value.indexOf(word); at >= 0; at = value.indexOf(word, at + word.length)) {
    if (/\w/.test(value[at - 1] ?? "")) continue;
    const digits = /^ (\d{1,4})(?!\w)/.exec(value.slice(at + word.length, at + word.length + 12));
    if (digits) return digits[1];
  }
  return "";
}

/** Whether `path` is this declared file: `<folder>/lifecycle.csv`, or `<note>.lifecycle.csv` beside a single note. */
export function isDeclaredFile(sheet, path) {
  if (typeof path !== "string") return false;
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name === sheet.file || name.endsWith(`.${sheet.file}`);
}

/**
 * Everything wrong with one row, the worst first: `{what, why, empty}`. `line` is the row's place, counted from 1. `what`
 * says the mistake without the row, so the same one can be known again after the row moves or gets an ID. `why` is made
 * when somebody reads it: a file may hold very many mistakes, and few are ever told.
 */
function rowProblems(sheet, row, line) {
  const wrong = [];
  const empty = [];
  for (const column of sheet.columns) {
    const value = row.values[column.name];
    // A column this file doesn't have asks nothing of its rows: older files hold fewer.
    if (value === undefined) continue;
    if (value === "") {
      if (column.required) empty.push({ what: `empty|${column.name}`, why: () => `row ${line}: ${column.name} is empty`, empty: true });
      continue;
    }
    const misfit = cellProblem(column.type, value);
    if (!misfit && !(column.values && !column.values.includes(plain(column.reasons ? withoutReason(value) : value)))) continue;
    wrong.push({ what: `${column.name}|${value}`, why: () => `row ${line}, ${column.name}: "${short(value)}" ${misfit ? `is ${misfit}` : `isn't one of ${column.values.join(", ")}`}` });
  }
  return [...wrong, ...empty];
}

/**
 * A file read against its declaration, however broken: `{rows, bad, absent, torn, unread}`. `bad` has every mistake of
 * every row. `absent` names the app's columns it lacks. `torn` is why no value in it can be told for sure, and `open` that
 * a quote never closes, so whole rows are missing from it. `unread`: past what our sheets hold at all.
 */
function examine(sheet, text) {
  const parsed = parsedSheet(String(text ?? ""));
  if (parsed === null) return { rows: [], bad: [], absent: [], torn: [], unread: true };
  const open = parsed.errors.some((error) => error.message === NEVER_CLOSED);
  const torn = parsed.errors.filter((error) => error.lossy || error.message === NEVER_CLOSED).map((error) => ({
    line: error.line,
    // A row too long is one mistake, however many cells it or the header has.
    what: /^has \d+ cells/.test(error.message) ? "long" : error.message,
    why: () => `line ${error.line}: ${error.message.slice(0, 120)}`,
  }));
  const named = new Map();
  for (const { name } of parsed.columns) {
    if (!sheet.columns.some((column) => column.name === same(name))) continue;
    // `sown on` beside `sown-on`: both are the app's one column.
    if (named.has(same(name)) && named.get(same(name)) !== name) torn.push({ line: 1, what: `twice|${same(name)}`, why: () => `line 1: "${short(named.get(same(name)))}" and "${short(name)}" are both the ${same(name)} column` });
    else named.set(same(name), name);
  }
  const absent = sheet.columns.filter((column) => !named.has(column.name)).map((column) => column.name);
  const rows = [];
  const bad = [];
  const ids = new Set();
  parsed.rows.forEach((raw, at) => {
    const line = at + 1;
    // A row of nothing but commas is no row.
    if (Object.values(raw).every((value) => cell(value) === "")) return;
    const values = Object.create(null);
    for (const column of sheet.columns) {
      if (!named.has(column.name)) continue;
      const value = cell(raw[named.get(column.name)]);
      values[column.name] = column.values ? value.replace(column.reasons ? /^[^(]*/ : /^.*$/s, (word) => word.toLowerCase()) : value;
    }
    const id = values[sheet.key] ?? "";
    const problems = rowProblems(sheet, { values }, line);
    if (id !== "" && ids.has(id)) problems.unshift({ what: `twice|${id}`, why: () => `row ${line}: another row already has the ${sheet.key} "${short(id)}"` });
    if (id !== "") ids.add(id);
    if (problems.length === 0) rows.push({ id, line, values });
    else bad.push({ line, id, problems });
  });
  return { rows, bad, absent, torn, open, unread: false, count: parsed.rows.length };
}

/**
 * The file as the app sees it: `{rows, bad, missing, whole}`. `rows` are `{id, line, values}` with only the app's own
 * columns, each once, a value the app lists in lower case. `bad` is `{line, id, why, empty}` for each row left out,
 * `empty` where all it lacks is a value still to be typed. `missing` names required columns the file lacks, and then no
 * row is read. `whole` is false for a file too large to index.
 */
export function readDeclared(sheet, text) {
  const empty = { rows: [], bad: [], missing: [], whole: true };
  const { rows, bad, absent, torn, unread, count } = examine(sheet, text);
  if (unread || count > INDEXED_ROWS) return { ...empty, whole: false };
  if (torn.length) return { ...empty, bad: torn.map(({ line, why }) => ({ line, id: "", why: why() })) };
  const missing = absent.filter((name) => sheet.columns.some((column) => column.name === name && column.required));
  if (missing.length) return { ...empty, missing };
  const parts = sheet.columns.filter((column) => column.keeps);
  for (const { values } of rows) {
    for (const { name, keeps } of parts) if (values[name] !== undefined) values[name] = keptPart(keeps, values[name]);
  }
  return { rows, bad: bad.map(({ line, id, problems: [{ why, empty: only }] }) => ({ line, id, why: why(), ...(only ? { empty: only } : {}) })), missing, whole: true };
}

/**
 * `text` with an ID for every row this save added that says something and has none, or `text` itself when none is missing.
 * A row without one in `before` was no row to the app, a heading perhaps, and an ID would make it one: it stays as it is.
 * Where one of those changed, which rows are new can't be told, so none is given. A file that doesn't read back whole is
 * left as it is too, for `sheetSaveProblem` to speak about.
 */
export function withRowIds(sheet, before, text, make = () => crypto.randomUUID().slice(0, 8)) {
  const parsed = parsedSheet(String(text ?? ""));
  const key = parsed?.columns.find((column) => same(column.name) === sheet.key)?.name;
  if (key === undefined || examine(sheet, text).torn.length) return text;
  const at = parsed.columns.findIndex((column) => column.name === key);
  // The cells as written, not as columns: a header keeps its own spelling, and a column without a name stays so.
  const records = recordsOf(text);
  const taken = new Set(records.slice(1).map((cells) => cell(cells[at])));
  const nameless = rowsWithoutId(sheet, before);
  if (nameless === null) return text;
  const fresh = [];
  for (const cells of records.slice(1)) {
    if (cell(cells[at]) !== "" || cells.every((value) => cell(value) === "")) continue;
    const old = nameless.get(rowKey(cells)) ?? 0;
    if (old > 0) nameless.set(rowKey(cells), old - 1);
    else fresh.push(cells);
  }
  if ([...nameless.values()].some((left) => left > 0)) return text;
  let filled = false;
  for (const cells of fresh) {
    let id = make();
    while (taken.has(id)) id = make();
    taken.add(id);
    filled = true;
    // A short row is filled up to it: a cell never set is written as an empty one.
    cells[at] = id;
  }
  if (!filled) return text;
  const [mark, end] = [text.startsWith("\uFEFF") ? "\uFEFF" : "", /^[^\n]*\r\n/.test(text) ? "\r\n" : "\n"];
  const next = mark + records.map((cells) => cells.map(quoted).join(",") + end).join("");
  return onlyIdsMoved(text, next, at) ? next : text;
}

/** A line's cells as one text, the empty ones at its end left out. */
const rowKey = (cells) => JSON.stringify(cells.slice(0, cells.findLastIndex((value) => cell(value) !== "") + 1).map(cell));

/** How many of a file's lines say something and have no ID, by `rowKey`. None without an ID column; null where it can't be read. */
function rowsWithoutId(sheet, text) {
  const found = new Map();
  if (text === null) return found;
  const parsed = parsedSheet(String(text));
  if (parsed === null || parsed.errors.some((error) => error.message === NEVER_CLOSED)) return null;
  const at = parsed.columns.findIndex((column) => same(column.name) === sheet.key);
  if (at < 0) return found;
  for (const cells of recordsOf(text).slice(1)) {
    if (cell(cells[at]) === "" && cells.some((value) => cell(value) !== "")) found.set(rowKey(cells), (found.get(rowKey(cells)) ?? 0) + 1);
  }
  return found;
}

const quoted = (value) => (/[",\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** Whether two files hold the same cells but for column `at`, their headers letter for letter. */
function onlyIdsMoved(before, after, at) {
  const [was, now] = [recordsOf(before), recordsOf(after)];
  return was.length === now.length && now.every((row, line) => row.every((value, each) => (line > 0 && each === at) || value === (was[line][each] ?? "")));
}

/** A row's values, a column its file lacks being the same as one left empty. */
const told = (row) => JSON.stringify(Object.entries(row.values).filter(([, value]) => value !== ""));

/** What a save did to the rows, by ID: `{added, changed: [{before, after}], removed}`. Order alone changes nothing. */
export function rowChanges(before, after) {
  const was = new Map(before.map((row) => [row.id, row]));
  const added = [];
  const changed = [];
  for (const row of after) {
    const old = was.get(row.id);
    was.delete(row.id);
    if (old === undefined) added.push(row);
    else if (told(old) !== told(row)) changed.push({ before: old, after: row });
  }
  return { added, changed, removed: [...was.values()] };
}

/**
 * Why a save of a declared file is refused, or null. Only what the save itself made wrong is refused: a mistake that was
 * there before, in whichever row and however broken the file, never stops somebody from fixing another. A mistake is
 * known again by its column and value, and there may be as many of each as there were.
 *
 * @param {string|null} previous the file as stored, or null for a new one
 * @param {{typing?: boolean}} [how] `typing`: a person filling it in, whose new row is saved cell by cell, so an empty
 *   cell is no reason to stop them. The row is left out of the index until it is whole.
 */
export function sheetSaveProblem(sheet, previous, next, appName, { typing = false } = {}) {
  const read = readDeclared(sheet, next);
  // Too large to index, so nothing in it is an app's row.
  if (!read.whole) return null;
  const after = examine(sheet, next);
  const before = previous === null ? null : examine(sheet, previous);
  if (before?.unread) return null;
  if (before === null && read.missing.length) {
    // Somebody starting the file by hand gives it its columns one at a time. It has no rows for the app until it has them.
    return typing ? null : `${appName} uses ${sheet.file}, which needs the ${read.missing.join(" and ")} column${read.missing.length > 1 ? "s" : ""}`;
  }
  // A `removable` column belongs to one of several shapes the app reads, so a file may move from one to another.
  const removable = (name) => sheet.columns.find((column) => column.name === name).removable === true;
  const lost = before === null ? [] : after.absent.filter((name) => !before.absent.includes(name) && !removable(name));
  if (lost.length) {
    return `the ${lost.join(" and ")} column${lost.length > 1 ? "s are" : " is"} used by ${appName}, so ${lost.length > 1 ? "they" : "it"} can't be renamed or removed`;
  }
  // Closing a quote shows rows nobody could read until now: what is wrong in them isn't this save's.
  if (before?.open && !after.open) return null;
  const mistakes = ({ torn, bad }) => [...torn, ...bad.flatMap(({ id, problems }) => problems.map((problem) => ({ ...problem, id })))];
  const old = new Map();
  for (const { what } of before === null ? [] : mistakes(before)) old.set(what, (old.get(what) ?? 0) + 1);
  const known = new Set(before === null ? [] : mistakes(before).map(({ id, what }) => `${id}|${what}`));
  const found = mistakes(after).filter((problem) => !(typing && problem.empty));
  // The rows that had it first, so a refusal names the one the save added.
  const fresh = new Set(found);
  for (const problem of [...found.filter(({ id, what }) => known.has(`${id}|${what}`)), ...found]) {
    const left = old.get(problem.what) ?? 0;
    if (left === 0 || !fresh.has(problem)) continue;
    old.set(problem.what, left - 1);
    fresh.delete(problem);
  }
  if (!fresh.size) return null;
  const why = [...fresh].slice(0, 3).map((problem) => problem.why());
  return `${why.join("; ")}${fresh.size > 3 ? `, and ${fresh.size - 3} more` : ""}`;
}
