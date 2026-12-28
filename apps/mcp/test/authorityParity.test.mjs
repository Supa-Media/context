import assert from "node:assert/strict";
import { test } from "node:test";

import { actorFor } from "../src/context/identity.js";
import { APP_ROUTES } from "../src/http/appRoutes.js";
import { chatgptCall } from "../src/mcp/chatgpt/call.js";
import { chatgptTools } from "../src/mcp/chatgpt/tools.js";
import { sessionFromPayload } from "../src/session.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { callToolForSession } from "../src/tools/session.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { authorityNoteFolders, authorityPositionNotes } from "./authorityPositionNotes.mjs";

const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));
const endpoint = "/files/project-authority";
const gate = { project: "orbit", step: "check", area: "product", decision: "launch" };
const chart = {
  positions: [
    { id: "lead", kind: "human", actor: "u", parent: null, areas: [] },
    { id: "other", kind: "human", actor: "someone-else", parent: null, areas: [] },
    { id: "reviewer", kind: "bot", actor: "reviewer-bot", parent: "lead", areas: ["product"] },
    { id: "backup", kind: "bot", actor: "backup-bot", parent: "lead", areas: [] },
  ],
  links: [],
  authorizedHumans: { product: ["lead", "other"] },
  rules: [gate],
};
const lifecycle = "projects/orbit/lifecycle.csv";
const policy = "organization/policies/product/launch.md";

function fixture(privatePath = null) {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...bindings) {
      const statement = db.prepare(query);
      if (/^SELECT|RETURNING/.test(query)) return { toArray: () => statement.all(...bindings) };
      statement.run(...bindings);
      return { toArray: () => [] };
    },
  };
  const decisions = workspaceDecisionLedger(sql);
  const rows = workspaceRows(sql);
  const env = {
    CONTEXT_AUTHORITY_PREVIEW: "on",
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: () => ({ fetch: (request) => serveWorkspaceStore({ rows, decisions }, request) }),
    },
  };
  let csv = "id,step,state,owner,waiting_on,approvers,approved,link\ncheck,Review,active,Ops,Finance,launch,,\n";
  let etag = "v1";
  let hiddenPolicyFor;
  const sessionFor = (actorUserId, clientId, role = "owner", scopes = ["context:read", "context:write", "context:private"]) =>
    sessionFromPayload(
      {
        actorUserId,
        clientId,
        grantId: "grant-" + actorUserId,
        defaultWorkspaceId: "ws",
        workspaces: [{ workspaceId: "ws", slug: "test", role, kind: "shared" }],
        scopes,
      },
      null,
      "token",
    );
  const client = workspaceClient(env, "ws");
  const notes = authorityPositionNotes(chart.positions);
  client.state = async () => ({ home: "object" });
  client.mail.bound = async ({ grantId, userId }) => {
    assert.equal(grantId, "grant-" + userId);
    return { served: true, bots: userId === "review-user" ? [{ bot: "reviewer-bot" }] : [] };
  };
  client.rows.lookup = async ({ paths, userId }) => {
    assert.deepEqual(paths, [policy]);
    assert.ok(userId);
    if (userId === hiddenPolicyFor) {
      return { accessVersion: 1, rows: [{ path: policy, found: false }] };
    }
    const key = "notes/policy.md";
    return {
      accessVersion: 1,
      rows: [
        {
          path: policy,
          found: true,
          key,
          body: {
            meta: { key, etag: "p1" },
            text: `---
area: product
decision: launch
bot_approvals: 2
eligible_positions: [reviewer, backup]
allow_proposer_vote: false
escalate_after: 30m
---
## Guidance
Check the release evidence.

## Examples
Other text.`,
          },
        },
      ],
    };
  };
  function storeFor(session) {
    return withPrivacyAuthority(
      {
        actor: actorFor(session),
        env,
        objectReading: { home: "object", workspaceId: "ws", scope: session.scope, userId: session.actorUserId, client },
        list: notes.list,
        treeManifest: notes.treeManifest,
        async head(key) {
          return key === lifecycle ? { etag, size: csv.length } : notes.get(key);
        },
        async get(key) {
          return key === lifecycle ? { etag, size: csv.length, text: async () => csv } : notes.get(key);
        },
        async put(key, next, options) {
          if (key !== lifecycle) return { etag: "aux" };
          assert.equal(options?.onlyIf?.etagMatches, etag);
          csv = next;
          etag = "v2";
          return { etag };
        },
      },
      { rules: { etag: "acl", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }, ...authorityNoteFolders], notes: privatePath ? [{ path: privatePath, visibility: "private" }] : [] } },
    );
  }
  const owner = sessionFor("u", "context_console");
  const viewer = sessionFor("viewer", "context_console", "member");
  const reviewer = sessionFor("review-user", "connector");
  async function consoleCall(args, session = owner) {
    const request = new Request("https://mcp.test/@test" + endpoint, {
      method: "POST",
      body: JSON.stringify({ workspaceId: "ws", ...args }),
    });
    return APP_ROUTES.get(endpoint)(request, storeFor(session), session);
  }
  async function mcpCall(args, session = owner) {
    return callToolForSession(
      {
        name: "manage",
        arguments: { action: "project_authority", args },
      },
      storeFor(session),
      session,
    );
  }
  return {
    client,
    env,
    consoleCall,
    mcpCall,
    sessionFor,
    storeFor,
    viewer,
    reviewer,
    sheet: () => csv,
    setPositions: notes.setPositions,
    hidePolicyFor: (userId) => {
      hiddenPolicyFor = userId;
    },
  };
}

