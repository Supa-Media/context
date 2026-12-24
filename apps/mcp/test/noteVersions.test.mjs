/**
 * A note's recent versions: read_note { versions: true } lists them, { version } reads one, write_note { restore } puts
 * one back as a new save (`src/tools/notes/versions.js`). Asked for by Billy and Grok Bot after a tool save wiped a
 * 64-line note to 13 lines (2026-11-28) and nothing could show what it had said. The wipe itself is closed by
 * `writeSafety.test.mjs`.
 *
 * ## Sabotage record (2026-12-01; each applied, the named test seen failing, reverted)
 *
 * 1. `restoredText` returning the version whole: "a restore keeps the comments and mail…" fails.
 * 2. `toolRestoreNoteVersion` saving with no etag check (`expected_etag` dropped): the restore is refused, and "the
 *    wiped note's 64 lines are listed, read and put back" fails.
 * 3. The restore's comment-anchor check removed: "a restore keeps the comments and mail…" fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTool } from "../src/tools/dispatch.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { restoredText } from "../src/tools/notes/versions.js";
import { translateV2Params } from "../src/tools/v2/translate.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }, { prefix: "private", visibility: "private" }], notes: [] };
const PATH = "projects/supa.md";
const LONG = ["# @supa", "", ...Array.from({ length: 62 }, (_, index) => `- standing rule ${index + 1}`)].join("\n") + "\n";
const UPDATE = ["## Update", "", ...Array.from({ length: 11 }, (_, index) => `- added line ${index + 1}`)].join("\n");

/** The suite's memory store, made able to hold a note's editing history (conditional creates), as R2 is. */
function collaborativeStore() {
  const raw = createMemoryStore();
  const put = raw.put.bind(raw);
  raw.capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true };
  raw.put = async (key, value, options) => {
    if (options?.onlyIf?.absent && (await raw.get(key))) return null;
    return put(key, value, options);
  };
  return raw;
}

async function storeWith(notes) {
  const raw = collaborativeStore();
  for (const [key, body] of Object.entries(notes)) await raw.put(key, body);
  return withPrivacyAuthority(withServedTree(raw), { rules: RULES });
}

const text = (result) => result.content.map((part) => part.text).join("");
const etagOf = (result) => /^etag: (\S+)$/m.exec(text(result))?.[1];
async function bodyNow(store, path = PATH) {
  const read = await callTool("read_note", { path }, store, "team");
  return text(read).slice(text(read).indexOf("\n\n") + 2);
}

test("the wiped note's 64 lines are listed, read and put back, and the restore is itself a version", async () => {
  const store = await storeWith({ [PATH]: LONG });
  const read = await callTool("read_note", { path: PATH }, store, "team");
  await callTool("write_note", { path: PATH, content: `${LONG}- one more\n`, expected_etag: etagOf(read) }, store, "team");
  const again = await callTool("read_note", { path: PATH }, store, "team");
  const wiped = await callTool("write_note", { path: PATH, content: UPDATE, expected_etag: etagOf(again), replace: "whole" }, store, "team");
  assert.notEqual(wiped.isError, true, text(wiped));

  const listed = await callTool("read_note", { path: PATH, versions: true }, store, "team");
  assert.notEqual(listed.isError, true, text(listed));
  const rows = text(listed).split("\n").filter((line) => line.startsWith("- "));
  assert.equal(rows.length, 3, text(listed));
  assert.match(rows[0], /· 12 lines · .* · current$/);
  assert.match(rows[1], / · 64 lines · /);
  assert.match(rows[2], / · 63 lines · /);
  const before = /^- (\S+)/.exec(rows[1])[1];

  const one = await callTool("read_note", { path: PATH, version: before }, store, "team");
  assert.notEqual(one.isError, true, text(one));
  assert.ok(text(one).endsWith(`${LONG}- one more\n`));

  const restored = await callTool("write_note", { path: PATH, restore: before }, store, "team");
  assert.notEqual(restored.isError, true, text(restored));
  assert.match(text(restored), /^restored /);
  assert.equal(await bodyNow(store), `${LONG}- one more\n`);
  const after = await callTool("read_note", { path: PATH, versions: true }, store, "team");
  assert.equal(text(after).split("\n").filter((line) => line.startsWith("- ")).length, 4, "the wipe is still there to go back to");
});

