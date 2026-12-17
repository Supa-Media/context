// `search` with `grep` answered in the workspace's own object (src/workspaceStore/grepHere.js, `ws.grep`), reached
// through src/store/objectLookup.js `objectFirstGrep` and src/tools/grepNotes.js. One call reads the whole workspace,
// a reader is never shown a line of a note they may not see, and a call is bounded by the bytes it reads.
//
// Sabotage record (temporary local edits, reverted, 2026-12-13):
//   `grepHere` filter without `judge.sees(row)`        → "a team reader never sees a private note" fails.
//   `bytes >= GREP_BYTES_PER_CALL` check removed       → "a call stops past its bytes" fails.
//   `isEncryptedNote` skip removed in `grepHere`       → "an encrypted note is counted, never quoted" fails.
//   `await yieldTo()` in `grepHere` commented out       → "a long grep lets another read of the object in" fails.
//   the "not a final answer" branch in `grepAnswer` off → both "not a final answer" tests fail (object and gateway).
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore, parsedRules } from "../src/workspaceStore/serve.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";
import { objectFirstGrep } from "../src/store/objectLookup.js";
import { GREP_BYTES_PER_CALL, GREP_SLICE_BYTES, GREP_SLICE_NOTES } from "../src/workspaceStore/grepHere.js";
import { toolGrepNotes } from "../src/tools/grepNotes.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

