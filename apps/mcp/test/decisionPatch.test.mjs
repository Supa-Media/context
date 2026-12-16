import test from "node:test";
import assert from "node:assert/strict";
import { decisionPatch } from "../src/projects/decisionPatch.js";

const header = '"id",step,state,waiting_on,approvers,approved,link,notes\r\n';
const active = 'a,"Review",active,Finance,"Bea; Cal","Bea (9:00 ET, t_1)",previous,"line 1\r\nline ""2"""\r\n';
const later = 'b,"Publish",waiting,Ops,Dee,,,"unchanged"';
const csv = "\uFEFF" + header + active + later;
const decision = {
  csv,
  step: "a",
  expectedEtag: "1",
  currentEtag: "1",
  principal: "@cal",
  waitingOn: "Finance",
  nextWaitingOn: "Ops",
  evidence: "https://example.test/receipt",
};

test("records verified approval and evidence without rewriting other CSV data", () => {
  const expected = csv
    .replace("active,Finance", "active,Ops")
    .replace('t_1)",previous', 't_1); Cal","previous\nhttps://example.test/receipt"');
  assert.equal(decisionPatch(decision), expected);
  assert.equal(decisionPatch({ ...decision, csv: expected, waitingOn: "Ops" }), expected);
});

test("projects a waiting-only decision and handles a final empty CSV field", () => {
  const csv = "id,step,state,approvers,approved,link,waiting_on\na,Review,active,Bea,,,";
  const waiting = { ...decision, csv, principal: null, waitingOn: "", nextWaitingOn: "Finance" };
  assert.equal(
    decisionPatch(waiting),
    "id,step,state,approvers,approved,link,waiting_on\na,Review,active,Bea,,https://example.test/receipt,Finance",
  );
});

test("refuses stale, mismatched, ambiguous or unauthorized decisions", () => {
  assert.throws(() => decisionPatch({ ...decision, currentEtag: "2" }), /etag/);
  assert.throws(() => decisionPatch({ ...decision, currentEtag: "", expectedEtag: "" }), /etag/);
  assert.throws(() => decisionPatch({ ...decision, waitingOn: "Design" }), /waiting_on/);
  assert.throws(() => decisionPatch({ ...decision, principal: "Dee" }), /named approver/);
  assert.throws(() => decisionPatch({ ...decision, step: "b" }), /active lifecycle step/);
  assert.throws(() => decisionPatch({ ...decision, csv: csv + "\r\n" + active }), /active lifecycle step/);
  assert.throws(() => decisionPatch({ ...decision, csv: csv + ',"unfinished' }), /Malformed/);
});

test("evidence cannot imply a legacy approval for a different principal", () => {
  assert.throws(() => decisionPatch({ ...decision, principal: null, evidence: "Cal approved" }), /unrelated approval/);
});

test("an older sheet can record approval without adding waiting_on", () => {
  const csv = "id,step,state,approvers,approved,link\na,Review,active,Cal,,";
  const args = { ...decision, csv, waitingOn: "", nextWaitingOn: "" };
  assert.equal(decisionPatch(args),
    "id,step,state,approvers,approved,link\na,Review,active,Cal,Cal,https://example.test/receipt");
  assert.throws(() => decisionPatch({ ...args, nextWaitingOn: "Ops" }), /waiting_on/);
  assert.throws(() => decisionPatch({ ...args, csv: csv.replace(",link", ",notes") }), /columns/);
  assert.throws(() => decisionPatch({ ...args, csv: csv.slice(0, -1) }), /Malformed/);
});

test("a failed verification cannot gain an approval or clear a hold through a decision", () => {
  const csv = "id,step,type,state,approvers,approved,link,waiting_on\na,Review,verification,failed,Cal,,,Finance";
  const input = { ...decision, csv, nextWaitingOn: "" };
  assert.throws(() => decisionPatch(input), /requires repair/);
  assert.throws(() => decisionPatch({ ...input, principal: null }), /requires repair/);
});