async function consoleAnswer(response) {
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  return response.json();
}

function mcpAnswer(answer) {
  assert.equal(answer.isError, undefined, answer.content[0].text);
  return JSON.parse(answer.content[0].text);
}

test(
  "manage and console share chart, review state and authenticated vote results",
  { skip: !DatabaseSync },
  async () => {
    const { consoleCall, mcpCall, reviewer, sheet } = fixture();
    const configuration = await consoleAnswer(await consoleCall({ action: "configure", expectedVersion: 0, chart }));
    assert.equal(configuration.version, 1);
    assert.deepEqual(mcpAnswer(await mcpCall({ action: "chart" })), configuration);

    const opened = mcpAnswer(await mcpCall({ action: "open", ...gate }));
    assert.equal(opened.status, "pending");
    assert.deepEqual(opened.guidance, { path: policy, text: "Check the release evidence." });
    const reviews = mcpAnswer(await mcpCall({ action: "chart" }, reviewer)).reviews;
    assert.deepEqual(reviews[0].guidance, opened.guidance);
    assert.deepEqual(await consoleAnswer(await consoleCall({ action: "open", ...gate })), opened);

    const ballot = {
      action: "vote",
      id: opened.id,
      expectedVersion: opened.version,
      position: "lead",
      outcome: "approve",
    };
    const forged = { ...ballot, position: "other" };
    assert.equal((await consoleCall(forged)).status, 400);
    assert.equal((await mcpCall(forged)).isError, true);
    const pending = mcpAnswer(await mcpCall({ ...ballot, position: "reviewer" }, reviewer));
    assert.equal(pending.status, "pending");
    assert.ok(pending.version > opened.version);
    assert.equal((await consoleCall(ballot)).status, 400);
    assert.equal((await mcpCall(ballot)).isError, true);

    const approved = await consoleAnswer(await consoleCall({ ...ballot, expectedVersion: pending.version }));
    assert.equal(approved.status, "approved");
    assert.equal(approved.delivery, "held");
    assert.deepEqual(approved.guidance, opened.guidance);
    assert.match(sheet(), /Finance,launch,launch,/);
    const read = { action: "read", id: opened.id };
    assert.deepEqual(mcpAnswer(await mcpCall(read)), approved);
    assert.deepEqual(await consoleAnswer(await consoleCall(read)), approved);
  },
);

