/**
 * A write that adds to a note never replaces it, and a whole save that would remove most of a note is refused
 * (`src/tools/notes/writeBody.js`, `src/tools/partialEtag.js`; `docs/decisions/gateway-protocol/section-reads.md`).
 *
 * The bug (Sentry, 2026-11-28): `write_note { path, content, insert: "append" }` with no section was taken as a
 * whole-note save, since only `section` or `edits` made a write a part write, and `insert` was dropped without a
 * word. A 64-line note became the 13 lines meant to be added, three times on one note, and the shrink guard,
 * which then looked only at notes of 16,000 characters or more, never saw it.
 *
 * ## Sabotage record
 *
 * Run against the unfixed code (main at 8b34d808) before the fix, then with temporary local edits, reverted:
 *
 * 1. Unfixed code: "the bug, replayed: append with no section adds to the end" fails (the note was 13 lines, the
 *    64 old lines gone), and "a whole save that would remove most of a 64-line note is refused" fails (the save
 *    landed). "prepend with no section" and the batch test fail too.
 * 2. `writesPart` without its insert clause: the replay and prepend tests fail, the note cut to 13 lines.
 * 3. `shrinkRefusal`'s line rule removed: "a whole save that would remove most…" and the batch test fail.
 * 4. `insertIntoBody` appending at the note's very end: the replay test fails, the new lines inside the comments block.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTool } from "../src/tools/dispatch.js";
import { saveMany } from "../src/tools/v2/saveMany.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] };

/** 64 lines, every one of them with words in it. */
const LOG = ["# Build log", ...Array.from({ length: 63 }, (_, at) => `- step ${at + 1} done`)];
const NEW = Array.from({ length: 13 }, (_, at) => `- new step ${at + 1}`).join("\n");
const COMMENTS = ["", "```comments", 'k7f2 "step 3"', "- 2026-11-28T07:30:12Z Codex: sure?", "```"];

async function storeWith(notes) {
  const raw = createMemoryStore();
  for (const [key, body] of Object.entries(notes)) await raw.put(key, body);
  return withPrivacyAuthority(withServedTree(raw), { rules: RULES });
}

const text = (result) => result.content.map((part) => part.text).join("");
async function bodyNow(store, path) {
  const read = await callTool("read_note", { path }, store, "team");
  return text(read).slice(text(read).indexOf("\n\n") + 2);
}

