/** `keep-app-on.mjs`: a dry run unless told, every workspace once, totals only, and a list cut short refused. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { keepOn, workspaces } from "./keep-app-on.mjs";

const PAGES = { null: { ids: ["w1", "w2"], cursor: "c1", done: false }, c1: { ids: ["w3", "w2"], cursor: "c2", done: true } };

function world(outcomes) {
  const sent = [];
  const call = (name, args) => {
    if (name.endsWith(":workspacesPage")) return PAGES[args.cursor];
    sent.push(args);
    const outcome = outcomes[args.workspaceId];
    if (outcome === undefined) throw new Error(`secret words about ${args.workspaceId}`);
    return { kind: "contextAppKept", outcome, told: !args.operation.dryRun };
  };
  return { sent, call };
}

test("a dry run asks each workspace once and says only totals", () => {
  const { sent, call } = world({ w1: "used", w2: "unused" });
  const totals = keepOn(call, "projects");
  assert.deepEqual(sent.map(({ workspaceId, operation }) => [workspaceId, operation.appId, operation.dryRun]), [["w1", "projects", true], ["w2", "projects", true], ["w3", "projects", true]]);
  assert.deepEqual(totals, { recorded: false, workspaces: 3, chosen: 0, unreadable: 0, unused: 1, used: 1, unanswered: 0, told: 0, failed: 1 });
  assert.ok(!/w1|w3|secret/.test(JSON.stringify(totals)));
});

test("only --record writes", () => {
  const { sent, call } = world({ w1: "used", w2: "chosen", w3: "unanswered" });
  assert.equal(keepOn(call, "projects", { record: true }).told, 3);
  assert.ok(sent.every(({ operation }) => operation.dryRun === false));
});

test("a list of workspaces cut short is refused, without the CLI's words", () => {
  const refused = { message: "listing the workspaces failed" };
  assert.throws(() => workspaces(() => { throw new Error("secret"); }), refused);
  assert.throws(() => workspaces(() => ({ ids: ["w1"], cursor: "same", done: false })), refused);
  assert.throws(() => workspaces(() => null), refused);
});
