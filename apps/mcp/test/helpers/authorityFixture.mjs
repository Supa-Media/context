// One workspace with an org chart, a project waiting on a decision and a made-up bot runner. Its first wake answers 503.
import assert from "node:assert/strict";
import { askOf } from "../../../../infra/bot-runner/src/asks.js";
import { enqueue } from "../../../../infra/bot-runner/src/ledger.js";
import { actorFor } from "../../src/context/identity.js";
import { withPrivacyAuthority } from "../../src/store/privacyAuthority.js";
import { authorityAction } from "../../src/approvals/authorityAction.js";
import { decisionReviews, scheduleDecisionSweep } from "../../src/approvals/decisionSweep.js";
import { sessionFromPayload } from "../../src/session.js";
import { callToolForSession } from "../../src/tools/session.js";
import { workspaceClient } from "../../src/workspaceStore/api.js";
import { workspaceDecisionLedger } from "../../src/workspaceStore/decisionLedger.js";
import { registerOrgSource } from "../../src/workspaceStore/orgChart.js";
import { workspaceRows } from "../../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../../src/workspaceStore/serve.js";
import { authorityNoteFolders, authorityPositionNotes } from "../authorityPositionNotes.mjs";

export const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));
export const gate = { project: "orbit", step: "check", area: "product", decision: "launch" };
export const chart = {
  positions: [
    { id: "lead", kind: "human", actor: "u", parent: null, areas: [] },
    { id: "reviewer", kind: "bot", actor: "reviewer-bot", parent: "lead", areas: ["product"] },
    { id: "other", kind: "bot", actor: "other-bot", parent: "lead", areas: [] },
    { id: "finance", kind: "human", actor: "f", parent: null, areas: ["finance"] },
  ],
  links: [],
  authorizedHumans: { product: ["lead"] },
  rules: [gate],
};

