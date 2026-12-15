import test from "node:test";
import assert from "node:assert/strict";
import { routingSnapshot } from "../src/projects/routingSnapshot.js";

test("routing snapshot follows lifecycle current steps, approvals and parked holds", () => {
  const csv =
    `id,step,type,owner,approvers,approved,state,waiting_on\n` +
    `a,Build,blocking,Alice,Bea; Cal,Bea,active,\n` +
    `b,Verify 1,verification,Dee,Eli,,waiting,Ops\n` +
    `c,Verify 2,verification,Fox,Gus,,waiting,\n` +
    `d,Later,blocking,Hana,Ian,,waiting,\n`;
  assert.deepEqual(routingSnapshot(csv), [{ step: "a", owner: "Alice", waitingOn: "", approvers: ["Cal"] }]);
  const verification = csv.replace("active", "done");
  assert.deepEqual(
    routingSnapshot(verification).map((row) => row.step),
    ["b", "c"],
  );
  assert.equal(routingSnapshot(verification)[0].waitingOn, "Ops");
  assert.deepEqual(routingSnapshot(verification.replace("waiting,Ops", "parked,Ops")), []);
});

test("routing snapshot rejects missing and duplicate step ids", () => {
  assert.throws(() => routingSnapshot("id,step\n,Work\n"), /missing step id/);
  assert.throws(() => routingSnapshot("id,step\nx,Work\nx,Again\n"), /duplicate step id/);
});

test("failed verification routes repair to the builder while retaining independent waits", () => {
  const csv =
    "id,step,type,owner,builder,approvers,approved,state,waiting_on\n" +
    "verify,Verify,verification,Reviewer,Builder,QA; Security,QA,failed,Security\n";
  assert.deepEqual(routingSnapshot(csv), [
    { step: "verify", owner: "Builder", waitingOn: "Security", approvers: [] },
  ]);
  assert.equal(routingSnapshot(csv.replace("Reviewer,Builder", "Reviewer,"))[0].owner, "Reviewer");
});
