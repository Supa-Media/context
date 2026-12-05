/**
 * `write_note`'s `comment` argument on a sheet (`.csv`): a comment on one cell.
 *
 * The threads live in the sheet's comments column, one cell per row holding
 * that row's threads (`packages/shared/src/cellComments.cjs`; decided by the
 * owner, 2026-11-27). This mirrors the app's `sheet/cellNotes.ts` exactly: the
 * column is made by the first comment, a thread is found by its id wherever
 * its row has gone, and a delete names the comment the caller saw.
 *
 * Nothing here decides access. The sheet is read the way `sheetRows.js` reads
 * it (`canSee` and the bytes), and saved through `toolWriteNote`, so commenting
 * needs write access to the sheet and reading needs only read access, exactly
 * as in the app. The author is the bot this connection is bound as, else its client name (`commentSigner`); `as` only
 * picks among the bots it is bound as.
 *
 * Rows are numbered the way the app's grid and Tex's in-app runs number them:
 * `row` counts from 1 (row 1 is the first data row), and `line` is the file line
 * `read_sheet` prints (line 2 is that same row), so an agent can use either.
 */

import { normalizePath } from "../../notes/paths.js";
import { canSee } from "../../privacy/engine.js";
import { getWithLegacyFallback } from "../../storageLayout.js";
import { addColumn, commentsColumnOf, isCommentsColumn, parseSheet, serializeSheet } from "../../sheets/csv.js";
import cellComments from "../../../../../packages/shared/src/cellComments.cjs";
import { toolError, toolText } from "../results.js";
import { toolWriteNote } from "./write.js";
import { commentSigner } from "./comment.js";

const SUMMARY = {
  add: "commented on a cell",
  reply: "replied to a comment",
  resolve: "resolved a comment",
  reopen: "reopened a comment",
  delete: "deleted a comment",
};

/** read_sheet's own "not found", so a hidden sheet and a missing one answer alike. */
const notFound = () => toolError("not found: check the path with search, then try again.");

/**
 * `row` (from 1) of an add, from `row` or `line`. Exactly one of them, a positive whole number.
 * Each helper below answers `{ refused }` with the tool error itself, so the words are a refusal's, never Tex's.
 */
function rowOf(request) {
  const hasRow = request.row !== undefined;
  const hasLine = request.line !== undefined;
  if (hasRow && hasLine) return { refused: toolError("pass row or line, not both: row counts from 1 as the grid does; line is the file line read_sheet prints") };
  if (!hasRow && !hasLine) return { refused: toolError("add on a sheet needs row (1 is the first row) or line (the file line read_sheet prints, 2 for the first row)") };
  const value = hasRow ? request.row : request.line;
  if (!Number.isInteger(value) || value < 1 || (hasLine && value < 2)) {
    if (hasRow) return { refused: toolError("row is a whole number from 1: the sheet's first row is 1. Pass a row from 1, then try again.") };
    return { refused: toolError("line is a whole number from 2: the sheet's first row is line 2. Pass a line from 2, then try again.") };
  }
  return { row: hasRow ? value : value - 1 };
}

/** The comments column's name and every thread in the sheet, with the row (from 1) each is on. */
function threadsOf(sheet) {
  const column = commentsColumnOf(sheet);
  if (column === null) return { name: null, threads: [] };
  const threads = [];
  sheet.rows.forEach((row, index) => {
    for (const thread of cellComments.cellThreads(row[column.name] ?? "")) threads.push({ row: index + 1, thread });
  });
  return { name: column.name, threads };
}

/** Replace one row's comments cell. */
function withCell(sheet, row, name, cell) {
  return { columns: sheet.columns, rows: sheet.rows.map((r, i) => (i === row - 1 ? { ...r, [name]: cell } : r)) };
}

/** What was done, as facts, one a line: the act, the thread, its cell and the name it was signed with. */
function done(act, id, row, column, author) {
  const cell = [`row ${row}`, `line ${row + 1}`, `column ${JSON.stringify(column)}`].join(", ");
  return [`comment: ${act}`, `thread: ${id}`, `cell: ${cell}`, `author: ${author}`].join("\n");
}

/** A new thread on the cell the request names. */
function addOn(sheet, request, author) {
  const placed = rowOf(request);
  if (placed.refused) return placed;
  const named = sheet.columns.filter((c) => !isCommentsColumn(c));
  if (sheet.columns.some((c) => c.name === request.column && isCommentsColumn(c))) {
    return { refused: toolError(`"${request.column}" is the comments column, which holds the threads; name the column the comment is on: ${named.map((c) => c.name).join(", ")}`) };
  }
  const target = named.find((c) => c.name === request.column);
  if (!target) return { refused: toolError(`there is no column "${request.column}" in this sheet; its columns are ${named.map((c) => c.name).join(", ")}. Pass one of those as column, then try again.`) };
  const count = sheet.rows.length;
  if (placed.row < 1 || placed.row > count) {
    if (count === 0) return { refused: toolError("this sheet has no rows to comment on yet. Use write save to add a row, then try again.") };
    return { refused: toolError(`row ${placed.row} is out of range: the sheet has ${count} rows (rows 1 to ${count}, lines 2 to ${count + 1}). Pass a row in that range, then try again.`) };
  }

  // The app's withNotes: the comments column is made by the first comment, and never drawn.
  let working = sheet;
  let column = commentsColumnOf(sheet);
  if (column === null) {
    const added = addColumn(sheet, { name: cellComments.COMMENTS_COLUMN, type: cellComments.COMMENTS_TYPE });
    working = { columns: added.columns, rows: added.rows };
    column = added.column;
  }
  const id = cellComments.newCellThreadId(working.rows.map((r) => r[column.name] ?? ""));
  const changed = cellComments.addCellThread(working.rows[placed.row - 1][column.name] ?? "", {
    id,
    column: target.name,
    author,
    body: request.text,
  });
  if (changed.error !== undefined) return { refused: toolError(changed.error) };
  return { sheet: withCell(working, placed.row, column.name, changed.cell), done: done("started thread", id, placed.row, target.name, author) };
}

