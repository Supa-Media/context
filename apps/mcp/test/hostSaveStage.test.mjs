// Position numbers and the ask_lead sheet are Context's own rules around a save, so they hold with every app taken out
// (SUPA-542; `src/apps/hostStages.js`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { afterAppSave } from "../src/apps/editHooks.js";
import { hostStages } from "../src/apps/hostStages.js";
import { savePipeline } from "../src/apps/saveHooks.js";
import { HEADER } from "../src/asks/decisionSheet.js";

const POSITION = "organization/positions/forge/about.md";
const BARE = "---\ntitle: Forge\n---\n# Forge\n";
const NUMBERED = "---\npos: pos-7\n---\n# Forge\n";
const store = () => {
  const asked = [];
  return { asked, env: { CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_NUMBERS: "on" }, actor: { workspaceSlug: "acme" }, objectFacts: async ({ ask }) => (asked.push(ask), ask === "positionNext" ? { n: 12 } : null) };
};
const none = { checkSave: [], prepareSave: [], sheetSaved: [] };
const alone = savePipeline(none, hostStages);

test("with no apps here a position still gets its number, and keeps it", async () => {
  const fresh = await alone.prepareNoteSave(store(), { path: POSITION, previous: null, content: BARE, stamp: true });
  assert.match(fresh.content, /^pos: pos-12$/m);
  assert.equal(fresh.afterCommit, undefined);
  const rewritten = await alone.prepareNoteSave(store(), { path: POSITION, previous: NUMBERED, content: BARE, stamp: true });
  assert.match(rewritten.content, /^pos: pos-7$/m);
  const patched = store();
  assert.deepEqual(await alone.prepareNoteSave(patched, { path: POSITION, previous: null, content: BARE, stamp: false }), { content: BARE });
  assert.deepEqual(patched.asked, []);
});

test("with no apps here an answer still can't be written by hand, only by ask_lead", async () => {
  const save = { path: "organization/decisions.csv", previous: HEADER, content: `${HEADER}d-1,,,,,,May I?,answered,yes,,,forge,,\n`, sheet: true, options: {} };
  assert.match((await alone.checkNoteSave(store(), save)).refusal, /not an answer ask_lead recorded/);
  assert.deepEqual(await alone.checkNoteSave(store(), { ...save, options: { askLead: true } }), { content: save.content });
});

test("the host's stage reads the text the apps leave, and an app's refusal stops it", async () => {
  const seen = [];
  const host = { checkSave: (_store, { content }) => (seen.push(content), { content }) };
  const app = (checkSave) => savePipeline({ ...none, checkSave: [{ run: checkSave }] }, host);
  assert.deepEqual(await app((_store, { content }) => ({ content: `${content}!` })).checkNoteSave({}, { content: "x" }), { content: "x!" });
  assert.deepEqual(await app(() => ({ refusal: "no" })).checkNoteSave({}, { content: "y" }), { refusal: "no" });
  assert.deepEqual(seen, ["x!"]);
});

test("an app save stamps a position's number after a whole save alone", () => {
  for (const [mode, asks] of [["whole", ["positionNext"]], ["selected", []], ["collaboration", []]]) {
    const s = store();
    afterAppSave(s, { workspaceSlug: "acme" }, { path: POSITION, committed: { text: BARE, etag: "e1" }, previous: null, mode, access: null, callTool: () => assert.fail() });
    assert.deepEqual(s.asked.filter((ask) => ask.startsWith("position")), asks, mode);
  }
});
