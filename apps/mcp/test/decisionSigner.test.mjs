import test from "node:test";
import assert from "node:assert/strict";
import { actorFor } from "../src/context/identity.js";
import { resolveSession } from "../src/session.js";
import { signDecisionVote } from "../src/approvals/decisionSigner.js";

const scope = Object.freeze({
  workspace: "ws",
  project: "launch",
  step: "review",
  revision: "r1",
  policyRevision: "p1",
  chartRevision: "c1",
  area: "product",
  decision: "release",
});
const positions = [
  { id: "lead", kind: "human", actor: "shared-actor" },
  { id: "reviewer", kind: "bot", actor: "shared-actor" },
  { id: "other", kind: "bot", actor: "other-bot" },
];
const vote = { position: "reviewer", outcome: "approve" };
const signed = async ({
  clientId = "third-party",
  bots = [{ bot: "shared-actor" }],
  vote: choice = vote,
  policyScope = scope,
  answer,
  scopes = ["context:read", "context:write"],
  storeWorkspace = "ws",
  evaluate,
} = {}) => {
  const session = await resolveSession("fixture-access-token-abc", null, {
    resolveSession: async () => ({
      grantId: "grant",
      clientId,
      clientName: "Context (this app)",
      actorUserId: "shared-actor",
      scopes,
      workspaces: [{ workspaceId: "ws", slug: "demo", kind: "shared", role: "editor" }],
      defaultWorkspaceId: "ws",
      expiresAt: Date.now() + 60_000,
    }),
  });
  const store = {
    actor: actorFor(session),
    objectReading: {
      home: "object",
      workspaceId: storeWorkspace,
      scope: "team",
      userId: session.actorUserId,
      client: {
        mail: {
          bound: async (fields) => {
            assert.equal(fields.grantId, "grant");
            return answer ?? { served: true, bots };
          },
        },
      },
    },
  };
  if (evaluate) return evaluate(session, store);
  return signDecisionVote({ session, store, scope: policyScope, positions, vote: choice });
};

test("a bot vote uses its gateway grant and binding, with server-derived scope", async () => {
  assert.deepEqual(await signed(), { ...scope, ...vote, actor: "shared-actor", grantId: "grant" });
  await assert.rejects(signed({ vote: { ...vote, actor: "shared-actor" } }));
  await assert.rejects(signed({ vote: { ...vote, project: "caller-selected" } }));
  await assert.rejects(signed({ vote: { ...vote, position: "other" } }));
});

test("human seats accept an authenticated account without a bot binding", async () => {
  const human = { ...vote, position: "lead" };
  assert.deepEqual(await signed({ clientId: "context_console", bots: [], vote: human }), {
    ...scope,
    ...human,
    actor: "shared-actor",
    grantId: "grant",
  });
  assert.deepEqual(await signed({ bots: [], vote: human }), {
    ...scope, ...human, actor: "shared-actor", grantId: "grant",
  });
  await assert.rejects(signed({ answer: { served: true, behind: true, bots: [] }, vote: human }));
  await assert.rejects(signed({ vote: human }));
  await assert.rejects(signed({ clientId: "context_console", vote: human }));
  await assert.rejects(signed({ clientId: "context_console", bots: [], vote }));
});

test("missing authority, object refusal, and workspace mismatches fail closed", async () => {
  await assert.rejects(signed({ bots: [] }));
  await assert.rejects(signed({ answer: { served: false } }));
  await assert.rejects(
    signed({ clientId: "context_console", answer: { served: true }, vote: { ...vote, position: "lead" } }),
  );
  await assert.rejects(signed({ scopes: ["context:read"] }));
  await assert.rejects(signed({ policyScope: { ...scope, workspace: "other" } }));
  await assert.rejects(signed({ storeWorkspace: "other" }));
});

test("an authenticated vote uses the pinned workspace policy and never counts one grant twice", async () => {
  const { prepareDecision } = await import("../src/approvals/prepareDecision.js");
  const path = "organization/policies/product/release.md";
  const policyRevision = JSON.stringify([path, "v1"]);
  const proposal = {
    ...scope,
    policyRevision,
    proposer: "author",
    openedAt: 0,
    links: [],
    authorizedHumans: ["lead"],
    positions: positions.map((p, i) => ({ ...p, parent: i ? "lead" : null, areas: i === 1 ? ["product"] : [] })),
  };
  const text = `---
area: product
decision: release
bot_approvals: 2
eligible_positions: [reviewer, other]
allow_proposer_vote: false
escalate_after: 30m
---`;
  const evaluate = async (session, store) => {
    const client = store.objectReading.client;
    client.state = async () => ({ home: "object" });
    client.rows = {
      lookup: async () => ({
        behind: false,
        accessVersion: 1,
        rows: [
          { path, found: true, key: "notes/policy.md", body: { text, meta: { key: "notes/policy.md", etag: "v1" } } },
        ],
      }),
    };
    const attempt = (extra = {}) => prepareDecision({ session, store, proposal, vote, now: 100, prior: [], ...extra });
    const { ballot, route } = await attempt();
    assert.equal(route.status, "pending");
    const other = { ...ballot, actor: "other-bot", position: "other" };
    await assert.rejects(attempt({ prior: [other] }), /grant/);
    assert.equal((await attempt({ prior: [{ ...other, grantId: "different" }] })).route.status, "approved");
    await assert.rejects(attempt({ proposal: { ...proposal, policyRevision: "stale" } }));
    await assert.rejects(attempt({ vote: { ...vote, actor: "shared-actor" } }));
  };
  await signed({ evaluate });
});
