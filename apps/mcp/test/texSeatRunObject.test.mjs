/**
 * A SEAT RUN READS NO GROUP-ONLY NOTE, judged by the real workspace object (SUPA-254; Torvalds's review of #1796 at
 * 22f7f9cd, 2026-12-24). The seat token carries no names, but the workspace object adds the person's own groups back
 * (`members.js` `judgedReader`), and `search` with `grep` returned the object's answer without checking each path. So a
 * run woken by another member's ask could read a note shared only with a group the person is in.
 *
 * The fixture is `orientBatchedReads.test.mjs`'s: a real `WorkspaceStore` on SQLite, reached through `WORKSPACE_STORE`,
 * with members kept in the object. The folder `hr` is visible to `@hr`; Mira is in `hr`. Every tool in
 * `SEAT_RUN_READS` is called as the seat run, as Mira on their own connection (who does see `hr/pay.md`, so the check
 * can fail), and as another editor who is not in `hr`. Made-up people only.
 */
import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import test from "node:test";

import { WorkspaceStore } from "../src/workspaceStore.js";
import { storeForSession } from "../src/sessionStore.js";
import { decorateRequestStore } from "../src/http/requestStore.js";
import { openedFromObject } from "../src/store/objectBinding.js";
import { sessionFromPayload } from "../src/session.js";
import { callToolForSession } from "../src/tools/session.js";
import { SEAT_RUN_READS } from "../src/tools/seatRun.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { durableSqlite } from "./durableSqlite.mjs";

const PATH = "inbox/mail/direct/pos-12--pos-20.md";
const BOX = "mb_0123456789abcdef";
const AT = "2026-12-24T20:06:00.000Z";
const workspaceId = "ws_supa";
const MARK = "zq-marker";

const NOTES = {
  "index.md": "# Supa\n",
  [PATH]: `# Mail\n\n\`\`\`mail\n- ${AT} steve-jobs (steve-jobs) to role:pos-12 [ask] [used 0%]: Can you share the ${MARK} pay?\n\`\`\`\n`,
  "hr/mail/pay-thread.md": `# HR mail\n\n\`\`\`mail\n- ${AT} mira (mira) to jon [ask] [used 0%]: The ${MARK} bonus in hr?\n\`\`\`\n`,
  "shared/team.md": `# Team\n\nThe ${MARK} launch is Friday.\n`,
  "hr/pay.md": `# Pay\n\nThe ${MARK} salary is 1.\n`,
  "diary/private.md": `# Private\n\nMira's ${MARK} diary.\n`,
};
const PRIVACY = {
  etag: "m.1",
  accessVersion: 1,
  notes: [],
  folders: [
    { prefix: "shared", visibility: "team" },
    { prefix: "inbox", visibility: "team" },
    { prefix: "hr", visibility: "@hr" },
    { prefix: "diary", visibility: "private" },
  ],
};

async function fixture() {
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => workspaceId },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const seatReads = [];
  let recording = false;
  const env = {
    GATEWAY_SECRET: "fixture-only-secret-not-for-deployment",
    BENCH_WORLD_BUCKETS: () => ({ get: async () => null, head: async () => null, list: async () => ({ objects: [], truncated: false }) }),
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: () => ({
        async fetch(request) {
          const { op } = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call")));
          const body = await request.clone().json().catch(() => ({}));
          if (recording && typeof op === "string" && op.startsWith("ws.") && body.userId === "user_mira") seatReads.push({ op, seatRun: body.seatRun === true });
          return object.fetch(request);
        },
      }),
    },
  };
  const object = new WorkspaceStore(state, env);
  const raw = object.ready();
  raw.rows.pinWorkspace(workspaceId);
  raw.rows.put(["shared", "inbox", "inbox/mail", "inbox/mail/direct", "hr", "hr/mail", "diary"].map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
  for (const [index, [path, body]] of Object.entries(NOTES).entries()) {
    const noteId = "0199a000-0000-7000-8000-" + String(index + 1).padStart(12, "0");
    const storageKey = `notes/${noteId}.md`;
    const { etag } = await raw.objects.put(storageKey, body);
    raw.rows.put([{ id: `row-${index}`, path, noteId, storageKey, etag, uploaded: Date.now(), size: body.length, kind: "file", at: 2 }]);
  }
  raw.rows.putRules(PRIVACY, "member");
  raw.rows.setHome("object");
  raw.rows.setEncryption("none");
  raw.members.put("members", [
    { userId: "user_mira", personalWorkspaceId: "personal_mira", role: "owner", groups: ["hr"], at: 1 },
    { userId: "user_jon", personalWorkspaceId: "personal_jon", role: "editor", groups: [], at: 1 },
  ]);
  raw.members.setHome("object");
  raw.rows.markBackfilled(1);
  const miss = async () => {
    throw new Error("Unexpected control-plane fallback");
  };
  const control = {
    privacyAuthority: () => ({ rules: PRIVACY }),
    getStorageBinding: miss,
    noteIdLookup: miss, noteIdWrote: miss, noteIdAdopt: miss, noteIdRemoved: miss,
    readTreeManifest: miss, readTreeFacts: miss,
    botHooks: async () => ({}),
  };
  const base = { workspaceId, workspaceSlug: "supa", scopes: ["context:read", "context:write"], accessToken: "fixture", scope: "team", grantedGroups: [], workspaceKind: "shared", flags: [] };
  const pending = await openedFromObject({ ...base, actorUserId: "user_mira", role: "editor" }, env, control);
  const kept = await pending.keep({
    binding: { workspaceId, status: "active", provider: "r2", endpoint: "https://fixture.invalid", bucket: "fixture", accountId: "fixture", accessKeyId: "fake", secretAccessKey: "fake", notesHome: "object" },
    privacy: PRIVACY, idLayout: "keys", keyed: true, encryptionKey: null, rotation: null, managedEncryption: null,
  });
  assert.equal(kept.kept, true);

  const call = async function call(session, name, args) {
    const store = await storeForSession(session, env, control);
    const deferred = [];
    decorateRequestStore(store, { session, controlPlane: control, env, ctx: { waitUntil: (work) => deferred.push(work) }, request: new Request("https://gateway.invalid/mcp"), origin: "https://gateway.invalid" });
    recording = session.seatRun !== undefined;
    const result = await callToolForSession({ name, arguments: args }, store, session, { legacy: true });
    recording = false;
    await Promise.all(deferred);
    return JSON.stringify(result);
  };
  call.client = workspaceClient(env, workspaceId);
  call.seatReads = seatReads;
  return call;
}