test(
  "both surfaces deny unauthorized approvals and respect the same preview switch",
  { skip: !DatabaseSync },
  async () => {
    const { consoleCall, mcpCall, env, viewer, reviewer } = fixture();
    await consoleAnswer(await consoleCall({ action: "configure", expectedVersion: 0, chart }));
    const opened = await consoleAnswer(await consoleCall({ action: "open", ...gate }));
    const ballot = {
      action: "vote",
      id: opened.id,
      expectedVersion: opened.version,
      position: "lead",
      outcome: "approve",
    };
    assert.equal((await consoleCall(ballot, viewer)).status, 403);
    assert.equal((await mcpCall(ballot, viewer)).isError, true);
    assert.equal((await consoleCall(ballot, reviewer)).status, 403);
    assert.equal((await mcpCall(ballot, reviewer)).isError, true);
    assert.equal((await consoleCall({ ...ballot, workspaceId: "wrong" })).status, 409);
    assert.equal((await mcpCall({ ...ballot, workspaceId: "wrong" })).isError, true);

    env.CONTEXT_AUTHORITY_PREVIEW = "off";
    assert.equal((await consoleCall({ action: "chart" })).status, 404);
    assert.match((await mcpCall({ action: "chart" })).content[0].text, /manage has no action "project_authority"/);
  },
);

test("a decision ID cannot reveal a review when its policy is hidden", { skip: !DatabaseSync }, async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { consoleCall, mcpCall, viewer, hidePolicyFor } = fixture();
  await consoleAnswer(await consoleCall({ action: "configure", expectedVersion: 0, chart }));
  const opened = await consoleAnswer(await consoleCall({ action: "open", ...gate }));
  const args = { action: "read", id: opened.id };
  assert.deepEqual(mcpAnswer(await mcpCall(args, viewer)), opened);
  hidePolicyFor(viewer.actorUserId);
  assert.equal((await consoleCall(args, viewer)).status, 400);
  assert.equal((await mcpCall(args, viewer)).isError, true);
  const chartArgs = { action: "chart" };
  const discovery = await consoleAnswer(await consoleCall(chartArgs, viewer));
  assert.deepEqual(discovery.chart.rules, []);
  assert.deepEqual(discovery.reviews, []);
  assert.deepEqual(mcpAnswer(await mcpCall(chartArgs, viewer)), discovery);
  assert.equal(warn.mock.callCount(), 0);
});

test("read-only OAuth sees the chart and only authorized writers can request personal rulings", { skip: !DatabaseSync }, async (t) => {
  const { client, consoleCall, mcpCall, sessionFor, storeFor, hidePolicyFor, env } = fixture();
  const ownerOAuth = sessionFor("u", "connector");
  const memberOAuth = sessionFor("viewer", "connector", "member", ["context:read"]);
  await consoleAnswer(await consoleCall({ action: "configure", expectedVersion: 0, chart }));
  const opened = await consoleAnswer(await consoleCall({ action: "open", ...gate }));
  const readDecision = t.mock.method(client, "readDecision");
  const view = { action: "chart" };
  const discovery = mcpAnswer(await mcpCall(view, memberOAuth));
  assert.equal(discovery.version, 1);
  assert.deepEqual(discovery.myPositions, []);
  assert.deepEqual(discovery.reviews, []);
  const displayed = discovery.chart.positions.map(({ id, kind, actor, parent, areas }) => ({ id, kind, actor, parent, areas }));
  assert.deepEqual(displayed, [...chart.positions].sort((a, b) => a.id.localeCompare(b.id)));
  assert.deepEqual(discovery.chart.rules, [gate]);
  assert.equal(ownerOAuth.workspaceKind, "shared");
  assert.equal(discovery.canCreate, false);
  assert.ok(discovery.chart.positions.every(({ noteWritable }) => noteWritable === false));
  const ownerDiscovery = mcpAnswer(await mcpCall(view, ownerOAuth));
  assert.equal(ownerDiscovery.reviews[0].id, opened.id);
  assert.deepEqual(ownerDiscovery, await consoleAnswer(await consoleCall(view)));
  const gptView = { name: "read_organization", arguments: {} };
  assert.deepEqual(mcpAnswer(await chatgptCall(gptView, storeFor(memberOAuth), memberOAuth)), discovery);
  const memberTools = await chatgptTools(memberOAuth, storeFor(memberOAuth));
  assert.deepEqual(memberTools.map(({ name }) => name).filter(
    (name) => name === "read_organization" || name.endsWith("_project_decision"),
  ), ["read_organization"]);
  assert.equal((await consoleCall(view, memberOAuth)).status, 403);
  assert.ok(readDecision.mock.calls.every(({ arguments: [input] }) => ["chart", opened.id].includes(input.decisionId)));

  hidePolicyFor(memberOAuth.actorUserId);
  assert.deepEqual(mcpAnswer(await mcpCall(view, memberOAuth)).chart.rules, []);
  for (const args of [
    { action: "read", id: opened.id },
    { action: "open", ...gate },
    { action: "vote", id: opened.id, expectedVersion: opened.version, position: "lead", outcome: "approve" },
    { action: "retry", id: opened.id, expectedVersion: opened.version },
    { action: "configure", expectedVersion: 1, chart },
    { action: "chart", actor: "u" },
  ]) {
    assert.equal((await mcpCall(args, memberOAuth)).isError, true, args.action);
  }
  assert.equal((await mcpCall(view, sessionFor("viewer", "connector", "member", []))).isError, true);
  assert.equal((await mcpCall(view, { ...memberOAuth, workspaceId: "wrong" })).isError, true);
  env.CONTEXT_AUTHORITY_PREVIEW = "off";
  assert.equal((await chatgptCall(gptView, storeFor(memberOAuth), memberOAuth)).isError, true);
});

