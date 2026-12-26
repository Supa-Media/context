import assert from "node:assert/strict";
import test from "node:test";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { storeForSession } from "../src/sessionStore.js";
import { decorateRequestStore } from "../src/http/requestStore.js";
import { callTool } from "../src/tools/dispatch.js";
import { translateFetch, translateSearch } from "../src/tools/v2/searchFetch.js";
import { openedFromObject } from "../src/store/objectBinding.js";
import { durableSqlite } from "./durableSqlite.mjs";

async function fixture(extraAreas, flags = []) {
  const ops = [];
  const manifestFolders = [];
  const workspaceId = "ws_fixture";
  const notes = {
    "index.md": "# Audit fixture\n\nA local workspace.",
    "areas/about.md": "---\nrole: areas\n---\n# Areas",
    "areas/ops/about.md": "---\nowner: Grok Bot\nposition: operations\n---\n# Ops",
    "organization/positions/chief.md": "---\nkind: human\nactor: user_fixture\n---\n# Chief",
    "organization/positions/operations.md": "---\nkind: bot\nactor: grok-bot\nreports_to: chief\n---\n# Operations",
    "areas/bots/grok-bot/about.md": "---\nkind: agent\nmail: grok-bot\n---\n# Grok Bot",
    "areas/ops/plan.md": "# Plan\n\nRun the local fixture.",
  };
  for (let i = 0; i < extraAreas; i++) {
    notes[`organization/positions/analyst-${i}.md`] = "---\nkind: bot\nreports_to: operations\n---\n# Analyst";
    notes[`areas/extra-${i}/about.md`] = "---\nowner: Grok Bot\nposition: operations\n---\n# Another held area";
  }
  const privacy = {
    etag: "m.1", accessVersion: 1, notes: [],
    folders: ["areas", "organization/positions"].map((prefix) => ({ prefix, visibility: "team" })),
  };

  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => workspaceId },
    storage: {
      sql, transactionSync: transact,
      sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {},
    },
    waitUntil: (promise) => promise.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const env = {
    CONTEXT_AUTHORITY_PREVIEW_WORKSPACE: "fixture",
    GATEWAY_SECRET: "fixture-only-secret-not-for-deployment",
    BENCH_WORLD_BUCKETS: () => ({
      get: async () => null, head: async () => null, list: async () => ({ objects: [], truncated: false }),
    }),
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get(name) {
        assert.equal(name, `workspace:${workspaceId}`);
        return {
          async fetch(request) {
            const { op } = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call")));
            const body = ["ws.facts", "ws.rows.manifest", "ws.bots.check", "ws.bots.checkin"].includes(op) ? await request.clone().json() : null;
            const key = op === "ws.facts" ? `${op}:${body.ask}` : op;
            // Which folder a listing asked for: "" is the whole tree, a scan of every row the object holds.
            if (op === "ws.rows.manifest") manifestFolders.push(body.folder ?? "");
            const entry = { op: key, status: null, ...(op.startsWith("ws.bots.check") ? { once: body.once === true } : {}) };
            ops.push(entry);
            const response = await object.fetch(request);
            entry.status = response.status;
            return response;
          },
        };
      },
    },
  };
  const object = new WorkspaceStore(state, env);
  const raw = object.ready();
  raw.rows.pinWorkspace(workspaceId);
  const folders = [
    "organization", "organization/positions", "areas", "areas/bots", "areas/bots/grok-bot", "areas/ops",
    ...Array.from({ length: extraAreas }, (_, i) => `areas/extra-${i}`),
  ];
  raw.rows.put(folders.map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
  for (const [index, [path, body]] of Object.entries(notes).entries()) {
    const noteId = "0199a000-0000-7000-8000-" + String(index + 1).padStart(12, "0");
    const storageKey = `notes/${noteId}.md`;
    const { etag } = await raw.objects.put(storageKey, body);
    raw.rows.put([{
      id: `row-${index}`, path, noteId, storageKey, etag,
      uploaded: Date.now(), size: body.length, kind: "file", at: 2,
    }]);
  }
  raw.rows.putRules(privacy, "member");
  raw.rows.setHome("object");
  raw.rows.setEncryption("none");
  raw.members.put("members", [{
    userId: "user_fixture", personalWorkspaceId: "personal_fixture", role: "editor", groups: [], at: 1,
  }]);
  raw.members.setHome("object");
  raw.rows.markBackfilled(1);
  const client = workspaceClient(env, workspaceId);
  const bound = await client.mail.bind({
    scope: "team", groups: [], audience: "member", grantId: "grant_bound", bot: "grok-bot", name: "Grok Bot",
  });
  assert.equal(bound.ok, true);
  let fallbacks = 0;
  const miss = async () => {
    fallbacks++;
    throw new Error("Unexpected control-plane fallback");
  };
  const control = {
    privacyAuthority: () => ({ rules: privacy }),
    getStorageBinding: miss,
    noteIdLookup: miss, noteIdWrote: miss, noteIdAdopt: miss, noteIdRemoved: miss,
    readTreeManifest: miss, readTreeFacts: miss,
    botHooks: async () => ({}),
  };
  const session = {
    workspaceId, workspaceSlug: "fixture", scopes: ["context:read", "context:write"], accessToken: "fixture",
    actorUserId: "user_fixture", scope: "team", role: "editor", grantedGroups: [], workspaceKind: "shared", flags,
  };
  const pending = await openedFromObject(session, env, control);
  assert.equal(pending.reason, "none_kept");
  const kept = await pending.keep({
    binding: {
      workspaceId, status: "active", provider: "r2", endpoint: "https://fixture.invalid", bucket: "fixture",
      accountId: "fixture", accessKeyId: "fake", secretAccessKey: "fake", notesHome: "object",
    },
    privacy, idLayout: "keys", keyed: true, encryptionKey: null, rotation: null, managedEncryption: null,
  });
  assert.equal(kept.kept, true);
  return async function run(name, args, bound = true) {
    ops.length = 0;
    manifestFolders.length = 0;
    const grantId = bound ? "grant_bound" : "grant_plain";
    const actorClientId = bound ? "context_bot_runner_grok-bot" : "fixture_reader";
    const requestSession = { ...session, grantId, actorClientId };
    const store = await storeForSession(requestSession, env, control);
    const deferred = [];
    const ctx = { waitUntil: (work) => deferred.push(work) };
    decorateRequestStore(store, {
      session: requestSession, controlPlane: control, env, ctx,
      request: new Request("https://gateway.invalid/mcp"), origin: "https://gateway.invalid",
    });
    Object.defineProperty(store, "actor", {
      value: { workspaceId, grantId, name: "@fixture", userId: session.actorUserId, clientId: actorClientId },
    });
    const translator = { fetch: translateFetch, search: translateSearch }[name];
    const tool = translator?.(args) ?? { name, arguments: args };
    assert.ok(tool.name, tool.error);
    const result = await callTool(tool.name, tool.arguments, store, "team", { session: requestSession });
    await Promise.all(deferred);
    assert.equal(fallbacks, 0);
    const text = result.content?.map((part) => part.text).join("\n") ?? "";
    assert.equal(result.isError, undefined, text);
    assert.ok(ops.every(({ status }) => status === 200), JSON.stringify(ops));
    const byOp = {};
    for (const { op } of ops) byOp[op] = (byOp[op] ?? 0) + 1;
    return { text, byOp, folders: [...manifestFolders].sort(), once: ops.flatMap((entry) => ("once" in entry ? [entry.once] : [])) };
  };
}

