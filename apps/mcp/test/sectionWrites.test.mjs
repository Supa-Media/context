/**
 * Changing part of a note: one section, or find-and-replace edits (`src/tools/notes/writePart.js`;
 * `docs/decisions/gateway-protocol/section-reads.md`).
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted:
 *
 * 1. The section hash ignored (`unchanged` forced false): "a section write lands after an edit elsewhere" fails.
 * 2. The stale check skipped (`stale` forced false): "a section changed since it was read is refused" fails.
 * 3. Multiple matches allowed: "an edit that matches twice is refused, naming both lines" fails.
 * 4. The comment-anchor check removed: "an edit that would remove a comment's anchor is refused" fails.
 * 5. Everything from the first machine block on treated as the block: the "comments in the middle" tests fail.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { replaceText } from "@context/collaboration";
import { callTool } from "../src/tools/dispatch.js";
import { shrinkRefusal } from "../src/tools/partialEtag.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }, { prefix: "private", visibility: "private" }], notes: [] };

const NOTE = [
  "# Plan",
  "",
  "## Goals",
  "",
  "- Ship it",
  "",
  "## Risks",
  "",
  "Legal may slip. Legal is slow.",
  "",
  "## Decisions",
  "",
  "We chose <!--c:k7f2-->Friday<!--/c:k7f2-->.",
  "",
  "```comments",
  'k7f2 "Friday"',
  "- 2026-09-27T07:30:12Z Codex: sure?",
  "```",
].join("\n");

async function storeWith(notes) {
  const raw = createMemoryStore();
  for (const [key, body] of Object.entries(notes)) await raw.put(key, body);
  return withPrivacyAuthority(withServedTree(raw), { rules: RULES });
}

const text = (result) => result.content.map((part) => part.text).join("");
const etagOf = (result) => /^etag: (\S+)$/m.exec(text(result))?.[1];
async function bodyNow(store, path = "projects/plan.md") {
  const read = await callTool("read_note", { path }, store, "team");
  return text(read).slice(text(read).indexOf("\n\n") + 2);
}

test("a section read, changed and written back replaces just that section", async () => {
  const store = await storeWith({ "projects/plan.md": NOTE });
  const read = await callTool("read_note", { path: "projects/plan.md", section: "Risks" }, store, "team");
  const written = await callTool("write_note", { path: "projects/plan.md", section: "Risks", content: "## Risks\n\nNone left.", expected_etag: etagOf(read) }, store, "team");
  assert.notEqual(written.isError, true, text(written));
  const after = await bodyNow(store);
  assert.match(after, /## Risks\n\nNone left\.\n\n## Decisions/);
  assert.match(after, /- Ship it/);
  assert.match(after, /```comments\nk7f2/);
});

test("a section write lands after an edit elsewhere, and is refused when its own section changed", async () => {
  const store = await storeWith({ "projects/plan.md": NOTE });
  const read = await callTool("read_note", { path: "projects/plan.md", section: "Risks" }, store, "team");
  const other = await callTool("write_note", { path: "projects/plan.md", edits: [{ old: "- Ship it", new: "- Ship it soon" }] }, store, "team");
  assert.notEqual(other.isError, true, text(other));
  const landed = await callTool("write_note", { path: "projects/plan.md", section: "Risks", content: "## Risks\n\nFew.", expected_etag: etagOf(read) }, store, "team");
  assert.notEqual(landed.isError, true, text(landed));
  assert.match(await bodyNow(store), /- Ship it soon[\s\S]*## Risks\n\nFew\./);

  const again = await callTool("read_note", { path: "projects/plan.md", section: "Risks" }, store, "team");
  await callTool("write_note", { path: "projects/plan.md", edits: [{ old: "Few.", new: "Some." }] }, store, "team");
  const refused = await callTool("write_note", { path: "projects/plan.md", section: "Risks", content: "## Risks\n\nMine.", expected_etag: etagOf(again) }, store, "team");
  assert.equal(refused.isError, true);
  assert.match(text(refused), /this section changed since you read it[\s\S]*Some\./);
  assert.doesNotMatch(text(refused), /Ship it/, "only the section comes back, never the whole note");
  const noEtag = await callTool("write_note", { path: "projects/plan.md", section: "Risks", content: "## Risks\n\nMine." }, store, "team");
  assert.match(text(noEtag), /needs the etag its section read gave/);
});

test("append and prepend add to a section without an etag", async () => {
  const store = await storeWith({ "projects/plan.md": NOTE });
  assert.notEqual((await callTool("write_note", { path: "projects/plan.md", section: "Goals", insert: "append", content: "- Tell people" }, store, "team")).isError, true);
  assert.notEqual((await callTool("write_note", { path: "projects/plan.md", section: "Decisions", insert: "prepend", content: "Latest first." }, store, "team")).isError, true);
  const after = await bodyNow(store);
  assert.match(after, /- Ship it\n- Tell people\n\n## Risks/);
  assert.match(after, /## Decisions\nLatest first\.\n\nWe chose/);
});

test("an edit must match once: zero or two matches change nothing and say where", async () => {
  const store = await storeWith({ "projects/plan.md": NOTE });
  const none = await callTool("write_note", { path: "projects/plan.md", edits: [{ old: "Tuesday", new: "x" }] }, store, "team");
  assert.match(text(none), /edit 1: 0 matches/);
  const twice = await callTool("write_note", { path: "projects/plan.md", edits: [{ old: "Legal", new: "Counsel" }] }, store, "team");
  assert.match(text(twice), /edit 1: 2 matches in the note, at L9, L9/);
  const scoped = await callTool("write_note", { path: "projects/plan.md", section: "Goals", edits: [{ old: "Legal", new: "x" }] }, store, "team");
  assert.match(text(scoped), /0 matches for its old text in that section/);
  const all = await callTool("write_note", { path: "projects/plan.md", edits: [{ old: "Legal", new: "Counsel", replace_all: true }, { old: "- Ship it", new: "- Ship" }] }, store, "team");
  assert.notEqual(all.isError, true, text(all));
  const after = await bodyNow(store);
  assert.match(after, /Counsel may slip\. Counsel is slow\./);
  assert.match(after, /^- Ship$/m);
  const halfway = await callTool("write_note", { path: "projects/plan.md", edits: [{ old: "- Ship", new: "- Go" }, { old: "nowhere", new: "x" }] }, store, "team");
  assert.equal(halfway.isError, true);
  assert.match(await bodyNow(store), /^- Ship$/m, "all or nothing");
});

test("an edit never reaches the comments block, and may not remove a comment's anchor", async () => {
  const store = await storeWith({ "projects/plan.md": NOTE });
  const block = await callTool("write_note", { path: "projects/plan.md", edits: [{ old: "Codex: sure?", new: "gone" }] }, store, "team");
  assert.match(text(block), /0 matches/);
  const anchor = await callTool("write_note", { path: "projects/plan.md", edits: [{ old: "<!--c:k7f2-->Friday<!--/c:k7f2-->", new: "Monday" }] }, store, "team");
  assert.match(text(anchor), /comment's anchor/);
  const inside = await callTool("write_note", { path: "projects/plan.md", edits: [{ old: "Friday<!--/c", new: "Monday<!--/c" }] }, store, "team");
  assert.notEqual(inside.isError, true, text(inside));
});

// Text added after a note's comments leaves the block in the middle (Dev, 2026-12-22: two links below one would not change).
const BLOCK = ["```comments", 'k7f2 "Friday"', "- 2026-09-27T07:30:12Z Codex: sure? old-link", "```"].join("\n");
const MAIL = ["```mail", "- 2026-09-27T07:30:12Z Codex -> everyone: old-link", "```"].join("\n");
const MIDDLE = `# Plan\n\nWe chose <!--c:k7f2-->Friday<!--/c:k7f2-->.\n\n${BLOCK}\n\nSee old-link here.\n\n## Later\n\nAnd old-link again.\n\n${MAIL}\n`;
const write = (store, args) => callTool("write_note", { path: "projects/plan.md", ...args }, store, "team");

test("comments in the middle: an edit reaches the text below them, and never the block itself", async () => {
  const store = await storeWith({ "projects/plan.md": MIDDLE });
  const twice = await write(store, { edits: [{ old: "old-link", new: "x" }] });
  assert.match(text(twice), /2 matches in the note, at L10, L14/);
  const one = await write(store, { edits: [{ old: "See old-link here", new: "See new-link here" }] });
  assert.notEqual(one.isError, true, text(one));
  const all = await write(store, { edits: [{ old: "Friday<", new: "Monday<" }, { old: "old-link", new: "new-link", replace_all: true }] });
  assert.notEqual(all.isError, true, text(all));
  assert.equal(await bodyNow(store), MIDDLE.replace("Friday<", "Monday<").replace("See old-link", "See new-link").replace("And old-link", "And new-link"));
  assert.match(text(await write(store, { edits: [{ old: "Codex: sure?", new: "gone" }] })), /0 matches/);
  assert.match(text(await write(store, { edits: [{ old: "```\n\nSee", new: "See" }] })), /0 matches/, "a match never runs out of the block");
});

test("comments in the middle: a section goes on below them for an edit and an append, and a replace takes no block", async () => {
  const store = await storeWith({ "projects/plan.md": MIDDLE });
  const inSection = await write(store, { section: "Plan", edits: [{ old: "See old-link", new: "See new-link" }] });
  assert.notEqual(inSection.isError, true, text(inSection));
  assert.notEqual((await write(store, { section: "Later", insert: "append", content: "Last words." })).isError, true);
  const read = await callTool("read_note", { path: "projects/plan.md", section: "Plan" }, store, "team");
  assert.match(text(read), /^more: lines: "4-15" /m, text(read));
  const later = await callTool("read_note", { path: "projects/plan.md", section: "Later" }, store, "team");
  const replaced = await write(store, { section: "Later", content: "## Later\n\nDone.", expected_etag: etagOf(later) });
  assert.notEqual(replaced.isError, true, text(replaced));
  assert.equal(await bodyNow(store), MIDDLE.replace("See old-link", "See new-link").replace("And old-link again.", "Done."));
});

test("comments in the middle: an append lands after the text below them, before the mail that ends the note", async () => {
  const store = await storeWith({ "projects/plan.md": MIDDLE });
  const added = await write(store, { insert: "append", content: "The end." });
  assert.notEqual(added.isError, true, text(added));
  assert.equal(await bodyNow(store), MIDDLE.replace("again.\n", "again.\nThe end.\n"));
});

test("comments in the middle: the shrink guard counts the text below them", () => {
  const below = Array.from({ length: 10 }, (_, at) => `Line ${at}.`).join("\n");
  assert.match(shrinkRefusal("plan.md", `# Plan\n\n${BLOCK}\n\n${below}\n`, "# Plan\n", {}) ?? "", /would remove 10 of 11 lines/);
});

test("a part write to a note the caller cannot see is refused as a whole write would be", async () => {
  const store = await storeWith({ "private/secret.md": NOTE });
  const refused = await callTool("write_note", { path: "private/secret.md", edits: [{ old: "Friday", new: "x" }] }, store, "team");
  const read = await callTool("read_note", { path: "private/secret.md" }, store, "team");
  assert.equal(refused.isError, true);
  assert.deepEqual(refused, read);
});

function selectedVersion(store, path) {
  store.capabilities.conditionalCreate = true;
  Object.assign(store, {
    noteIdAt: async () => "row-plan",
    oneWrite: () => store,
    replaceInObject: async (name, input) => ({ served: true, result: await replaceText(store, name, input) }),
  });
  return callTool("read_note", { path }, store, "team").then((read) => `@team/row-plan:${etagOf(read)}`);
}

test("structured front matter edits preserve the body, refuse stale versions, and apply all or none", async () => {
  const path = "projects/plan.md";
  const store = await storeWith({ [path]: "---\nkind: drawing\nowner: Mia\n---\n" + NOTE, "private/plan.md": NOTE });
  const version = await selectedVersion(store, path);
  const save = (properties, extra = {}) => callTool("write_note", { path, expected_etag: version, properties, ...extra }, store, "team");
  const update = [{ key: "status", value: "active" }];
  for (const extra of [{ content: "" }, { section: "Goals" }, { path: "private/plan.md" }, { share: "anyone" }, { expected_etag: "" }]) {
    assert.equal((await save(update, extra)).isError, true);
  }
  for (const key of ["Visibility", "FOLDER", "bad key", "context_encryption", "context_encryption_key", "id", "pos", "modified"]) {
    assert.equal((await save([...update, { key, value: "new" }])).isError, true);
  }
  const result = await save(update);
  assert.notEqual(result.isError, true, text(result));
  assert.match(text(await save([{ key: "status", value: "stale" }])), /conflict/);
  const after = await bodyNow(store);
  assert.match(after, /owner: Mia\nstatus: active\n---\n# Plan/);
  assert.match(after, /<!--c:k7f2-->Friday/);
});

test("an ambiguous line break cannot turn a second property into part of a cell", async () => {
  const path = "projects/plan.md";
  const note = "---\nstatus: active\rowner: Maya\n---\n# Plan";
  const store = await storeWith({ [path]: note });
  const version = await selectedVersion(store, path);
  const patch = { path, expected_etag: version, properties: [{ key: "status", value: "done" }] };
  assert.equal((await callTool("write_note", patch, store, "team")).isError, true);
  assert.equal(await bodyNow(store, path), note);
});
