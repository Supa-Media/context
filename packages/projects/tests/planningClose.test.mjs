// The planning step's own rule with a host made of plain functions: no gateway, store or session. The whole path, through
// the Worker, is `apps/mcp/test/planningClose.test.mjs`.
import test from "node:test";
import assert from "node:assert/strict";

import { closePlanning, planningFactsReady, samePlanningFacts } from "../planningClose.js";
import { parseSheet } from "../../shared/src/sheetCsv.cjs";

const ABOUT = "projects/orbit/about.md";
const note = (builder = "Forge", body = "Plan.") => `---\npriority: P2\nestimate: 3 hours\nbuilder: ${builder}\n---\n# Orbit\n\n${body}\n`;
const sheet = (codeOwner = "Forge") => `id,step,type,owner,done when,state,by,at,link
fields,Planning,blocking,Forge,"Estimate, priority and builder are recorded",waiting,,,
code,Code complete,blocking,${codeOwner},every PR is merged,waiting,,,
`;
const reader = {
  lifecycleSteps: (csv) => parseSheet(csv).rows.map((row) => ({ ...row, doneWhen: row["done when"], builder: "", waitingOn: "", approvers: [], selfReview: [] })),
  currentSteps: (steps) => steps.slice(0, 1),
  plainName: (name) => name.trim(),
};

/** Runs the close and says what the host was asked for, in order. */
async function run(over = {}) {
  const asked = [];
  const says = (name, answer) => (...args) => {
    asked.push(name);
    return typeof answer === "function" ? answer(...args) : answer;
  };
  const saved = [];
  const host = {
    isProject: async () => true, readSheet: async () => ({ text: sheet(), etag: "s1" }), readNote: async () => ({ text: note(), etag: "n1" }),
    isOn: async () => true, stillCurrent: () => true, save: async (...args) => (saved.push(args), "closed"), ...over,
  };
  const outcome = await closePlanning(ABOUT, { ...Object.fromEntries(Object.entries(host).map(([name, answer]) => [name, says(name, answer)])), reader, now: () => 0 });
  return { outcome, asked, saved };
}

test("a planned project closes its planning row, on the sheet version it read", async () => {
  const { outcome, asked, saved } = await run();
  assert.equal(outcome, "closed");
  assert.deepEqual(asked, ["isProject", "readSheet", "readNote", "stillCurrent", "isOn", "save"], "the note is read last, just before the write");
  assert.deepEqual(saved, [[{ update: { match: { id: "fields" }, set: { state: "done", by: "Context", at: "1970-01-01T00:00:00.000Z", link: ABOUT } } }, "s1"]]);
});

test("nothing is written when a rule holds the row open, and each says why", async () => {
  const cases = [
    ["nothing", { isProject: async () => false }],
    ["nothing", { readSheet: async () => null }],
    ["no_note", { readNote: async () => null }],
    ["typing", { stillCurrent: () => false }],
    ["builder", { readNote: async () => ({ text: note("TBD (ask Ada)"), etag: "n1" }) }],
    ["code_owner", { readSheet: async () => ({ text: sheet("Ada"), etag: "s1" }) }],
    ["app_off", { isOn: async () => false }],
  ];
  for (const [reason, over] of cases) {
    const { outcome, saved } = await run(over);
    assert.deepEqual([outcome, saved], [reason, []]);
  }
});

test("the host's own answer to the save is passed on", async () => {
  assert.equal((await run({ save: async () => "changed" })).outcome, "changed");
});

test("only the three facts count: a note is ready with all of them, and other edits are no change", () => {
  assert.equal(planningFactsReady(note()), true);
  assert.equal(planningFactsReady(note("none")), false);
  assert.equal(samePlanningFacts(note(), note("Forge", "More words.")), true);
  assert.equal(samePlanningFacts(note(), note("Ada")), false);
});
