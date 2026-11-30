/**
 * A person's instructions note, `tex/instructions.md` (`packages/shared/src/texContract/instructionsNote.cjs`): what is
 * written reads back the same, no text is ever lost to a note this file did not write, the undo copy is set only when
 * the body changes, and a prompt sees the instructions cut visibly at the limit. Through the gateway's own tool door:
 * a save passes the etag it read, a stale one is refused, and another person on the workspace cannot write the note.
 *
 * ## Sabotage record
 *  1. `setInstructions` writing with no etag → "a note that exists wins over the copy" fails (the gateway refuses
 *     an etag-less write over a note that exists, so the second save is refused).
 *  2. `readInstructions` answering `found: false` for a note it read → "a note that exists wins over the copy" fails.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { call as mcpCall, createEgressWorld, TOKEN_MCP, TOKEN_STRANGER_CONSOLE, textOf } from "./agentEgressFixtures.mjs";

const require = createRequire(import.meta.url);
const { INSTRUCTIONS_PATH, MAX_INSTRUCTIONS, TRUNCATED_MARK, QUICK_PICKS, parseInstructionsNote, formatInstructionsNote, applyInstructionsChange, instructionsForPrompt, readInstructions, setInstructions, importInstructions } = require("../../../packages/shared/src/texContract/instructionsNote.cjs");

const line = (id) => QUICK_PICKS.find((p) => p.id === id).line;

test("lives in the person's tex/ folder", () => {
  assert.equal(INSTRUCTIONS_PATH, "tex/instructions.md");
});

test("what is written reads back the same, whatever the text holds", () => {
  for (const note of [
    { instructions: "" },
    { instructions: "Answer in French." },
    { instructions: "Answer in French.\nUse no emoji.", updates: "planOnly" },
    { instructions: "Be brief.", updates: "off", before: "Answer in French.\nbefore: |\n---\nupdates: off" },
    { instructions: "---\nupdates: off\n---", before: "" },
    { instructions: "  Spaced  \n\n\nlines ", updates: "normal" },
  ]) {
    const back = parseInstructionsNote(formatInstructionsNote(note));
    assert.equal(back.instructions, note.instructions.split("\n").map((l) => l.trim()).filter(Boolean).join("\n"));
    assert.equal(back.updates, note.updates === "normal" ? undefined : note.updates);
    assert.equal(back.before, note.before === undefined ? undefined : note.before.split("\n").map((l) => l.trim()).filter(Boolean).join("\n"));
    assert.equal(back.broken, undefined);
  }
  assert.equal(formatInstructionsNote({}), "");
});

test("never loses text: broken or foreign front matter reads whole as instructions", () => {
  assert.deepEqual(parseInstructionsNote("---\nupdates: off\nAnswer in French."), { instructions: "---\nupdates: off\nAnswer in French.", broken: true });
  assert.deepEqual(parseInstructionsNote("---\ntone: warm\n---\nBe kind."), { instructions: "---\ntone: warm\n---\nBe kind.", broken: true });
  assert.deepEqual(parseInstructionsNote("---\nupdates: loud\n---\nBe kind."), { instructions: "---\nupdates: loud\n---\nBe kind.", broken: true });
  assert.deepEqual(parseInstructionsNote("Just words, no front matter."), { instructions: "Just words, no front matter." });
  assert.deepEqual(parseInstructionsNote(null), { instructions: "" });
});

test("a change keeps the old text as the one undo copy, only when the body changes", () => {
  const one = applyInstructionsChange({}, { replace: "Answer in French." });
  assert.deepEqual(one, { instructions: "Answer in French.", before: "" });
  const two = applyInstructionsChange(one, { pick: "candid" });
  assert.deepEqual(two, { instructions: `Answer in French.\n${line("candid")}`, before: "Answer in French." });
  // The same family's pick replaces its line; a remove of a line not there changes nothing, and the undo stays.
  assert.equal(applyInstructionsChange(two, { pick: "friendly" }).instructions, `Answer in French.\n${line("friendly")}`);
  assert.deepEqual(applyInstructionsChange(two, { remove: "not there" }), two);
  // Undo puts the last text back, and the text it replaced becomes the undo (so undo twice is a redo).
  const undone = applyInstructionsChange(two, { undo: true });
  assert.deepEqual(undone, { instructions: "Answer in French.", before: `Answer in French.\n${line("candid")}` });
  assert.deepEqual(applyInstructionsChange({ instructions: "x" }, { undo: true }), { refused: "nothing_to_undo" });
  assert.deepEqual(applyInstructionsChange(two, { pick: "loud" }), { refused: "bad_request" });
  assert.deepEqual(applyInstructionsChange(two, {}), { refused: "bad_request" });
  assert.deepEqual(applyInstructionsChange(two, { clear: true }), { instructions: "", before: two.instructions });
});

test("text past the limit is refused whole when saved, and cut visibly in a prompt", () => {
  const long = "x".repeat(MAX_INSTRUCTIONS + 1);
  assert.deepEqual(applyInstructionsChange({}, { replace: long }), { refused: "too_long" });
  assert.equal(instructionsForPrompt("Be brief."), "Be brief.");
  const cut = instructionsForPrompt(long);
  assert.ok(cut.endsWith(TRUNCATED_MARK));
  assert.equal(cut.length, MAX_INSTRUCTIONS + TRUNCATED_MARK.length);
});

test("a note that exists wins over the copy; with none, the copy is the text the change applies to", async () => {
  const world = await createEgressWorld();
  try {
    const via = (name, args) => mcpCall(world.env, TOKEN_MCP, name, args);
    assert.deepEqual(await readInstructions(via), { found: false });
    assert.deepEqual(await setInstructions(via, { add: "Use no emoji." }, "Answer in French."), { ok: true, instructions: "Answer in French.\nUse no emoji." });
    const read = await readInstructions(via);
    assert.equal(read.found, true);
    assert.equal(read.instructions, "Answer in French.\nUse no emoji.");
    assert.equal(read.before, "Answer in French.");
    // The copy no longer counts once the note exists.
    assert.deepEqual(await setInstructions(via, { replace: "Be brief." }, "Stale copy."), { ok: true, instructions: "Be brief." });
    assert.deepEqual(await setInstructions(via, { undo: true }), { ok: true, instructions: "Answer in French.\nUse no emoji." });
    assert.equal((await readInstructions(via)).before, "Be brief.");
    assert.deepEqual(await setInstructions(via, { replace: "x".repeat(MAX_INSTRUCTIONS + 1) }), { ok: false, error: "too_long" });
  } finally {
    world.restore?.();
  }
});

test("a change made meanwhile is refused as changed, never overwritten", async () => {
  const world = await createEgressWorld();
  try {
    const via = (name, args) => mcpCall(world.env, TOKEN_MCP, name, args);
    await setInstructions(via, { replace: "Answer in French." });
    // Another write lands between this save's read and its write.
    let raced = false;
    const racing = async (name, args) => {
      if (name === "write_note" && !raced) {
        raced = true;
        const now = await readInstructions(via);
        await via("write_note", { path: INSTRUCTIONS_PATH, content: "Texted change.\n", expected_etag: now.etag });
      }
      return via(name, args);
    };
    const saved = await setInstructions(racing, { replace: "Page change." });
    assert.equal(saved.ok, false);
    assert.equal((await readInstructions(via)).instructions, "Texted change.");
  } finally {
    world.restore?.();
  }
});

test("another person on the workspace can neither read nor write the note", async () => {
  const world = await createEgressWorld();
  try {
    const mine = (name, args) => mcpCall(world.env, TOKEN_MCP, name, args);
    const theirs = (name, args) => mcpCall(world.env, TOKEN_STRANGER_CONSOLE, name, args);
    await setInstructions(mine, { replace: "Answer in French." });
    assert.deepEqual(await readInstructions(theirs), { found: false });
    const wrote = await theirs("write_note", { path: INSTRUCTIONS_PATH, content: "Something else.\n" });
    assert.equal(wrote.isError, true, textOf(wrote));
    assert.equal((await readInstructions(mine)).instructions, "Answer in French.");
  } finally {
    world.restore?.();
  }
});

test("the import makes the note once from the copy, and never changes one that is there", async () => {
  const world = await createEgressWorld();
  try {
    const via = (name, args) => mcpCall(world.env, TOKEN_MCP, name, args);
    assert.equal(await importInstructions(via, "  "), "empty");
    assert.equal(await importInstructions(via, "x".repeat(MAX_INSTRUCTIONS + 1)), "error");
    assert.equal(await importInstructions(via, "Answer in French."), "created");
    assert.equal(await importInstructions(via, "An older copy."), "skipped");
    const read = await readInstructions(via);
    assert.equal(read.instructions, "Answer in French.");
    assert.equal(read.before, undefined, "an import has nothing to undo");
    // A read that fails is never an overwrite: the write goes without an etag, which the gateway refuses over a note.
    const blind = async (name, args) => (name === "read_note" ? { isError: true, content: [{ type: "text", text: "failed" }] } : via(name, args));
    assert.equal(await importInstructions(blind, "An older copy."), "error");
    assert.equal((await readInstructions(via)).instructions, "Answer in French.");
  } finally {
    world.restore?.();
  }
});
