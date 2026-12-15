import test from "node:test";
import assert from "node:assert/strict";
import { authorityAction } from "../src/projects/authorityAction.js";
const session = {
  workspaceId: "w",
  actorUserId: "alice",
  actorClientId: "context_console",
  grantId: "g",
  role: "owner",
  scopes: ["context:read", "context:write"],
};
const chart = {
  positions: [{ id: "chief", parent: null, actor: "alice", kind: "human", areas: ["product"] }],
  links: [],
  authorizedHumans: { product: ["chief"] },
  rules: [],
};
function fixture(bots = []) {
  let current;
  const client = {
    mail: { bound: async () => ({ served: true, bots }) },
    readDecision: async () => (current ? { ok: true, decision: current } : { ok: false, reason: "missing" }),
    createDecision: async ({ record }) => ({ ok: true, decision: (current = { record, version: 1 }) }),
  };
  const store = {
    actor: { workspaceId: "w", userId: "alice", grantId: "g", clientId: "context_console" },
    env: { CONTEXT_AUTHORITY_PREVIEW: "on" },
    objectReading: { home: "object", scope: "team", workspaceId: "w", userId: "alice", client },
  };
  return (args, changes = {}, extra = {}) =>
    authorityAction({ session: { ...session, ...changes }, store: { ...store, ...extra }, args });
}
const configure = { action: "configure", chart, expectedVersion: 0 };
test("only authenticated owners can publish charts under the preview flag", async () => {
  const run = fixture();
  await assert.rejects(run(configure, { role: "editor" }));
  await assert.rejects(run(configure, {}, { env: {} }));
  await assert.rejects(run(configure, { workspaceId: "other" }));
  await assert.rejects(fixture([{ bot: "assistant" }])(configure));
  await assert.rejects(run({ ...configure, chart: { ...chart, authorizedHumans: { product: ["unknown"] } } }));
  assert.equal((await run(configure)).version, 1);
  assert.deepEqual((await run({ action: "chart" })).myPositions, ["chief"]);
  await assert.rejects(run(configure));
  await assert.rejects(run({ action: "read", id: "chart" }));
});
test("a hidden project rule cannot leak through the team chart or reviews", async () => {
  const run = fixture();
  const { chart: visible, reviews } = await run({ action: "chart" }, { role: "member" });
  assert.equal(visible, null);
  assert.deepEqual(reviews, []);
  await assert.rejects(run(configure, { labSandbox: true }));
});