test("review ledger failures log a sanitized diagnostic and preserve chart access", { skip: !DatabaseSync }, async (t) => {
  const { client, consoleCall, viewer } = fixture();
  await consoleAnswer(await consoleCall({ action: "configure", expectedVersion: 0, chart }));
  const originalRead = client.readDecision.bind(client);
  client.readDecision = async (input) => {
    if (input.decisionId === "chart") return originalRead(input);
    throw new Error("private ledger details");
  };
  const warn = t.mock.method(console, "warn", () => {});
  const discovery = await consoleAnswer(await consoleCall({ action: "chart" }, viewer));
  assert.deepEqual(discovery.chart.rules, [{ ...gate, policyRevision: JSON.stringify([policy, "p1"]) }]);
  assert.deepEqual(discovery.reviews, []);
  assert.deepEqual(warn.mock.calls.map(({ arguments: args }) => args.map(JSON.parse)), [
    [{ event: "authority_review_rule_failed" }],
  ]);
});

test("a changed position occupant holds the seat on the next call: no republish, and the former holder cannot decide", { skip: !DatabaseSync }, async () => {
  const { consoleCall, mcpCall, viewer, setPositions } = fixture();
  await consoleAnswer(await consoleCall({ action: "configure", expectedVersion: 0, chart }));
  const opened = await consoleAnswer(await consoleCall({ action: "open", ...gate }));

  setPositions(chart.positions.map((position) =>
    position.id === "lead" ? { ...position, title: "Renamed Lead" } : position,
  ));
  const renamed = await consoleAnswer(await consoleCall({ action: "chart" }));
  assert.equal(renamed.authorityStale, false);
  assert.equal(renamed.chart.positions.find(({ id }) => id === "lead").title, "Renamed Lead");
  assert.equal((await consoleAnswer(await consoleCall({ action: "read", id: opened.id }))).id, opened.id);

  // The position note now seats someone else: every reader sees it at once, with the owner's grants unchanged.
  setPositions(chart.positions.map((position) => (position.id === "lead" ? { ...position, actor: "viewer" } : position)));
  const moved = await consoleAnswer(await consoleCall({ action: "chart" }));
  assert.equal(moved.authorityStale, false);
  assert.equal(moved.version, 1);
  assert.ok(!moved.myPositions.includes("lead"));
  assert.equal(moved.chart.positions.find(({ id }) => id === "lead").actor, "viewer");
  const asViewer = mcpAnswer(await mcpCall({ action: "chart" }, viewer));
  assert.ok(asViewer.myPositions.includes("lead"));

  // The former holder can no longer decide as the seat; whoever the note seats now acts on everything.
  const vote = { action: "vote", id: opened.id, expectedVersion: opened.version, position: "lead", outcome: "approve" };
  assert.equal((await consoleCall(vote)).status, 400);
  assert.equal((await consoleAnswer(await consoleCall({ action: "read", id: opened.id }))).id, opened.id);
});

