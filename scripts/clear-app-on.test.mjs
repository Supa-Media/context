/** `clear-app-on.mjs`: a dry run unless told, every workspace once, one never written, totals only, and a list cut short refused. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { clearOn, workspaces } from "./clear-app-on.mjs";

const PAGES = { null: { ids: ["w0", "w1", "w2"], cursor: "c1", done: false }, c1: { ids: ["w3", "w2"], cursor: "c2", done: true } };

function world(answers, left = "w0") {
  const sent = [];
  const call = (name, args) => {
    if (name.endsWith(":workspacesPage")) return PAGES[args.cursor];
    if (name.endsWith(":workspaceBySlug")) return args.slug === "orbit" ? left : null;
    sent.push([args.workspaceId, args.operation.kind, args.operation.appId, args.operation.dryRun]);
    const answer = answers[args.workspaceId];
    if (answer === undefined) throw new Error(`secret words about ${args.workspaceId}`);
    return { kind: "contextAppCleared", outcome: answer[0], uses: answer[1], told: !args.operation.dryRun };
  };
  return { sent, call };
}

const FOUND = { w0: ["recorded", ["lifecycle", "alerts"]], w1: ["recorded", ["lifecycle", "steps"]], w2: ["undecided", null] };

test("a dry run asks each workspace once and says only totals, the one left alone apart", () => {
  const { sent, call } = world(FOUND);
  const totals = clearOn(call, "projects", { except: "orbit" });
  assert.deepEqual(sent, ["w0", "w1", "w2", "w3"].map((id) => [id, "contextAppClear", "projects", true]));
  assert.deepEqual(totals, {
    cleared: false, except: { outcome: "recorded", uses: ["lifecycle", "alerts"] }, workspaces: 3,
    undecided: 1, recorded: 1, turnedOn: 0, turnedOff: 0, unreadable: 0, unanswered: 0, told: 0, failed: 1, using: 1, useUnknown: 1, uses: { lifecycle: 1, steps: 1 },
  });
  assert.ok(!/w\d|secret/.test(JSON.stringify(totals)));
});

test("only clear writes, and never the one left alone", () => {
  const { sent, call } = world({ ...FOUND, w3: ["turnedOff", []] });
  assert.equal(clearOn(call, "projects", { except: "orbit", clear: true }).told, 3);
  assert.deepEqual(sent.map(([id, , , dry]) => [id, dry]), [["w0", true], ["w1", false], ["w2", false], ["w3", false]]);
});

test("nothing is asked when the workspace to leave alone is not one of them", () => {
  const { sent, call } = world(FOUND);
  assert.throws(() => clearOn(call, "projects", { except: "nobody", clear: true }), { message: "the workspace to leave alone was not found" });
  assert.throws(() => clearOn(world(FOUND, "w9").call, "projects", { except: "orbit", clear: true }), { message: "the workspace to leave alone was not found" });
  assert.deepEqual(sent, []);
});

test("a list of workspaces cut short is refused, without the CLI's words", () => {
  const refused = { message: "listing the workspaces failed" };
  assert.throws(() => workspaces(() => { throw new Error("secret"); }), refused);
  assert.throws(() => workspaces(() => ({ ids: ["w1"], cursor: "same", done: false })), refused);
  assert.throws(() => workspaces(() => null), refused);
});
