/**
 * The meeting summaries' setup note (`src/meetings/summarySetup.js`): `@context-lc ai/production/meeting-summaries.md`,
 * read by the gateway itself through the caller's own reach in the pin, without Tex's code. Only what a summary uses
 * is read (`summarize.js` `summaryPrompts`): `models.main`, the body, and the version. A valid note parses to the
 * model, prompt and version recorded here, which Tex's setup reader gave for the same note.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `parseSummarySetup` hashing the body instead of the whole note: "a valid note parses to the expected model, prompt and version" fails.
 * 2. `orient/globalNote.js` `readFrom` skipping `canSee`: "a note the pin's rules hold back is not read" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { MEETING_SUMMARIES_SETUP_PATH, parseSummarySetup, readSummarySetup } from "../src/meetings/summarySetup.js";
import { draftSummary, summaryPrompts } from "../src/meetings/summarize.js";
import { modelConfig } from "../src/models/client.js";
import { PINNED_CONTEXT_NAME } from "../src/orient/globalNote.js";
import { PRE_PARSED_RULES, PRIVACY_KEY, PrivacyOverrides } from "../src/privacy/engine.js";

const NOTE =
  "---\njob: meeting-summaries\nmodels:\n  main: anthropic/claude-sonnet-5-5\n---\n\n" +
  "Why this note exists.\n\n## Write\n\nWRITE-WORDS\n\n## Check\n\nCHECK-WORDS\n";

function reach(notes, { rules = [{ prefix: "ai", vis: "team" }], member = true } = {}) {
  const opened = [];
  const pin = {
    get: async (key) =>
      key === PRIVACY_KEY ? { etag: "r", [PRE_PARSED_RULES]: { rules, overrides: new PrivacyOverrides() } } : key in notes ? { etag: "e", text: async () => notes[key] } : null,
    head: async () => null,
    list: async () => ({ objects: [] }),
  };
  return {
    opened,
    reach: {
      contexts: member ? [{ name: PINNED_CONTEXT_NAME }] : [],
      openPinned: async () => (opened.push("pin"), { store: pin, session: { scope: "team" } }),
    },
  };
}

test("the path is the meeting summaries' setup note", () => {
  assert.equal(MEETING_SUMMARIES_SETUP_PATH, "ai/production/meeting-summaries.md");
});

test("a valid note parses to its model, prompt and version", async () => {
  const ours = await parseSummarySetup(NOTE);
  // The values Tex's setup reader gave for this note, recorded as the fixture's expected parse.
  assert.deepEqual(ours, { model: "anthropic/claude-sonnet-5-5", prompt: "Why this note exists.\n\n## Write\n\nWRITE-WORDS\n\n## Check\n\nCHECK-WORDS", version: "db7a04af88f1" });
  assert.deepEqual(summaryPrompts(ours), { model: "anthropic/claude-sonnet-5-5", write: "WRITE-WORDS", check: "CHECK-WORDS", version: "db7a04af88f1" });
  assert.equal(summaryPrompts(ours).write, "WRITE-WORDS");
  assert.equal(summaryPrompts(ours).check, "CHECK-WORDS");
  assert.match(ours.version, /^[0-9a-f]{12}$/);
});

test("a note with no usable model, no body or unreadable front matter is no setup", async () => {
  for (const raw of [
    null,
    "",
    "just words",
    "---\njob: meeting-summaries\n---\n\nwords",
    "---\nmodels:\n  main: anthropic/claude-sonnet-5-5\n---\n\n   \n",
    "---\nmodels:\n  main: x\n  main: y\n---\n\nwords",
    "---\nmodels: [a, b]\n---\n\nwords",
    `---\nmodels:\n  main: anthropic/claude-sonnet-5-5\n---\n\n${"x".repeat(40_001)}`,
  ]) {
    assert.equal(await parseSummarySetup(raw), null, JSON.stringify(raw?.slice?.(0, 60)));
  }
  assert.deepEqual(summaryPrompts(null), summaryPrompts(await parseSummarySetup("just words")));
});

test("the note is read through the pin, and a missing one is null", async () => {
  const found = reach({ [MEETING_SUMMARIES_SETUP_PATH]: NOTE });
  assert.deepEqual(await readSummarySetup(found.reach), await parseSummarySetup(NOTE));
  assert.deepEqual(found.opened, ["pin"]);
  assert.equal(await readSummarySetup(reach({}).reach), null);
});

test("a caller with no reach into the pin reads nothing, and nothing is opened", async () => {
  const outside = reach({ [MEETING_SUMMARIES_SETUP_PATH]: NOTE }, { member: false });
  assert.equal(await readSummarySetup(outside.reach), null);
  assert.deepEqual(outside.opened, []);
  const broken = { contexts: [{ name: PINNED_CONTEXT_NAME }], openPinned: async () => { throw new Error("down"); } };
  assert.equal(await readSummarySetup(broken), null);
});

test("a note the pin's rules hold back is not read", async () => {
  const rules = [{ prefix: "ai", vis: "private" }];
  const held = reach({ [MEETING_SUMMARIES_SETUP_PATH]: NOTE }, { rules });
  assert.equal(await readSummarySetup(held.reach), null);
});

test("a benchmark outside this repository can still run the write and the check", async () => {
  const systems = [];
  const fetchImpl = async (_url, init) => {
    systems.push(JSON.stringify(JSON.parse(init.body).system));
    const input = { summary: ["They agreed on the budget."], decisions: [], tables: [], chart: null, action_items: [], open_questions: [] };
    const content = [{ type: "tool_use", id: "toolu_1", name: "write_meeting_summary", input }];
    return new Response(JSON.stringify({ content, stop_reason: "tool_use", usage: { input_tokens: 9, output_tokens: 2 } }), { headers: { "content-type": "application/json" } });
  };
  const config = modelConfig({ AI_GATEWAY_ACCOUNT_ID: "0".repeat(32), AI_GATEWAY_ID: "bench", AI_GATEWAY_TOKEN: "not-a-real-token-0000" });
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const prompts = summaryPrompts(await parseSummarySetup(NOTE));
  const output = await draftSummary("## Transcript\n\n**[00:00:01] Mara** \u2014 The budget is fine.", { today: "2026-10-08" }, config, { fetchImpl }, usage, prompts);
  assert.match(JSON.stringify(output), /agreed on the budget/);
  assert.match(systems[0], /WRITE-WORDS/);
  assert.match(systems[1], /CHECK-WORDS/);
  assert.deepEqual([systems.length, usage.input, usage.output], [2, 18, 4]);
});