export function fixture(waiting = "Finance", flags = ["mcp.review-sheet-once"]) {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^SELECT|RETURNING/.test(query)) return { toArray: () => statement.all(...binds) };
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  const durable = { sql, rows: workspaceRows(sql), decisions: workspaceDecisionLedger(sql) };
  const calls = [];
  let queue = [];
  const env = {
    CONTEXT_BOT_RUNNER: "on",
    CONTEXT_UNIFIED_INBOX: "test",
    BOT_RUNNER: {
      async fetch(url, request) {
        assert.equal(url, "https://bot-runner/deliver");
        const ask = askOf("/deliver", request.body);
        assert.ok(ask);
        calls.push(ask);
        queue = enqueue(queue, ask.item);
        return Response.json({ ok: true }, { status: calls.length === 1 ? 503 : 200 });
      },
    },
    CONTEXT_AUTHORITY_PREVIEW: "on",
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get(name) {
        assert.equal(name, "workspace:ws");
        return { fetch: (request) => serveWorkspaceStore(durable, request) };
      },
    },
  };
  const sessionFor = (actorUserId, clientId, grantId, scopes = ["context:read", "context:write", "context:private"]) =>
    sessionFromPayload(
      {
        actorUserId,
        clientId,
        grantId,
        defaultWorkspaceId: "ws",
        workspaces: [{ workspaceId: "ws", slug: "test", role: "owner", kind: "shared" }],
        scopes,
        flags,
      },
      null,
      "token",
    );
  const client = workspaceClient(env, "ws");
  const notes = authorityPositionNotes(chart.positions);
  // The workspace object reads the same position notes (`orgChart.js`).
  registerOrgSource(sql, { seats: notes.seats });
  const path = "projects/orbit/lifecycle.csv";
  let content = `id,step,state,owner,waiting_on,approvers,approved,link\ncheck,Review,active,Ops,${waiting},launch,,\nnext,Publish,waiting,Ops,,,,\n`;
  let version = "v1";
  let writes = 0;
  let lifecycleReads = 0;
  let lifecycleGets = 0;
  let lifecycleHeads = 0;
  let afterLifecycleRead;
  const policyPath = "organization/policies/product/launch.md";
  const policyKey = "notes/policy.md";
  let policyVisible = true;
  let sheetVisible = true;
  client.state = async () => ({ home: "object" });
  client.rows.lookup = async ({ paths, userId }) => {
    assert.deepEqual(paths, [policyPath]);
    assert.ok(["u", "review-user", "other-user", "ops-user"].includes(userId));
    if (!policyVisible) return { accessVersion: 2, rows: [{ path: policyPath, found: false }] };
    return {
      accessVersion: 1,
      rows: [
        {
          path: policyPath,
          found: true,
          key: policyKey,
          body: {
            meta: { key: policyKey, etag: "p1" },
            text: `---
area: product
decision: launch
bot_approvals: 2
eligible_positions: [reviewer, other]
allow_proposer_vote: false
escalate_after: 30m
---`,
          },
        },
      ],
    };
  };
  client.mail.bound = async ({ userId }) => {
    const bot = { "review-user": "reviewer-bot", "other-user": "other-bot", "ops-user": "ops" }[userId];
    return { served: true, bots: bot ? [{ bot }] : [] };
  };
  const card = "bots/alex/ops/about.md";
  /** Files of the workspace's own settings, by key: which apps are off (`plugins/enablement.js`). */
  const settings = new Map();
  const forSession = (session) =>
    withPrivacyAuthority(
      {
        env,
        actor: actorFor(session),
        objectReading: { home: "object", workspaceId: "ws", scope: "private", userId: session.actorUserId, client },
        treeEntries: async () => [{ key: card }],
        treeFacts: async ({ ask }) =>
          ask === "jobs"
            ? { served: true, jobs: { areas: "areas" }, roots: [] }
            : {
                served: true,
                props: [
                  {
                    path: card,
                    props: JSON.stringify({
                      properties: {
                        kind: "agent",
                        name: "Ops",
                        mail_name: "ops",
                        belongs_to: "@alex",
                        runs_on: "cloudflare",
                      },
                    }),
                  },
                ],
              },
        list: notes.list,
        treeManifest: notes.treeManifest,
        async head(key) {
          if (key === path && !sheetVisible) return null;
          if (key === path) lifecycleHeads += 1;
          return key === path ? { etag: version, size: content.length } : notes.get(key);
        },
        async get(key) {
          if (settings.has(key)) return { etag: "settings", text: async () => settings.get(key) };
          if (key !== path) return notes.get(key);
          if (!sheetVisible) return null;
          lifecycleGets += 1;
          const hook = afterLifecycleRead;
          if (hook !== undefined && ++lifecycleReads === hook.read) {
            afterLifecycleRead = undefined;
            await hook.run();
          }
          return { etag: version, text: async () => content, size: content.length };
        },
        async put(key, next, options) {
          if (key !== path) return { etag: "aux" };
          assert.equal(options?.onlyIf?.etagMatches, version);
          content = next;
          version = "v2";
          writes += 1;
          return { etag: version };
        },
      },
      { rules: { etag: "acl", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }, ...authorityNoteFolders], notes: [] } },
    );
  const as = (session) => (args) => authorityAction({ session, store: forSession(session), args });
  const runner = sessionFor("review-user", "context_bot_runner_reviewer-bot", "review-grant");
  const owner = sessionFor("u", "context_console", "g");
  const ops = sessionFor("ops-user", "connector", "ops-grant", ["context:read", "context:private"]);
  return {
    act: as(owner),
    runnerReviews: () => decisionReviews({ store: forSession(runner), session: runner, bot: "reviewer-bot" }),
    sweep: async () => {
      const tasks = [];
      const store = Object.assign(Object.create(forSession(runner)), { defer: (work) => tasks.push(work) });
      scheduleDecisionSweep({ store, session: runner, bot: "reviewer-bot" });
      for (const work of tasks) await work();
    },
    review: as(sessionFor("review-user", "connector", "review-grant")),
    other: as(sessionFor("other-user", "connector", "other-grant")),
    content: () => content,
    setPositions: notes.setPositions,
    onLifecycleRead(read, run) {
      lifecycleReads = 0;
      afterLifecycleRead = { read, run };
    },
    addHold: () => {
      content = content.replace("active,Ops,,", "active,Ops,Legal,");
      version = "v3";
    },
    writes: () => writes,
    lifecycleGets: () => lifecycleGets,
    lifecycleHeads: () => lifecycleHeads,
    queue: () => queue,
    readFeedback: (args) => callToolForSession({ name: "manage", arguments: args }, forSession(ops), ops),
    hidePolicy: () => { policyVisible = false; },
    /** The project's sheet is no longer where it was, as when the project is archived. */
    hideSheet: () => { sheetVisible = false; },
    calls,
    client,
    settings,
  };
}