// Include session-store opening and awaited background work. Authentication and MCP framing sit outside this test.
test("agent tool calls stay within WorkspaceStore budgets", async (t) => {
  const external = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  const checkIn = { for: "Grok Bot", check: true };
  const plan = "areas/ops/plan.md";
  const cases = [
    { label: "overview", name: "orient", args: {}, bound: false, cap: 7, op: "ws.orient.survey", text: /^# Context/ },
    // Check-ins read the org chart once more (`orient/orgGuide.js`): the bot's positions and what moved. The fixture's
    // position notes are the chart now (no publish step), so the check finds the bot seated and reads two more facts.
    { label: "unbound check", name: "orient", args: checkIn, bound: false, cap: 14, op: "ws.rows.manifest", text: /^# Areas Grok Bot holds/ },
    { label: "runner first check", name: "orient", args: checkIn, cap: 19, op: "ws.bots.check", text: /^# Areas Grok Bot holds/ },
    { label: "runner repeat check", name: "orient", args: checkIn, cap: 8, op: "ws.bots.check", text: /^Nothing new/ },
    { label: "runner work without reviews", name: "orient", args: { ...checkIn, work: true }, cap: 9, op: "ws.decisions.hasReview", text: /"total":0,"tasks":\[\]/ },
    { label: "area", name: "orient", args: { area: "areas/ops" }, cap: 15, op: "ws.rows.manifest", text: /^# Area: Ops/ },
    { label: "fetch", name: "fetch", args: { id: plan }, cap: 4, op: "get", text: /Run the local fixture/ },
    { label: "search", name: "search", args: { query: "fixture" }, cap: 3, op: "ws.search", text: /areas\/ops\/plan\.md/ },
    { label: "fetch mail", name: "fetch", args: { id: plan, args: { mail: true } }, cap: 5, op: "ws.mail.read", text: /No mail on this note yet/ },
  ];
  const small = await fixture(0);
  const large = await fixture(10);
  for (const { label, name, args, bound, cap, op, text } of cases) {
    await t.test(label, async () => {
      const baseline = await small(name, args, bound);
      const expanded = await large(name, args, bound);
      for (const measured of [baseline, expanded]) {
        assert.match(measured.text, text);
        const calls = Object.values(measured.byOp).reduce((sum, count) => sum + count, 0);
        assert.ok(calls <= cap, `Expected at most ${cap} calls, got ${calls}: ${JSON.stringify(measured.byOp)}`);
        assert.equal(measured.byOp["ws.open"], 1);
        assert.equal(measured.byOp[op], 1);
      }
      assert.deepEqual(expanded.byOp, baseline.byOp, "Ten additional visible areas and positions must add no object calls");
      if (args.work) {
        assert.equal(expanded.byOp["ws.rows.manifest"], undefined, "Empty review polls must skip chart listing");
        assert.equal(expanded.byOp["ws.rows.lookup"], undefined, "Empty review polls must skip chart note reads");
      }
    });
  }
  assert.equal(external.mock.callCount(), 0);
});

// Orient's area seats and a bot's check-in list only the folders they read (flag `mcp.orient-narrow-listing`): the
// whole-tree listing they asked for read every row the workspace object holds (`ws.rows.manifest` with no folder,
// 53.2M rows in 15 h of production, MCP Speed Budgets run 50998523504, 2026-12-22). Same answers, flag on or off.
test("orient's overview and a bot's check-in never list the whole tree with mcp.orient-narrow-listing on", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  const checkIn = { for: "Grok Bot", check: true };
  const off = await fixture(10);
  const on = await fixture(10, ["mcp.orient-narrow-listing"]);
  const stamp = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
  for (const [label, args, bound, folders] of [
    ["overview", {}, false, ["areas"]],
    ["unbound check", checkIn, false, ["areas", "bots", "organization/policies", "policies"]],
    ["runner first check", checkIn, true, ["areas", "bots", "organization/policies", "policies"]],
  ]) {
    await t.test(label, async () => {
      const before = await off("orient", args, bound);
      const after = await on("orient", args, bound);
      assert.ok(before.folders.includes(""), `with the flag off the whole tree is listed: ${JSON.stringify(before.folders)}`);
      assert.deepEqual(after.folders, folders);
      // Two fixtures save their notes in the same millisecond, so "Recently updated" may order ties either way.
      const same = (text) => text.replace(stamp, "").split("\n").filter((line) => !line.endsWith(" — just now")).join("\n");
      assert.equal(same(after.text), same(before.text));
    });
  }
});

// SUPA-322: with `mcp.orient-one-trip-check` the object finds the binding, looks for unread sheets and answers in one
// call. Sabotage: drop the flag's branch in `orient/botCheck.js`, or have it ask `boundAs` or the sweep again → fails.
test("a runner's repeat check-in asks its workspace object once with mcp.orient-one-trip-check on, and says the same", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  const off = await fixture(0);
  const on = await fixture(0, ["mcp.orient-one-trip-check"]);
  const total = ({ byOp }) => Object.values(byOp).reduce((sum, count) => sum + count, 0);
  const args = { for: "Grok Bot", check: true };
  for (const extra of [{}, {}, {}, { work: true }]) {
    const before = await off("orient", { ...args, ...extra });
    const after = await on("orient", { ...args, ...extra });
    assert.equal(before.byOp["ws.mail.bound"] >= 1 && before.byOp["ws.lifecycle.stale"] === 1 && before.byOp["ws.bots.check"] === 1, true, JSON.stringify(before.byOp));
    assert.equal(after.byOp["ws.bots.checkin"], 1);
    for (const op of ["ws.lifecycle.stale", "ws.bots.check"]) assert.equal(after.byOp[op], undefined, op);
    assert.ok(total(after) <= total(before) - (/^Nothing new/.test(before.text) || extra.work ? 4 : 2), `${total(before)} → ${total(after)}: ${JSON.stringify(after.byOp)}`);
    if (/^Nothing new/.test(before.text)) assert.equal(after.byOp["ws.mail.bound"], undefined);
    t.diagnostic(`${total(before)} → ${total(after)} object calls`);
  }
  const plain = (text) => text.replace(/cursor: "\d+"/, "cursor");
  assert.equal(plain((await on("orient", args)).text), plain((await off("orient", args)).text));
});

// SUPA-322: only the flag asks the object to look each thing up once, in either kind of check-in, through the real tool
// call. Sabotage: have `tools/dispatch.js` set `orientCheckOnce` always, or never → fails.
test("a check-in looks each thing up once only with mcp.orient-check-once on", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  const args = { for: "Grok Bot", check: true };
  for (const [flags, once] of [[[], false], [["mcp.orient-one-trip-check"], false], [["mcp.orient-check-once"], true], [["mcp.orient-check-once", "mcp.orient-one-trip-check"], true]]) {
    const run = await fixture(0, flags);
    for (const extra of [{}, { work: true }]) assert.deepEqual((await run("orient", { ...args, ...extra })).once, [once], JSON.stringify({ flags, extra }));
  }
});

// SUPA-365: the bot's card is settled in one call, and a check-in makes no more calls than it did. Sabotage: have
// `tools/dispatch.js` mark `orientCardAnswerOff` always → fails; ask the object twice in `orient/boundAs.js` → fails.
test("a check-in with mcp.orient-card-answer on makes no more object calls, and says the same", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  const total = ({ byOp }) => Object.values(byOp).reduce((sum, count) => sum + count, 0);
  const plain = (text) => text.replace(/cursor: "\d+"/, "cursor").replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "");
  for (const others of [[], ["mcp.orient-one-trip-check"], ["mcp.orient-parallel-binding"]]) {
    const off = await fixture(0, others);
    const on = await fixture(0, [...others, "mcp.orient-card-answer"]);
    for (const args of [{ for: "Grok Bot", check: true }, { for: "Grok Bot", check: true }, { for: "Grok Bot", check: true, work: true }, { for: "Grok Bot" }]) {
      const before = await off("orient", args);
      const after = await on("orient", args);
      assert.ok(total(after) <= total(before), `${total(before)} → ${total(after)}: ${JSON.stringify(after.byOp)}`);
      assert.equal(before.byOp["ws.facts:botCard"], undefined);
      const inOneTrip = args.check === true && others.includes("mcp.orient-one-trip-check");
      assert.equal(after.byOp["ws.facts:botCard"], inOneTrip ? undefined : 1);
      if (!args.work) assert.equal(plain(after.text), plain(before.text));
    }
  }
});
