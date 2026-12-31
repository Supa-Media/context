import test from "node:test";
import assert from "node:assert/strict";
import { decisionRoute } from "../src/approvals/decisionRoute.js";
import { replayStep } from "../src/approvals/dependencyReplay.js";
import { rehearsal } from "../src/projects/rules.js";

const { rehearse } = rehearsal({ decisionRoute, replayStep });

const scope = { workspace: "team", project: "example", revision: "v1" };
const csv = "id,step,state,owner,approvers,approved,waiting_on\na,Review,active,Builder,Design; Finance,Design,Finance";
const input = { ...scope, csv };
test("a dependency and approval held by the same actor need separate evidence", () => {
  const [first] = rehearse(input);
  assert.deepEqual(
    first.waiting.map((d) => d.actor),
    ["Finance", "Finance"],
  );
  const receipts = first.waiting.map((d) => ({ ...scope, step: "a", ...d }));
  const [partial] = rehearse({ ...input, receipts: receipts.slice(1) });
  assert.equal(partial.resume, null);
  assert.deepEqual(partial.waiting, [first.waiting[0]]);
  const [ready] = rehearse({ ...input, receipts });
  assert.equal(ready.resume.owner, "Builder");
  const [retry] = rehearse({ ...input, receipts, dispatched: [ready.resume.key] });
  assert.equal(retry.resume, null);
  assert.equal(rehearse({ ...input, receipts, revision: "v2" })[0].waiting.length, 2);
});
test("no synthetic wake for a hold, missing owner, or incomplete input", () => {
  assert.deepEqual(rehearse({ ...input, csv: csv.replace("active", "parked") }), []);
  assert.throws(() => rehearse({ ...input, csv: csv.replace("Builder", "") }), /owner/);
  assert.throws(() => rehearse({ ...input, csv: csv.replace("Review", "") }), /step/);
});
