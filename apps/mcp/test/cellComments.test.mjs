/**
 * Comments and Tex on a sheet's cell (Dev, 2026-11-27): the comments column's format
 * (`packages/shared/src/cellComments.cjs`), how a sheet's readers treat that column (`sheets/csv.js`,
 * `tools/readSheet.js`), and the request shape of a note run's `cell` field (Tex's run is tested on Tex's side).
 *
 * Sabotage record (run 2026-11-27, each break reverted before the next):
 *   1. `querySheet` kept the comments column in its default columns: "a read leaves the comments column out" failed.
 *   2. `renameColumn` no longer renamed thread headers: "a rename carries the column's threads" failed.
 *   3. The route accepted a `cell` on a `.md` path: "a cell is refused on a note" failed.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import cellComments from "../../../packages/shared/src/cellComments.cjs";
import { parseSheet, querySheet, renameColumn, serializeSheet, commentsColumnOf, COLUMN_TYPES } from "../src/sheets/csv.js";
import { parseRunBody } from "../../../packages/shared/src/texContract/noteRunFacts.cjs";

const AT = "2026-11-27T07:30:12Z";

function threadCell() {
  const first = cellComments.addCellThread("", { id: "k7f2", column: "In a group", author: "@seyi", body: "@Tex can Tex read files in an SMS group?", at: AT });
  return cellComments.appendCellEvent(first.cell, { thread: "k7f2", kind: "comment", author: "Tex", body: "No.", at: AT }).cell;
}

const SHEET = serializeSheet({
  columns: [
    { name: "What Tex does", type: "text" },
    { name: "In a group", type: "text" },
    { name: "comments", type: "comments" },
  ],
  rows: [
    { "What Tex does": "Reads an email's attachment", "In a group": "✅ when tagged", comments: "" },
    { "What Tex does": "Reads photos, PDFs", "In a group": "✅ when tagged", comments: threadCell() },
  ],
});

describe("the comments column's format", () => {
  it("is a note's comments log, one thread per header line, with the column as its quote", () => {
    const cell = threadCell();
    assert.equal(cell, `k7f2 "In a group"\n- ${AT} @seyi: @Tex can Tex read files in an SMS group?\n- ${AT} Tex: No.`);
    const [thread] = cellComments.cellThreads(cell);
    assert.equal(thread.quote, "In a group");
    assert.equal(thread.events.length, 2);
    assert.equal(thread.status, "open");
  });

  it("resolves, reopens and deletes as a note's threads do, and an emptied cell is empty", () => {
    const resolved = cellComments.appendCellEvent(threadCell(), { thread: "k7f2", kind: "resolved", author: "@seyi", at: AT }).cell;
    assert.equal(cellComments.cellThreads(resolved)[0].status, "resolved");
    assert.match(cellComments.appendCellEvent(resolved, { thread: "k7f2", kind: "resolved", author: "@seyi" }).error, /already resolved/);
    const two = cellComments.addCellThread(resolved, { id: "ab12", column: "Status", author: "@seyi", body: "Is this live?", at: AT }).cell;
    assert.deepEqual(cellComments.cellThreads(two).map((t) => t.id), ["k7f2", "ab12"]);
    const one = cellComments.deleteCellComment(two, { thread: "k7f2", index: 0 }).cell;
    assert.deepEqual(cellComments.cellThreads(one).map((t) => t.id), ["ab12"]);
    assert.equal(cellComments.deleteCellComment(one, { thread: "ab12", index: 0 }).cell, "");
  });

  it("refuses a thread with no words, no column, or an id already used", () => {
    assert.ok(cellComments.addCellThread("", { id: "k7f2", column: "A", author: "@a", body: "  " }).error);
    assert.ok(cellComments.addCellThread("", { id: "k7f2", column: "", author: "@a", body: "hi" }).error);
    assert.ok(cellComments.addCellThread(threadCell(), { id: "k7f2", column: "A", author: "@a", body: "hi" }).error);
  });

  it("chooses an id no cell of the sheet uses", () => {
    const ids = new Set();
    for (let i = 0; i < 20; i += 1) ids.add(cellComments.newCellThreadId([threadCell()]));
    assert.ok(!ids.has("k7f2"));
  });

  it("keeps a comment's later lines indented, so a line of backticks cannot end the log", () => {
    const cell = cellComments.addCellThread("", { id: "q1w2", column: "A", author: "@a", body: "one\n```\nthree", at: AT }).cell;
    assert.equal(cellComments.cellThreads(cell)[0].events[0].text, "one\n```\nthree");
  });
});

describe("a sheet's readers and the comments column", () => {
  it("parses the comments type from the header and keeps it on a round trip", () => {
    assert.ok(COLUMN_TYPES.includes("comments"));
    const sheet = parseSheet(SHEET);
    assert.equal(commentsColumnOf(sheet)?.name, "comments");
    assert.equal(serializeSheet(sheet), SHEET);
  });

  it("a read leaves the comments column out unless it is asked for by name", () => {
    const sheet = parseSheet(SHEET);
    assert.deepEqual(querySheet(sheet, {}).columns.map((c) => c.name), ["What Tex does", "In a group"]);
    assert.deepEqual(querySheet(sheet, { columns: ["comments"] }).columns.map((c) => c.name), ["comments"]);
  });

  it("a rename carries the column's threads to its new name", () => {
    const renamed = renameColumn(parseSheet(SHEET), "In a group", "In a group chat");
    assert.equal(cellComments.cellThreads(renamed.rows[1].comments)[0].quote, "In a group chat");
    assert.equal(renamed.rows[1]["In a group chat"], "✅ when tagged");
  });
});

describe("the note-run route's cell", () => {
  const body = (over = {}) => ({
    workspace: "@team",
    noteId: "",
    path: "p/files.csv",
    thread: "k7f2",
    anchor: { text: "✅ when tagged", before: "", after: "" },
    ask: "can Tex read files in an SMS group?",
    history: [],
    pending: null,
    cell: { row: 1, column: "In a group" },
    ...over,
  });

  it("takes a cell on a sheet, and none on a note", () => {
    assert.deepEqual(parseRunBody(body()).cell, { row: 1, column: "In a group" });
    assert.equal(parseRunBody(body({ cell: undefined })).cell, null);
  });

  it("a cell is refused on a note, and a cell of the wrong shape anywhere", () => {
    assert.match(parseRunBody(body({ path: "p/a.md" })).error, /^cell: send/);
    assert.match(parseRunBody(body({ cell: { row: -1, column: "A" } })).error, /^cell: send/);
    assert.match(parseRunBody(body({ cell: { row: 1, column: "" } })).error, /^cell: send/);
    assert.match(parseRunBody(body({ cell: { row: "1", column: "A" } })).error, /^cell: send/);
  });
});