test("the bug, replayed: append with no section adds to the end of the body, before the machine blocks", async () => {
  const note = [...LOG.slice(0, 3), "<!--c:k7f2-->- step 3 done<!--/c:k7f2-->", ...LOG.slice(4), ...COMMENTS, ""].join("\n");
  const store = await storeWith({ "projects/log.md": note });
  const written = await callTool("write_note", { path: "projects/log.md", content: NEW, insert: "append" }, store, "team");
  assert.notEqual(written.isError, true, text(written));
  const after = await bodyNow(store, "projects/log.md");
  for (const line of LOG.slice(4)) assert.ok(after.includes(line), `kept ${line}`);
  assert.match(after, /^# Build log\n/);
  assert.match(after, /- step 63 done\n- new step 1\n[\s\S]*- new step 13\n\n```comments\nk7f2 "step 3"\n- 2026-11-28T07:30:12Z Codex: sure\?\n```\n$/);
  assert.match(after, /<!--c:k7f2-->/, "the comment's anchor stays");
});

test("prepend with no section goes after the front matter and the title", async () => {
  const note = ["---", "status: active", "---", "", "# Build log", "", ...LOG.slice(1), ""].join("\n");
  const store = await storeWith({ "projects/log.md": note, "projects/bare.md": "First line.\nSecond line.\n" });
  const written = await callTool("write_note", { path: "projects/log.md", content: "Latest first.", insert: "prepend" }, store, "team");
  assert.notEqual(written.isError, true, text(written));
  assert.match(await bodyNow(store, "projects/log.md"), /^---\nstatus: active\n---\n\n# Build log\n\nLatest first\.\n\n- step 1 done\n[\s\S]*- step 63 done\n$/);
  const bare = await callTool("write_note", { path: "projects/bare.md", content: "Zeroth line.", insert: "prepend" }, store, "team");
  assert.notEqual(bare.isError, true, text(bare));
  assert.equal(await bodyNow(store, "projects/bare.md"), "Zeroth line.\n\nFirst line.\nSecond line.\n");
});

test("append to a note that does not exist yet creates it", async () => {
  const store = await storeWith({});
  const written = await callTool("write_note", { path: "projects/new.md", content: "- first", insert: "append" }, store, "team");
  assert.notEqual(written.isError, true, text(written));
  assert.equal(await bodyNow(store, "projects/new.md"), "- first");
});

test("a whole save that would remove most of a 64-line note is refused, and says how much", async () => {
  const store = await storeWith({ "projects/log.md": `${LOG.join("\n")}\n` });
  const refused = await callTool("write_note", { path: "projects/log.md", content: NEW }, store, "team");
  assert.equal(refused.isError, true);
  assert.match(text(refused), /would remove 51 of 64 lines/);
  assert.match(text(refused), /Nothing was changed/);
  assert.match(text(refused), /insert: "append"/);
  assert.match(text(refused), /edits/);
  assert.match(text(refused), /replace: "whole"/);
  assert.equal(await bodyNow(store, "projects/log.md"), `${LOG.join("\n")}\n`);
  // insert: "replace" with no section is still a whole save, and guarded as one.
  const replace = await callTool("write_note", { path: "projects/log.md", content: NEW, insert: "replace" }, store, "team");
  assert.match(text(replace), /would remove 51 of 64 lines/);
  // Keeping half of the lines is not refused.
  const half = await callTool("write_note", { path: "projects/log.md", content: LOG.slice(0, 32).join("\n") }, store, "team");
  assert.notEqual(half.isError, true, text(half));
});

test('replace: "whole" really replaces the whole note', async () => {
  const store = await storeWith({ "projects/log.md": `${LOG.join("\n")}\n` });
  const written = await callTool("write_note", { path: "projects/log.md", content: NEW, replace: "whole" }, store, "team");
  assert.notEqual(written.isError, true, text(written));
  assert.equal(await bodyNow(store, "projects/log.md"), NEW);
});

test("a small note (under 8 lines with words) can still be rewritten whole", async () => {
  const store = await storeWith({ "projects/small.md": "# Small\n\n- one\n- two\n- three\n- four\n- five\n- six\n" });
  const written = await callTool("write_note", { path: "projects/small.md", content: "# Small\n\nDone." }, store, "team");
  assert.notEqual(written.isError, true, text(written));
  assert.equal(await bodyNow(store, "projects/small.md"), "# Small\n\nDone.");
});

test("a batch save is guarded per note, and a batch entry cannot add with insert", async () => {
  const store = await storeWith({ "projects/log.md": `${LOG.join("\n")}\n`, "projects/small.md": "# Small\n" });
  const saveOne = (one) => callTool("write_note", one, store, "team");
  const answer = await saveMany({ notes: [{ path: "projects/log.md", content: NEW }, { path: "projects/small.md", content: "# Small\n\nMore." }] }, saveOne);
  assert.match(text(answer), /1 of 2 notes saved/);
  assert.match(text(answer), /"path":"projects\/log\.md"[^\n]*would remove 51 of 64 lines/);
  assert.equal(await bodyNow(store, "projects/log.md"), `${LOG.join("\n")}\n`);
  assert.equal(await bodyNow(store, "projects/small.md"), "# Small\n\nMore.");
  // insert is never silently dropped from a batch entry: the whole list is refused, nothing saved.
  const inserting = await saveMany({ notes: [{ path: "projects/log.md", content: NEW, insert: "append" }] }, saveOne);
  assert.equal(inserting.isError, true);
  assert.match(text(inserting), /takes only path, content and expected_etag/);
  assert.equal(await bodyNow(store, "projects/log.md"), `${LOG.join("\n")}\n`);
});

test("lines in machine blocks are not counted as the note's lines (a save that leaves the mail out keeps it: noteMail.test.mjs)", async () => {
  const thread = ["```comments", ...Array.from({ length: 8 }, (_, at) => `- 2026-11-28T07:3${at}:00Z Codex: point ${at + 1}`), "```"];
  const store = await storeWith({ "projects/plan.md": ["# Plan", "", "Ship on Friday.", "", ...thread, ""].join("\n") });
  const written = await callTool("write_note", { path: "projects/plan.md", content: "# Plan\n\nShip on Monday.\n" }, store, "team");
  assert.notEqual(written.isError, true, text(written));
  assert.match(await bodyNow(store, "projects/plan.md"), /^# Plan\n\nShip on Monday\./);
});
