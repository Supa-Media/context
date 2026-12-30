import assert from "node:assert/strict";
import { test } from "node:test";
import { decisionRoute } from "../src/approvals/decisionRoute.js";
import { effectivePolicy } from "../src/approvals/decisionDelegation.js";
import { prepareDecision } from "../src/approvals/prepareDecision.js";
import { parsePolicy } from "../src/approvals/approvalPolicy.js";

const scope = {
  workspace: "test",
  project: "orbit",
  step: "review",
  revision: "r1",
  chartRevision: "c1",
  policyRevision: "p1",
  area: "product",
  decision: "launch",
};
const positions = [
  { id: "chief", kind: "human", actor: "chief-human", parent: null, areas: [] },
  { id: "owner", kind: "bot", actor: "owner-bot", parent: "chief", areas: ["product"] },
  { id: "reviewer", kind: "bot", actor: "review-bot", parent: "owner", areas: [] },
  { id: "acting", kind: "bot", actor: "acting-bot", parent: "chief", areas: [] },
  { id: "chained", kind: "bot", actor: "chained-bot", parent: "chief", areas: [] },
  { id: "human", kind: "human", actor: "other-human", parent: "chief", areas: [] },
];
const policyMarkdown = `---
area: product
decision: launch
bot_approvals: 2
eligible_positions: [owner, reviewer]
allow_proposer_vote: false
escalate_after: 30m
---`;
const grant = {
  from: "acting",
  to: "owner",
  areas: ["product"],
  actions: ["launch"],
  exclusions: [],
  notBefore: 10,
  expiresAt: 1000,
  source: "delegation-note",
  grantor: "workspace-owner",
};
const vote = (position, outcome = "approve") => ({
  ...scope,
  position,
  actor: positions.find(({ id }) => id === position).actor,
  outcome,
});
const run = (votes, extra = {}) =>
  decisionRoute({
    ...scope,
    positions,
    links: [grant],
    votes,
    policyMarkdown,
    now: 500,
    openedAt: 0,
    authorizedHumans: ["chief"],
    proposer: "proposer",
    ...extra,
  });

test("a direct acting vote retains the real actor and can fill one quorum slot", () => {
  assert.deepEqual(effectivePolicy(parsePolicy(policyMarkdown), positions, [grant], 500).eligiblePositions, [
    "owner",
    "reviewer",
    "acting",
  ]);
  const approval = run([vote("acting"), vote("reviewer")]);
  assert.equal(approval.status, "approved");
  assert.deepEqual(approval.approved, ["acting-bot", "review-bot"]);
  assert.equal(run([vote("acting"), vote("owner")]).status, "pending");
  assert.equal(run([vote("acting", "decline"), vote("owner"), vote("reviewer")]).reason, "declined");
  assert.equal(run([vote("acting"), vote("reviewer")], { proposer: "acting-bot" }).status, "pending");
});

test("wrong, missing, denied, early, expired or revoked scope never carries a vote", () => {
  for (const fields of [
    { areas: ["finance"] },
    { actions: ["approve"] },
    { actions: ["*"] },
    { exclusions: ["launch"] },
    { source: undefined },
    { grantor: " " },
    { notBefore: 501 },
    { expiresAt: 500 },
    { revokedAt: 500 },
    { revoked: true },
    { to: "reviewer" },
    { from: "human" },
  ]) {
    const from = fields.from ?? "acting";
    const result = run([vote(from), vote("reviewer")], { links: [{ ...grant, ...fields }] });
    assert.equal(result.status, "pending", JSON.stringify(fields));
    assert.deepEqual(result.approved, ["review-bot"]);
  }
});

test("delegation cannot chain, add human rulings, or manufacture quorum capacity", () => {
  const links = [grant, { ...grant, from: "chained", to: "acting" }, { ...grant, from: "human", to: "chief" }];
  assert.equal(run([vote("chained"), vote("human"), vote("reviewer")], { links }).status, "pending");
  assert.equal(run([{ ...vote("owner"), actor: "acting-bot" }, vote("reviewer")]).status, "pending");
  assert.equal(
    run([vote("acting"), vote("owner")], {
      policyMarkdown: policyMarkdown.replace("[owner, reviewer]", "[owner]"),
    }).reason,
    "impossible_quorum",
  );
});

test("a live acting vote is authenticated as the delegate and never as the represented signer", async () => {
  const path = "organization/policies/product/launch.md";
  const policyRevision = JSON.stringify([path, "p1"]);
  const session = {
    workspaceId: "test",
    actorUserId: "person",
    actorClientId: "connector",
    grantId: "g-acting",
    scopes: ["context:write"],
  };
  const key = "notes/policy.md";
  const store = {
    actor: { workspaceId: "test", userId: "person", clientId: "connector", grantId: "g-acting" },
    objectReading: {
      home: "object",
      workspaceId: "test",
      scope: "team",
      userId: "person",
      client: {
        state: async () => ({ home: "object" }),
        mail: { bound: async () => ({ served: true, bots: [{ bot: "acting-bot" }] }) },
        rows: {
          lookup: async () => ({
            accessVersion: 1,
            rows: [{ path, found: true, key, body: { meta: { key, etag: "p1" }, text: policyMarkdown } }],
          }),
        },
      },
    },
  };
  const proposal = {
    ...scope,
    policyRevision,
    positions,
    links: [grant],
    authorizedHumans: ["chief"],
    openedAt: 0,
    proposer: "proposer",
  };
  const input = {
    session,
    store,
    proposal,
    prior: [{ ...vote("reviewer"), policyRevision, grantId: "g-reviewer" }],
    vote: { position: "acting", outcome: "approve" },
    now: 500,
  };
  const { ballot, route } = await prepareDecision(input);
  assert.equal(ballot.actor, "acting-bot");
  assert.equal(ballot.position, "acting");
  assert.equal(route.status, "approved");
  await assert.rejects(prepareDecision({ ...input, now: 1000 }), /not eligible/);
  await assert.rejects(
    prepareDecision({ ...input, vote: { position: "owner", outcome: "approve" } }),
    /not authorized/,
  );
});
