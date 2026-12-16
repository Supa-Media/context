import test from "node:test";
import assert from "node:assert/strict";
import { authorityAction } from "../src/projects/authorityAction.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { authorityNoteFolders, authorityPositionNotes } from "./authorityPositionNotes.mjs";
const session = {
  workspaceId: "w",
  workspaceKind: "shared",
  actorUserId: "alice",
  actorClientId: "context_console",
  grantId: "g",
  role: "owner",
  scope: "team",
  scopes: ["context:read", "context:write"],
};
const chart = {
  positions: [{ id: "chief", parent: null, actor: "alice", kind: "human", areas: ["product"] }],
  links: [],
  authorizedHumans: { product: ["chief"] },
  rules: [],
};
function fixture(bots = [], positions = chart.positions) {
  let current;
  const client = {
    mail: { bound: async () => ({ served: true, bots }) },
    readDecision: async () => (current ? { ok: true, decision: current } : { ok: false, reason: "missing" }),
    createDecision: async ({ record }) => ({ ok: true, decision: (current = { record, version: 1 }) }),
  };
  const notes = authorityPositionNotes(positions);
  const store = withPrivacyAuthority({
    actor: { workspaceId: "w", userId: "alice", grantId: "g", clientId: "context_console" },
    env: { CONTEXT_AUTHORITY_PREVIEW: "on" },
    objectReading: { home: "object", scope: "team", workspaceId: "w", userId: "alice", client },
    list: notes.list,
    treeManifest: notes.treeManifest,
    head: async (key) => notes.get(key),
    get: async (key) => notes.get(key),
  }, { rules: { etag: "acl", accessVersion: 1, folders: authorityNoteFolders, notes: [] } });
  return (args, changes = {}, extra = {}) =>
    authorityAction({ session: { ...session, ...changes }, store: Object.assign(Object.create(store), extra), args });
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
test("an unpublished organization shows visible positions without reviews", async () => {
  const run = fixture();
  const { chart: visible, reviews } = await run({ action: "chart" }, { role: "member" });
  assert.equal(visible.positions.find(({ id }) => id === "chief").actor, "alice");
  assert.deepEqual(reviews, []);
  await assert.rejects(run(configure, { labSandbox: true }));
});

test("vacant file-backed positions remain visible without an authenticated occupant", async () => {
  const vacant = { id: "deputy", title: "Deputy", parent: "chief", actor: null, kind: "human", areas: [] };
  const positions = [...chart.positions, vacant];
  const run = fixture([], positions);
  const view = await run({ ...configure, chart: { ...chart, positions } });
  assert.deepEqual(view.myPositions, ["chief"]);
  const actual = view.chart.positions.find(({ id }) => id === "deputy");
  assert.equal(actual.actor, null);
  assert.equal(actual.parent, "chief");
  assert.equal(actual.title, "Deputy");
  await assert.rejects(run({
    ...configure,
    expectedVersion: 1,
    chart: { ...chart, positions: [chart.positions[0], { ...vacant, actor: "alice" }] },
  }));
});
