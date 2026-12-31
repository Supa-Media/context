import test from "node:test";
import assert from "node:assert/strict";
import { authorityAction } from "../src/approvals/authorityAction.js";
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
test("assistant powers publish only under CONTEXT_ORG_CORE and the grant-down rule", async () => {
  const positions = [
    { id: "chief", parent: null, actor: "alice", kind: "human", areas: ["product"] },
    { id: "aide", parent: "chief", actor: "pip", kind: "bot", areas: [] },
  ];
  const aide = (grantedBy, powers = ["mail"]) => ({
    from: "aide", to: "chief", areas: [], actions: [], exclusions: [], expiresAt: null, powers, grantedBy,
  });
  const withPowers = (link) => ({ action: "configure", expectedVersion: 0, chart: { ...chart, positions, links: [link] } });
  const on = { env: { CONTEXT_AUTHORITY_PREVIEW: "on", CONTEXT_ORG_CORE: "@team" } };
  const slug = { workspaceSlug: "team" };
  // Off (unset, or another workspace): refused, nothing stored.
  await assert.rejects(fixture([], positions)(withPowers(aide("chief")), slug));
  await assert.rejects(fixture([], positions)(withPowers(aide("chief")), { workspaceSlug: "other" }, on));
  // On: the person may grant; a bot may not grant to its own position, nor grant an unknown power.
  await assert.rejects(fixture([], positions)(withPowers(aide("aide")), slug, on), /may not grant/);
  await assert.rejects(fixture([], positions)(withPowers(aide("chief", ["sign-anything"])), slug, on), /powers must/);
  const run = fixture([], positions);
  assert.equal((await run(withPowers(aide("chief", ["mail", "obligations"])), slug, on)).version, 1);
});

test("a bot's helper reads its bot's seat but never writes", async () => {
  const positions = [
    { id: "chief", parent: null, actor: "alice", kind: "human", areas: ["product"] },
    { id: "cto", parent: "chief", actor: "torvalds", kind: "bot", areas: [] },
  ];
  const run = fixture([], positions);
  assert.equal((await run({ ...configure, chart: { ...chart, positions } })).version, 1);
  const helper = { helper: { helperId: "hlp_0123456789abcdef", workspaceId: "w", bot: "torvalds", mail: "torvalds-claude-0123" } };
  assert.deepEqual((await run({ action: "chart" }, helper)).myPositions, ["cto"]);
  // Refused: any write, and a helper started in another workspace.
  await assert.rejects(run({ ...configure, expectedVersion: 1, chart: { ...chart, positions } }, helper));
  await assert.rejects(run({ action: "claim", id: "x" }, helper));
  await assert.rejects(run({ action: "chart" }, { helper: { ...helper.helper, workspaceId: "other" } }));
});

test("a retry of a decision from an earlier chart is refused before any organization note is read (SUPA-203)", async () => {
  const id = "d-" + "a".repeat(64);
  const attempt = async (chartRevision) => {
    const decision = { version: 1, record: { proposal: { workspace: "w", project: "orbit", chartRevision }, route: { status: "approved" }, delivery: "queued", ballots: [] } };
    const published = { version: 2, record: { links: [], authorizedHumans: {}, rules: [] } };
    const client = {
      mail: { bound: async () => ({ served: true, bots: [] }) },
      readDecision: async ({ decisionId }) => ({ ok: true, decision: decisionId === "chart" ? published : decision }),
    };
    const notes = authorityPositionNotes(chart.positions);
    const touched = [];
    const seen = (name, run) => async (...args) => (touched.push(name), await run(...args));
    const store = withPrivacyAuthority({
      actor: { workspaceId: "w", userId: "alice", grantId: "g", clientId: "context_console" },
      env: { CONTEXT_AUTHORITY_PREVIEW: "on" },
      objectReading: { home: "object", scope: "team", workspaceId: "w", userId: "alice", client },
      list: seen("list", notes.list),
      treeManifest: seen("manifest", notes.treeManifest),
      head: seen("head", async (key) => notes.get(key)),
      get: seen("get", async (key) => notes.get(key)),
    }, { rules: { etag: "acl", accessVersion: 1, folders: authorityNoteFolders, notes: [] } });
    // Both are refused, the second for its project's missing sheet, which only the full path looks for.
    await assert.rejects(authorityAction({ session, store, args: { action: "retry", id } }));
    return touched;
  };
  assert.deepEqual(await attempt("1"), []);
  const current = await attempt("2");
  assert.ok(current.includes("manifest") && current.includes("get"), "a current decision still reads the organization");
});
