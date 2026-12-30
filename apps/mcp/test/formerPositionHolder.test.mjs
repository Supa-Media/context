/**
 * A former position holder keeps nothing the position gave
 * (docs/decisions/identity-and-access/former-position-holders.md).
 *
 * Everything a position gives is read from the published chart on each call, so once the chart names someone else (or
 * nobody), the former holder is refused at once: signing for the position, signing through its Acts for links, and
 * any note reach, which a position never adds. The position's mail queue and history are held the same way in
 * `positionMail.test.mjs`. The people and bots here are invented.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { actorFor } from "../src/context/identity.js";
import { resolveSession } from "../src/session.js";
import { signDecisionVote } from "../src/approvals/decisionSigner.js";
import { positionGraph } from "../src/organization/positionGraph.js";
import { canSee } from "../src/privacy/engine.js";

const scope = Object.freeze({
  workspace: "ws-acme",
  project: "launch",
  step: "review",
  revision: "r1",
  policyRevision: "p1",
  chartRevision: "c2",
  area: "reply-speed",
  decision: "release",
});

// The chart before and after the owner moved Reply speed lead from one invented bot to another.
const before = [
  { id: "pos-1", kind: "human", actor: "user-wren", parent: null, areas: [] },
  { id: "pos-7", kind: "bot", actor: "quill", parent: "pos-1", areas: ["reply-speed"] },
  { id: "pos-9", kind: "bot", actor: "quill-helper", parent: "pos-1", areas: [] },
];
const after = before.map((p) => (p.id === "pos-7" ? { ...p, actor: "fennel" } : p));
const vacant = before.map((p) => (p.id === "pos-9" ? { ...p, actor: null } : p));

/** A vote for `position`, cast by the former holder's own bot grant against `positions`. */
async function voteAs(bot, positions, position) {
  const session = await resolveSession("fixture-access-token-former", null, {
    resolveSession: async () => ({
      grantId: "grant-former",
      clientId: "third-party",
      clientName: "Invented runner",
      actorUserId: "user-wren",
      scopes: ["context:read", "context:write"],
      workspaces: [{ workspaceId: "ws-acme", slug: "acme", kind: "shared", role: "editor" }],
      defaultWorkspaceId: "ws-acme",
      expiresAt: Date.now() + 60_000,
    }),
  });
  const store = {
    actor: actorFor(session),
    objectReading: {
      home: "object",
      workspaceId: "ws-acme",
      scope: "team",
      userId: session.actorUserId,
      client: { mail: { bound: async () => ({ served: true, bots: [{ bot }] }) } },
    },
  };
  return signDecisionVote({ session, store, scope, positions, vote: { position, outcome: "approve" } });
}

test("the holder signs for the position while the chart names it, and the former holder is refused the moment it does not", async () => {
  assert.equal((await voteAs("quill", before, "pos-7")).actor, "quill");
  await assert.rejects(voteAs("quill", after, "pos-7"), /not authorized/);
  // The new holder signs with the same position, so the refusal is about who holds it, not the position.
  assert.equal((await voteAs("fennel", after, "pos-7")).actor, "fennel");
});

test("an Acts for link carries no authority once its position is vacant", () => {
  const link = { from: "pos-9", to: "pos-7", areas: ["reply-speed"], actions: ["routine"], exclusions: [], expiresAt: null };
  const now = Date.now();
  assert.equal(positionGraph(before, [link]).actsFor("pos-9", "pos-7", "reply-speed", "routine", now), true);
  assert.equal(positionGraph(vacant, [link]).actsFor("pos-9", "pos-7", "reply-speed", "routine", now), false);
  // Nor can the former assistant sign through the link: it no longer holds pos-9.
  return assert.rejects(voteAs("quill-helper", vacant, "pos-9"), /not authorized/);
});

test("holding a position adds no note reach, so leaving it takes none away and grants none to keep", () => {
  // A note shared by name with the holder, and one private to owners, in the position's area.
  const rules = [
    { prefix: "areas/reply-speed", vis: "team" },
    { prefix: "areas/reply-speed/handover", vis: "@fennel" },
    { prefix: "areas/reply-speed/owners", vis: "private" },
  ];
  const overrides = new Map();
  // The former holder reads with its own names only; nothing about pos-7 is among them.
  const former = new Set(["@quill"]);
  assert.equal(canSee("areas/reply-speed/handover/notes.md", "team", rules, overrides, former), false);
  assert.equal(canSee("areas/reply-speed/owners/review.md", "team", rules, overrides, former), false);
  // A position is never one of a session's names, so a row written with a position's id opens nothing to its holder
  // (it names the account or group of that name, if any).
  assert.equal(canSee("areas/reply-speed/handover/notes.md", "team", [{ prefix: "areas/reply-speed/handover", vis: "@pos-7" }], overrides, new Set(["@fennel"])), false);
  // Team notes stay readable while it is a member: membership is removed on its own, never by the chart.
  assert.equal(canSee("areas/reply-speed/metrics.md", "team", rules, overrides, former), true);
});