test("owner connectors publish and rule directly while bot grants cannot inherit the account", { skip: !DatabaseSync }, async () => {
  const { sessionFor, storeFor, consoleCall, mcpCall, sheet, reviewer } = fixture();
  const owner = sessionFor("u", "connector");
  const call = { name: "publish_organization", arguments: { chartJson: JSON.stringify(chart), expectedVersion: 0 } };
  for (const session of [reviewer, sessionFor("u", "connector", "editor"), { ...owner, helper: true }]) {
    assert.equal((await chatgptCall(call, storeFor(session), session)).isError, true);
  }
  assert.equal((await consoleAnswer(await consoleCall({ action: "chart" }))).version, 0);
  const published = mcpAnswer(await chatgptCall(call, storeFor(owner), owner));
  assert.equal(published.version, 1);
  assert.equal((await chatgptCall(call, storeFor(owner), owner)).isError, true);
  const opened = mcpAnswer(await mcpCall({ action: "open", ...gate }, owner));
  const decision = { name: "vote_project_decision", arguments: {
    id: opened.id, position: "lead", outcome: "approve", expectedVersion: opened.version,
  } };
  const view = mcpAnswer(await chatgptCall({ name: "read_organization", arguments: {} }, storeFor(owner), owner));
  assert.equal(view.reviews[0].id, opened.id);
  for (const session of [reviewer, sessionFor("stranger", "connector")]) {
    assert.equal((await chatgptCall(decision, storeFor(session), session)).isError, true);
  }
  assert.match(sheet(), /Finance,launch,,/);
  const approved = mcpAnswer(await chatgptCall(decision, storeFor(owner), owner));
  assert.equal(approved.status, "approved");
  assert.equal(approved.delivery, "held");
  assert.match(sheet(), /Finance,launch,launch,/);
  assert.equal((await chatgptCall(decision, storeFor(owner), owner)).isError, true);
});

test("a limited owner and a member see only visible rules, area grants and seat holds", { skip: !DatabaseSync }, async () => {
  const { consoleCall, mcpCall, hidePolicyFor, sessionFor, viewer, env } = fixture("areas/product/about.md");
  const { organizationChart } = await import("../../../packages/sdk/index.js");
  const link = { from: "backup", to: "reviewer", areas: ["product"], actions: ["launch"], exclusions: [], expiresAt: null, source: policy };
  await consoleAnswer(await consoleCall({ action: "configure", expectedVersion: 0, chart: { ...chart, links: [link] } }));
  env.CONTEXT_ORG_CORE = "on";
  env.CONTEXT_ORG_CORE_HOLD = "not-visible";
  const limited = sessionFor("u", "connector", "owner", ["context:read", "context:write"]);
  for (const reader of [limited, viewer]) {
    hidePolicyFor(reader.actorUserId);
    const view = mcpAnswer(await mcpCall(organizationChart.request({ seats: true }), reader));
    assert.deepEqual(view.chart.rules, []);
    assert.deepEqual(view.chart.authorizedHumans, {});
    assert.deepEqual(view.held, []);
    assert.deepEqual(view.chart.links, []);
    if (reader === limited) {
      const publish = { action: "configure", expectedVersion: 1, chart: { ...chart, rules: [], authorizedHumans: {} } };
      assert.equal((await mcpCall(publish, reader)).isError, true);
    } else {
      assert.deepEqual(await consoleAnswer(await consoleCall({ action: "chart", seats: true }, reader)), view);
    }
  }
  assert.equal(mcpAnswer(await mcpCall({ action: "chart" })).chart.rules.length, 1);
});

test("a chart review names only visible participants", { skip: !DatabaseSync }, async () => {
  const { consoleCall, mcpCall, sessionFor } = fixture("organization/positions/backup.md");
  await consoleAnswer(await consoleCall({ action: "configure", expectedVersion: 0, chart }));
  const opened = mcpAnswer(await mcpCall({ action: "open", ...gate }));
  assert.ok(opened.eligible.includes("backup-bot"));
  const limited = sessionFor("u", "connector", "owner", ["context:read", "context:write"]);
  const view = mcpAnswer(await mcpCall({ action: "chart" }, limited));
  assert.equal(view.chart.positions.some(p => p.id === "backup"), false);
  assert.deepEqual(view.reviews[0].eligible, ["reviewer-bot"]);
  const detail = mcpAnswer(await mcpCall({ action: "read", id: view.reviews[0].id }, limited));
  assert.deepEqual(detail.eligible, view.reviews[0].eligible);
  assert.deepEqual(mcpAnswer(await mcpCall({ action: "open", ...gate }, limited)).eligible, detail.eligible);
});