const seat = () =>
  sessionFromPayload(
    {
      grantId: "grant_mira_texts", clientId: "context_texts", clientName: "Tex", actorUserId: "user_mira",
      scopes: ["context:read", "context:write"], expiresAt: Date.now() + 600_000, toolsListedAt: 0, defaultWorkspaceId: workspaceId,
      workspaces: [{ workspaceId, slug: "supa", role: "editor", kind: "shared", grantedNames: [] }],
      seatRun: { workspaceId, path: PATH, mailboxId: BOX, asks: [{ at: AT, from: "steve-jobs" }] },
      flags: [],
    },
    null,
    "cat_seat_run_token_000000000000",
    { seatRun: true },
  );
const person = (actorUserId, role) => ({ workspaceId, workspaceSlug: "supa", scopes: ["context:read", "context:write"], accessToken: "fixture", actorUserId, scope: "team", role, grantedGroups: [], workspaceKind: "shared", flags: [] });

/** Every read a seat run may make, in each shape that searches or lists. */
const READS = [
  ["read_note", { path: "hr/pay.md" }],
  ["read_notes", { paths: ["hr/pay.md", "shared/team.md"] }],
  ["list_notes", {}],
  ["list_notes", { prefix: "hr" }],
  ["search", { query: MARK }],
  ["search", { query: MARK, args: { grep: true } }],
  ["search", { query: MARK, args: { grep: true, prefix: "hr" } }],
  ["search", { query: MARK, args: { mail: true } }],
  ["search_notes", { query: MARK }],
  ["search_notes", { grep: MARK }],
  ["search_notes", { grep: MARK, prefix: "hr" }],
  ["search_notes", { mail: true, query: MARK }],
  ["fetch", { id: "hr/pay.md" }],
  ["related_notes", { path: "shared/team.md" }],
];

test("a seat run reads no note shared only with a group its person is in, through every tool it may call, judged by the real object", async () => {
  const call = await fixture();
  const seatReads = call.seatReads;
  for (const [name] of READS) assert.ok(SEAT_RUN_READS.has(name), `${name} is a seat run read`);
  for (const name of SEAT_RUN_READS) assert.ok(READS.some(([each]) => each === name), `${name} is covered`);
  // Mira, on their own connection, is in hr and reads the group note: the fixture can leak.
  const own = await call(person("user_mira", "owner"), "search_notes", { grep: MARK });
  assert.match(own, /salary is 1/, own.slice(0, 400));
  for (const [name, args] of READS) {
    const answer = await call(seat(), name, args);
    const echoed = JSON.stringify(args).includes("hr/pay");
    assert.doesNotMatch(answer, /salary is 1/, `${name} ${JSON.stringify(args)}: ${answer.slice(0, 400)}`);
    if (!echoed) assert.doesNotMatch(answer, /hr\/pay/, `${name} ${JSON.stringify(args)}: ${answer.slice(0, 400)}`);
    assert.doesNotMatch(answer, /diary/, `${name} ${JSON.stringify(args)}: ${answer.slice(0, 400)}`);
    const other = await call(person("user_jon", "editor"), name, args);
    assert.doesNotMatch(other, /salary is 1/, `other editor ${name}`);
  }
  // Mail search: the object finds the hr mail thread for Mira, who is in hr, and not for a seat run judged as Mira.
  const mailAs = async (seatRun) => (await call.client.facts({ ask: "mail", q: "bonus", scope: "team", groups: [], audience: "member", userId: "user_mira", ...(seatRun ? { seatRun: true } : {}) })).hits.map((hit) => hit.path);
  assert.deepEqual(await mailAs(false), ["hr/mail/pay-thread.md"]);
  assert.deepEqual(await mailAs(true), []);
  // Every object read a seat run makes carries the seat flag, lookup and manifest included.
  assert.ok(seatReads.length > 0);
  assert.deepEqual(seatReads.filter((each) => each.seatRun !== true), []);
  assert.ok(seatReads.some((each) => each.op === "ws.rows.lookup") && seatReads.some((each) => each.op === "ws.rows.manifest"), JSON.stringify(seatReads));
  // The team's note is still read.
  assert.match(await call(seat(), "search_notes", { grep: MARK }), /launch is Friday/);
});