/** A reply, resolve, reopen or delete on a thread wherever its row now is. */
function eventOn(sheet, request, author, client = author) {
  const { name, threads } = threadsOf(sheet);
  const found = threads.find((t) => t.thread.id === request.thread);
  if (!found) return { refused: toolError(`there is no comment thread "${request.thread}" on this sheet; fetch the sheet with args { comments: true }, which lists each thread's id, and pass one`) };
  const cell = sheet.rows[found.row - 1][name] ?? "";
  const id = request.thread;

  if (request.action === "delete") {
    const said = found.thread.events.filter((event) => event.kind === "comment");
    const own = said.map((event) => event.author);
    const index = Math.max(own.lastIndexOf(author), own.lastIndexOf(client));
    if (index === -1) return { refused: toolError(`thread ${id} has no comment by ${author}; only your own comments can be deleted. Use resolve on the thread instead.`) };
    const removed = cellComments.deleteCellComment(cell, { thread: id, index, expect: { at: said[index].at, author: own[index] } });
    if (removed.error !== undefined) return { refused: toolError(removed.error) };
    // The whole thread goes when the agent's comment started it; otherwise only that reply.
    return { sheet: withCell(sheet, found.row, name, removed.cell), done: done(index === 0 ? "deleted thread" : "deleted reply", id, found.row, found.thread.quote, author) };
  }

  const kind = request.action === "reply" ? "comment" : request.action === "resolve" ? "resolved" : "reopened";
  const changed = cellComments.appendCellEvent(cell, { thread: id, kind, author, body: request.text });
  if (changed.error !== undefined) return { refused: toolError(changed.error) };
  const verb = request.action === "reply" ? "replied to" : request.action === "resolve" ? "resolved" : "reopened";
  return { sheet: withCell(sheet, found.row, name, changed.cell), done: done(verb, id, found.row, found.thread.quote, author) };
}

/**
 * Add, reply, resolve, reopen or delete on a sheet's cell. `args` is the whole
 * `write_note` call; `toolCommentNote` has already checked what is shared with a
 * note's comment (the action, the text's length, no content beside it).
 */
export async function toolCommentSheet(store, scope, rules, overrides, args) {
  const request = args.comment;
  const path = normalizePath(args.path);
  if (request.quote !== undefined || request.occurrence !== undefined) {
    return toolError("a sheet's comment names its cell: pass row and column");
  }
  const adding = request.action === "add";
  if (!adding && (request.row !== undefined || request.line !== undefined || request.column !== undefined)) {
    return toolError("row, line and column place a new comment on a sheet's cell; reply, resolve, reopen and delete act on a thread by its id");
  }
  if (adding) {
    if (typeof request.column !== "string" || request.column.trim() === "") {
      return toolError("add on a sheet needs column: the name of the column the comment is on");
    }
    if (typeof request.text !== "string") return toolError("comment.text is required to add a comment");
  } else if (typeof request.thread !== "string") {
    return toolError("comment.thread is required; fetch the sheet with args { comments: true }, which lists each thread's id, and pass one");
  }

  const signer = await commentSigner(store, path, request, args);
  if (signer.error) return toolError(signer.error);
  const author = signer.author;
  // One retry, as on a note: a comment is a change to one cell, so a sheet that
  // moved under it is read again and the same change made against the new text.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!canSee(path, scope, rules, overrides)) return notFound();
    const obj = await getWithLegacyFallback(store, path);
    if (!obj) return notFound();
    const etag = obj.etag;
    const sheet = parseSheet(await obj.text());
    if (sheet.tooLarge || sheet.errors.length) {
      const lines = sheet.errors.slice(0, 3).map((e) => `line ${e.line}: ${e.message}`).join("; ");
      return toolError(`the sheet does not read back whole (${lines}). Use write save to fix it, then try again.`);
    }

    const outcome = adding ? addOn(sheet, request, author) : eventOn(sheet, request, author, signer.client);
    if (outcome.refused) return outcome.refused;

    const written = await toolWriteNote(store, scope, rules, overrides, {
      path,
      content: serializeSheet(outcome.sheet),
      expected_etag: etag,
      summary: typeof args.summary === "string" && args.summary.trim() ? args.summary : SUMMARY[request.action],
    });
    const conflicted = written?.isError && /^conflict:/.test(written?.content?.[0]?.text ?? "");
    if (conflicted && attempt === 0 && request.action !== "delete") continue;
    if (written?.isError) return written;
    return toolText(`${written.content[0].text}\n${outcome.done}${signer.hint ? `\n${signer.hint}` : ""}`);
  }
  return toolError("conflict: the sheet kept changing while the comment was being added; try again");
}
