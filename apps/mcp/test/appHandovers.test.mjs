// The general pieces an app declares its part of (SUPA-542): sheets its object has not read, handed over before a check-in
// (`src/apps/unreadSheets.js`), and which tool calls saved a note's text (`src/apps/savedNote.js`). Fake values only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { savedNote } from "../src/apps/savedNote.js";
import { handOverUnread } from "../src/apps/unreadSheets.js";

const SEALED = "---\ncontext_encryption: v1\n---\n\nx\n";

const world = (texts, over = {}) => {
  const taken = [];
  const store = { objectBots: {}, get: async (path) => (texts[path] === undefined ? null : { etag: `e-${path}`, text: async () => texts[path] }), ...over };
  const sheets = () => ({ unread: async () => Object.keys(texts), handOver: async (path, text, version) => { taken.push({ path, text, ...version }); return {}; } });
  return { store, sheets, taken };
};

test("a sheet is handed over with its version, and a sealed one with none of its text", async () => {
  const { store, sheets, taken } = world({ "a.csv": "id\n1\n", "b.csv": SEALED });
  assert.equal(await handOverUnread(store, sheets), 2);
  assert.deepEqual(taken, [{ path: "a.csv", text: "id\n1\n", etag: "e-a.csv", sealed: false }, { path: "b.csv", text: "", etag: "e-b.csv", sealed: true }]);
});

test("a check-in goes on when its time is spent, or the app or the object fails", async () => {
  const { store, sheets, taken } = world({ "a.csv": "x", "b.csv": "x", "c.csv": "x" });
  let clock = 0;
  assert.equal(await handOverUnread(store, sheets, { now: () => (clock += 60), budgetMs: 100 }), 1);
  assert.equal(taken.length, 1);
  assert.equal(await handOverUnread(store, () => ({ unread: async () => { throw new Error("no"); } })), 0);
  assert.equal(await handOverUnread(store, () => null), 0);
  assert.equal(await handOverUnread({}, () => assert.fail("nothing to ask")), 0);
});

test("only a finished write of a note's text counts as saving it", () => {
  const call = (args, over = {}) => savedNote({ name: "write_note", args, result: {}, ...over });
  assert.equal(call({ path: "/projects//a/about.md" }), "projects/a/about.md");
  for (const other of ["comment", "mail", "site", "upload"]) assert.equal(call({ path: "a.md", [other]: {} }), null, other);
  assert.equal(call({ path: "a.md" }, { result: { isError: true } }), null);
  assert.equal(call({ path: "a.md" }, { result: undefined }), null);
  assert.equal(call({ path: "a.md" }, { name: "read_note" }), null);
  assert.equal(call({}), null);
});
