import test from "node:test";
import assert from "node:assert/strict";
import { decisionRoute } from "../src/approvals/decisionRoute.js";
import { replayStep } from "../src/approvals/dependencyReplay.js";
import { rehearsal } from "../src/projects/rules.js";

const { rehearseDecision, rehearseScenario } = rehearsal({ decisionRoute, replayStep });
const scope = {
  workspace: "demo",
  project: "launch",
  step: "a",
  revision: "r1",
  policyRevision: "p1",
  chartRevision: "c1",
  area: "product",
  decision: "routine_change",
};
const positions = [
  { id: "chief", actor: "person", parent: null, kind: "human", areas: [] },
  { id: "product", actor: "a", parent: "chief", kind: "bot", areas: ["product"] },
  { id: "design", actor: "b", parent: "product", kind: "bot", areas: [] },
  { id: "assistant", actor: "bot", parent: "chief", kind: "bot", areas: [] },
];
const input = {
  ...scope,
  positions,
  links: [
    { from: "assistant", to: "chief", areas: ["product"], actions: ["approve"], exclusions: [], expiresAt: null },
  ],
  authorizedHumans: ["chief"],
  proposer: "author",
  openedAt: 0,
  now: 100,
  policyMarkdown: `---
area: product
decision: routine_change
bot_approvals: 2
eligible_positions: [product, design]
allow_proposer_vote: false
escalate_after: 30m
---`,
};
const vote = ({ actor, id }) => ({ ...scope, actor, position: id, outcome: "approve" });
const [human, a, b, assistant] = positions.map(vote);
const run = (votes, opts = {}) => decisionRoute({ ...input, votes, ...opts });
test("only distinct current votes qualify", () => {
  assert.equal(run([a, a, b]).status, "approved");
  for (const key of Object.keys(scope)) assert.equal(run([a, { ...b, [key]: "different" }]).status, "pending");
  assert.equal(run([a, b], { proposer: "b" }).reason, "impossible_quorum");
  assert.equal(run([], { now: 1800000 }).nextHuman, "chief");
  assert.equal(run([], { now: 1800000, authorizedHumans: [] }).status, "blocked");
  assert.throws(() => run([], { policyMarkdown: input.policyMarkdown.replace("design", "unknown") }));
});
test("an authorized human can settle immediately, delegates cannot impersonate", () => {
  assert.equal(run([human]).status, "approved");
  assert.equal(run([a, b, { ...human, outcome: "decline" }]).status, "declined");
  assert.equal(run([assistant, { ...human, actor: "bot" }]).status, "pending");
  assert.equal(run([human], { authorizedHumans: [] }).status, "pending");
  assert.equal(run([human, { ...human, outcome: "decline" }]).status, "blocked");
});
test("rehearse only the exact policy gate, retaining independent holds and execution state", () => {
  const csv = "id,step,state,waiting_on,approvers,approved,link\na,Review,active,Finance,routine_change; Legal,,";
  const simulate = (votes, sheet = csv) =>
    rehearseDecision({ ...input, votes, csv: sheet, currentEtag: "r1", evidence: "receipt-1" });
  assert.equal(simulate([a]).csv, csv);
  const result = simulate([human]);
  assert.match(result.csv, /active,Finance,routine_change; Legal,routine_change,receipt-1$/);
  assert.equal(simulate([human], result.csv).csv, result.csv);
  assert.throws(() => simulate([a, b], csv.replace("routine_change", "Release")));
});

test("the final policy approval proposes exactly one resume for the original owner", async () => {
  const csv = "id,step,state,owner,waiting_on,approvers,approved,link\na,Review,active,Builder,,routine_change,,";
  const scenario = {
    ...scope,
    now: 100,
    csv,
    request: { ...input, votes: [human], currentEtag: "r1", evidence: "receipt-1" },
  };
  const {
    steps: [ready],
    decision,
  } = rehearseScenario(scenario);
  assert.equal(ready.resume.owner, "Builder");
  assert.equal(rehearseScenario({ ...scenario, dispatched: [ready.resume.key] }).steps[0].resume, null);
  assert.equal(rehearseScenario({ ...scenario, csv: decision.csv }).steps[0].resume, null);
  assert.equal(
    rehearseScenario({ ...scenario, csv: csv.replace("Builder,,", "Builder,Finance,") }).steps[0].resume,
    null,
  );
  assert.equal(rehearseScenario({ ...scenario, request: { ...scenario.request, votes: [a] } }).steps[0].resume, null);
});

test("a verified graph policy never stands in for a named human decision", () => {
  const csv = "id,step,type,assignee,state,depends_on,blocked_by,instructions,evidence\na,Launch,decision,builder,ready,,,policy: routine_change,";
  const run = csv => rehearseDecision({ ...input, votes: [a,b], csv, currentEtag: "r1", evidence: "receipt-1" });
  assert.match(run(csv).csv, /,done,,,policy: routine_change,receipt-1$/);
  assert.throws(() => run(csv.replace("builder", "@sam")));
});

test("a rehearsal takes no decision on another revision of the sheet, and no receipt for the decision it is asked about", () => {
  const csv = "id,step,state,owner,waiting_on,approvers,approved,link\na,Review,active,Builder,,routine_change,,";
  const request = { ...input, currentEtag: "r1", evidence: "receipt-1" };
  assert.throws(() => rehearseDecision({ ...request, votes: [human], csv, currentEtag: "r2" }), /etag mismatch/);
  const claimed = { workspace: scope.workspace, project: scope.project, revision: scope.revision, step: "a", id: "approval:routine_change", actor: "routine_change" };
  const { steps: [undecided] } = rehearseScenario({ ...scope, now: 100, csv, receipts: [claimed], request: { ...request, votes: [a] } });
  assert.equal(undecided.resume, null);
});