test("a restore keeps the comments and mail the note has now, and never strands a comment", async () => {
  const plain = "# Plan\n\nOld words.\n";
  const store = await storeWith({ "projects/plan.md": plain });
  const read = await callTool("read_note", { path: "projects/plan.md" }, store, "team");
  const commented = "# Plan\n\nNew <!--c:k7f2-->words<!--/c:k7f2-->.\n\n```comments\nk7f2 \"words\"\n- 2026-09-27T07:30:12Z Codex: sure?\n```\n";
  const saved = await callTool("write_note", { path: "projects/plan.md", content: commented, expected_etag: etagOf(read) }, store, "team");
  assert.notEqual(saved.isError, true, text(saved));
  const listed = await callTool("read_note", { path: "projects/plan.md", versions: true }, store, "team");
  const oldest = /^- (\S+)/.exec(text(listed).split("\n").filter((line) => line.startsWith("- ")).at(-1))[1];
  const restored = await callTool("write_note", { path: "projects/plan.md", restore: oldest }, store, "team");
  assert.equal(restored.isError, true);
  assert.match(text(restored), /leave the comment's thread hanging/);
  assert.equal(await bodyNow(store, "projects/plan.md"), commented, "nothing was written");
  // A version whose anchor is still there goes back with the note's comments and mail as they are now.
  const middle = await callTool("read_note", { path: "projects/plan.md" }, store, "team");
  const later = commented.replace("New <!--c:k7f2-->words<!--/c:k7f2-->.", "New <!--c:k7f2-->words<!--/c:k7f2-->, wiped.");
  await callTool("write_note", { path: "projects/plan.md", content: later, expected_etag: etagOf(middle) }, store, "team");
  const withReply = await callTool("read_note", { path: "projects/plan.md" }, store, "team");
  const replied = later.replace("Codex: sure?\n", "Codex: sure?\n- 2026-09-28T07:30:12Z Dev: yes\n");
  await callTool("write_note", { path: "projects/plan.md", content: replied, expected_etag: etagOf(withReply) }, store, "team");
  const versions = await callTool("read_note", { path: "projects/plan.md", versions: true }, store, "team");
  const first = /^- (\S+)/.exec(text(versions).split("\n").filter((line) => line.startsWith("- "))[2])[1];
  const back = await callTool("write_note", { path: "projects/plan.md", restore: first }, store, "team");
  assert.notEqual(back.isError, true, text(back));
  assert.equal(await bodyNow(store, "projects/plan.md"), commented.replace("Codex: sure?\n", "Codex: sure?\n- 2026-09-28T07:30:12Z Dev: yes\n"));
});

test("a restore puts comments in the middle of a note back where they were, and the text below them once", () => {
  const block = (reply) => `\`\`\`comments\nk7f2 "words"\n- 2026-09-27T07:30:12Z Codex: ${reply}\n\`\`\``;
  const note = (reply, below) => `# Plan\n\nWords.\n\n${block(reply)}\n\n${below}\n`;
  assert.equal(restoredText(note("sure?", "Old below."), note("yes", "New below.")), note("yes", "Old below."));
  assert.equal(restoredText("# Plan\n\nBefore.\n", note("yes", "New below.")), `# Plan\n\nBefore.\n\n${block("yes")}\n`);
  assert.equal(restoredText(note("sure?", "Old below."), "# Plan\n"), "# Plan\n\nWords.\n\nOld below.\n");
});

test("versions of a note this caller may not see are not found, in the same words as a read", async () => {
  const store = await storeWith({ "private/secret.md": LONG });
  const read = await callTool("read_note", { path: "private/secret.md" }, store, "team");
  const listed = await callTool("read_note", { path: "private/secret.md", versions: true }, store, "team");
  const restored = await callTool("write_note", { path: "private/secret.md", restore: "c2.x.r1" }, store, "team");
  assert.equal(listed.isError, true);
  assert.equal(restored.isError, true);
  assert.equal(text(listed), text(read));
  assert.equal(text(restored), text(read));
});

test("fetch passes versions and version through to read_note", () => {
  const listed = translateV2Params({ name: "fetch", arguments: { id: PATH, args: { versions: true } } });
  assert.deepEqual(listed.params.arguments, { path: PATH, versions: true });
  const one = translateV2Params({ name: "fetch", arguments: { id: PATH, args: { version: "c2.d.r1" } } });
  assert.deepEqual(one.params.arguments, { path: PATH, version: "c2.d.r1" });
});