function namespace() {
  const objects = new Map();
  return {
    idFromName: (name) => ({ name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const kept = texObjects(sql);
        const store = { objects: kept, rows: workspaceRows(sql), members: workspaceMembers(sql), facts: workspaceFacts(sql, kept) };
        objects.set(id.name, { fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(id.name);
    },
  };
}

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [
    { prefix: "projects", visibility: "team" },
    { prefix: "projects/secret", visibility: "private" },
  ],
  notes: [],
};
const NOTES = [
  ["projects/launch/plan.md", "# Plan\n\nTODO: ship it\nnothing here\n"],
  ["projects/secret/hidden.md", "# Hidden\n\nTODO: the secret part\n"],
  ["areas/health/log.md", "# Log\n\nTODO: private\n"],
  ["archive/old.md", "# Old\n\nTODO: last year\n"],
  ["projects/locked.md", "---\ncontext_encryption: v1\n---\nTODO hidden\n"],
];

async function seeded(notes = NOTES) {
  const env = { WORKSPACE_STORE: namespace() };
  const ws = workspaceClient(env, "ws_one");
  await ws.rows.put([
    ...notes.map(([path], n) => ({ id: `n${n}`, noteId: ID(n), path, kind: "file", uploaded: 1_762_000_000_000, at: 10 })),
    { id: "f1", path: "projects", kind: "folder", at: 10 },
  ]);
  await ws.rules.put(RULES);
  for (const [index, [, text]] of notes.entries()) await ws.bodies.put(`notes/${ID(index)}.md`, text);
  await ws.setHome(HOMES.OBJECT);
  return ws;
}

const READERS = {
  team: { scope: "team", groups: [] },
  owner: { scope: "private", groups: [] },
};
const grepFor = (ws, reader) => objectFirstGrep({ client: ws, home: HOMES.OBJECT, scope: reader.scope, names: reader.groups, workspaceId: "ws_one" });
const pathsOf = (answer) => answer.notes.map((note) => note.path);

test("the owner's grep reads every note in one call, archive left out", { skip }, async () => {
  const answer = await grepFor(await seeded(), READERS.owner)({ pattern: "todo" });
  assert.deepEqual(pathsOf(answer), ["areas/health/log.md", "projects/launch/plan.md", "projects/secret/hidden.md"]);
  assert.deepEqual(answer.notes[1].found, [{ line: 3, text: "TODO: ship it" }]);
  assert.equal(answer.cursor, null);
  const archived = await grepFor(await seeded(), READERS.owner)({ pattern: "todo", folder: "archive" });
  assert.deepEqual(pathsOf(archived), ["archive/old.md"]);
});

test("a team reader never sees a private note, and a private folder answers as empty", { skip }, async () => {
  const ws = await seeded();
  const answer = await grepFor(ws, READERS.team)({ pattern: "TODO" });
  assert.deepEqual(pathsOf(answer), ["projects/launch/plan.md"]);
  assert.equal(answer.total, 2, "only the notes this reader may see are counted");
  const hidden = await grepFor(ws, READERS.team)({ pattern: "TODO", folder: "projects/secret" });
  assert.deepEqual(hidden.notes, []);
  assert.equal(hidden.total, 0);
  assert.equal(hidden.before, 0, "an empty answer still counts from zero, so the tool never says NaN");
  const { rules, overrides } = parsedRules(RULES);
  const none = await toolGrepNotes({ objectGrep: grepFor(ws, READERS.team) }, "team", rules, overrides, { grep: "TODO", prefix: "projects/secret" });
  const out = none.content.map((part) => part.text).join("\n");
  assert.match(out, /read 0 of 0 notes/, out);
  assert.doesNotMatch(out, /NaN/, out);
});

test("an encrypted note is counted, never quoted", { skip }, async () => {
  const answer = await grepFor(await seeded(), READERS.owner)({ pattern: "hidden", folder: "projects" });
  assert.deepEqual(pathsOf(answer), ["projects/secret/hidden.md"]);
  assert.equal(answer.encrypted, 1);
});

test("regex, case and files narrow it; a pattern the engine refuses is an error", { skip }, async () => {
  const ws = await seeded();
  const answer = await grepFor(ws, READERS.owner)({ pattern: "^TODO: [st]", regex: true, caseSensitive: true, files: "projects/**" });
  assert.deepEqual(pathsOf(answer), ["projects/launch/plan.md", "projects/secret/hidden.md"]);
  const refused = await grepFor(ws, READERS.owner)({ pattern: "(?<=a)b", regex: true });
  assert.match(refused.error, /not a valid regex/);
});

test("a call stops past its bytes and goes on from the cursor", { skip }, async () => {
  const big = "x".repeat(Math.ceil(GREP_BYTES_PER_CALL / 3) + 1);
  const notes = [0, 1, 2, 3].map((n) => [`big/${n}.md`, `needle ${n}\n${big}\n`]);
  const ws = await seeded(notes);
  const first = await grepFor(ws, READERS.owner)({ pattern: "needle" });
  assert.equal(first.read, 3, "three notes cross the cap");
  assert.equal(first.cursor, "big/2.md");
  const second = await grepFor(ws, READERS.owner)({ pattern: "needle", cursor: first.cursor });
  assert.deepEqual(pathsOf(second), ["big/3.md"]);
  assert.equal(second.cursor, null);
});

test("the search tool answers from the object where the session has one", { skip }, async () => {
  const ws = await seeded();
  const store = { objectGrep: grepFor(ws, READERS.team) };
  const { rules, overrides } = parsedRules(RULES);
  const result = await toolGrepNotes(store, "team", rules, overrides, { grep: "todo" });
  const out = result.content.map((part) => part.text).join("\n");
  assert.match(out, /^1 matching line for "todo" in 1 note \(read 2 of 2 notes\)/, out);
  assert.match(out, /projects\/launch\/plan\.md\n {2}3: TODO: ship it/, out);
  assert.doesNotMatch(out, /secret|private/, out);
});

test("a long grep lets another read of the object in between its slices", { skip }, async () => {
  const notes = Array.from({ length: GREP_SLICE_NOTES * 2 + 50 }, (_, n) => [`many/${String(n).padStart(4, "0")}.md`, `line ${n}\nneedle\n`]);
  const ws = await seeded(notes);
  const order = [];
  const grep = grepFor(ws, READERS.owner)({ pattern: "needle", limit: 500 }).then((answer) => {
    order.push("grep");
    return answer;
  });
  const other = grepFor(ws, READERS.owner)({ pattern: "needle", folder: "many", files: "many/0000.md" }).then(() => order.push("other"));
  const [answer] = await Promise.all([grep, other]);
  assert.equal(answer.read, notes.length, "the grep still reads every note in one call");
  assert.equal(answer.cursor, null);
  assert.deepEqual(order, ["other", "grep"], "the second read is answered while the first grep is still going");
});

test("a partial grep with no match yet says it is not a final answer, on both paths", { skip }, async () => {
  const notes = Array.from({ length: 3 }, (_, n) => [`big/${n}.md`, `${"x".repeat(Math.ceil(GREP_BYTES_PER_CALL / 2) + 1)}\n`]);
  const ws = await seeded(notes);
  const { rules, overrides } = parsedRules(RULES);
  const fromObject = await toolGrepNotes({ objectGrep: grepFor(ws, READERS.owner) }, "private", rules, overrides, { grep: "needle" });
  const out = fromObject.content.map((part) => part.text).join("\n");
  assert.match(out, /^\(no lines match "needle" yet; read 2 of 3 notes, 1 not read, so this is not a final answer\)/, out);
  assert.match(out, /\[more: 1 note not read yet; call search again/, out);
  const done = await toolGrepNotes({ objectGrep: grepFor(ws, READERS.owner) }, "private", rules, overrides, { grep: "needle", cursor: "big/1.md" });
  const last = done.content.map((part) => part.text).join("\n");
  assert.match(last, /^\(no lines match "needle"; read 1 of 1 note from the cursor\)/, last);
  assert.doesNotMatch(last, /not a final answer/, last);
});

test("a grep lets other reads in at least every 50 notes or 512 KB (SUPA-213)", () => {
  // Prod re-read after #766 (200 notes / 2 MB slices): other @supa reads waited 276-424 ms during a whole-workspace grep.
  // Local workerd, 4,400 notes: a small read during the grep waited ~48 ms at 200 / 2 MB and ~16 ms at 50 / 512 KB.
  assert.ok(GREP_SLICE_NOTES <= 50, `slice is ${GREP_SLICE_NOTES} notes`);
  assert.ok(GREP_SLICE_BYTES <= 512 * 1024, `slice is ${GREP_SLICE_BYTES} bytes`);
});
