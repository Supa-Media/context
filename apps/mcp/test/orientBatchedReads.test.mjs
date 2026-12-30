/**
 * One orient call's reads batched (flag `mcp.orient-batched-reads`, `tools/dispatch.js` `batchedReadsView`): which
 * folder does each job asked once, bot and assistant cards read once, person-owned area seats in one props read, and a
 * check-in's stale lifecycle sheets handed over with one lookup. Production (MCP Speed Budgets run 51229616254,
 * 2026-12-23): orient p50 1175 ms, `obj:ws.rows.lookup` p50 8.5 s in 27% of calls, area seats p50 2.3 s in 19%.
 * The fixture is `agentCallBudgets.test.mjs`'s, with ten person-owned areas, their delegates' cards and ten
 * lifecycle sheets the object has not read. Same answers flag on or off; fewer object calls on.
 *
 * Sabotage record (temporary local edits, reverted; each fails the named test):
 *   `batchedReadsView` asks jobs every time        -> "... asks the workspace far fewer times" (jobs 21, not 1)
 *   `sweepTogether` skips `prime`                   -> "... one lookup" (10 lookups)
 *   `rememberedCards` returns null                  -> "... asks the workspace far fewer times" (manifest count grows)
 */
import assert from "node:assert/strict";
import test from "node:test";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { storeForSession } from "../src/sessionStore.js";
import { decorateRequestStore } from "../src/http/requestStore.js";
import { callTool } from "../src/tools/dispatch.js";
import { callToolForSession } from "../src/tools/session.js";
import { translateFetch, translateSearch } from "../src/tools/v2/searchFetch.js";
import { openedFromObject } from "../src/store/objectBinding.js";
import { durableSqlite } from "./durableSqlite.mjs";

const DELAY = { get: 0 };

async function fixture(extraAreas, flags = [], { withoutAssistants = false } = {}) {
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
    notes[`areas/people/p${i}.md`] = `---\nkind: person\nholder: "@p${i}"\ndelegate: Helper ${i}\n---\n`;
    if (!withoutAssistants) notes[`bots/p${i}/helper-${i}/about.md`] = `---\nholder: Helper ${i}\nbot: grok\nbelongs_to: "@p${i}"\nmail: helper-${i}\n---\n`;
    notes[`areas/owned-${i}/about.md`] = `---\nowner: "@p${i}"\n---\n# Owned`;
    notes[`projects/p${i}/lifecycle.csv`] = "id,step,type,owner,approvers,due,state,by,at,link,approved\nbrief,Write the brief,blocking,Grok Bot,,,active,,,,\n";

    notes[`organization/positions/analyst-${i}.md`] = "---\nkind: bot\nreports_to: operations\n---\n# Analyst";
    notes[`areas/extra-${i}/about.md`] = "---\nowner: Grok Bot\nposition: operations\n---\n# Another held area";
  }
  const privacy = {
    etag: "m.1", accessVersion: 1, notes: [],
    folders: ["areas", "organization/positions", "bots", "projects"].map((prefix) => ({ prefix, visibility: "team" })),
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
    CONTEXT_DELEGATE_SEAT: "on",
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
            const body = op === "ws.facts" || op === "ws.rows.manifest" ? await request.clone().json() : null;
            const key = op === "ws.facts" ? `${op}:${body.ask}` : op;
            // Which folder a listing asked for: "" is the whole tree, a scan of every row the object holds.
            if (op === "ws.rows.manifest") manifestFolders.push(body.folder ?? "");
            const entry = { op: key, status: null, paths: body?.paths };
            ops.push(entry);
            if (op === "get" && DELAY.get) await new Promise((resolve) => setTimeout(resolve, DELAY.get));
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
    "areas/people", "bots", "projects", ...Array.from({ length: extraAreas }, (_, i) => [`areas/owned-${i}`, `bots/p${i}`, `bots/p${i}/helper-${i}`, `projects/p${i}`]).flat(),
  ];
  raw.rows.put(folders.map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
  const uploadedAt = Date.now();
  for (const [index, [path, body]] of Object.entries(notes).entries()) {
    const noteId = "0199a000-0000-7000-8000-" + String(index + 1).padStart(12, "0");
    const storageKey = `notes/${noteId}.md`;
    const { etag } = await raw.objects.put(storageKey, body);
    raw.rows.put([{
      id: `row-${index}`, path, noteId, storageKey, etag,
      uploaded: uploadedAt + index, size: body.length, kind: "file", at: 2,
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
  return async function run(name, args, bound = true, viaSession = false) {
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
    const result = viaSession
      ? await callToolForSession(tool, store, requestSession)
      : await callTool(tool.name, tool.arguments, store, "team", { session: requestSession });
    await Promise.all(deferred);
    assert.equal(fallbacks, 0);
    const text = result.content?.map((part) => part.text).join("\n") ?? "";
    assert.equal(result.isError, undefined, text);
    assert.ok(ops.every(({ status }) => status === 200), JSON.stringify(ops));
    const byOp = {};
    for (const { op } of ops) byOp[op] = (byOp[op] ?? 0) + 1;
    return { text, byOp, seq: ops.map((o) => o.op), folders: [...manifestFolders].sort(), propsPaths: ops.filter((o) => o.op === "ws.facts:props").map((o) => o.paths ?? []) };
  };
}


const FLAGS = ["mcp.orient-narrow-listing", "mcp.review-sheet-once", "mcp.authority-markdown-reads"];
const BATCHED = [...FLAGS, "mcp.orient-batched-reads", "mcp.check-sweep-behind"];
// The three check-in flags SUPA-468 turns on for MCP, tested one at a time and together against the same flags off.
const ROUTED_BASE = FLAGS.filter((flag) => flag !== "mcp.orient-narrow-listing");
const ROUTED_BATCHED = [...ROUTED_BASE, "mcp.orient-batched-reads"];
const ROUTED_NARROW = [...ROUTED_BASE, "mcp.orient-narrow-listing"];
const ROUTED_ALL = [...ROUTED_BASE, "mcp.orient-batched-reads", "mcp.orient-narrow-listing", "mcp.check-sweep-behind"];
const checkIn = { for: "Grok Bot", check: true };
const stamp = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
// The minute can turn between the two answers, so "as of" is left out too. A batched sweep hands its lifecycle sheets
// over in parallel, so equal-priority lifecycle lines can arrive in either order; compare those lines as a set.
const same = (text) => {
  const lines = text.replace(stamp, "").replace(/as of \d{4}-\d\d-\d\dT\d\d:\d\dZ/g, "as of now").split("\n").filter((line) => !line.endsWith(" — just now"));
  const start = lines.indexOf("Recently updated:");
  if (start >= 0) {
    const end = lines.findIndex((line, index) => index > start && line.endsWith(":"));
    const stop = end < 0 ? lines.length : end;
    lines.splice(start + 1, stop - start - 1, ...lines.slice(start + 1, stop).sort());
  }
  const checkIn = lines.findIndex((line) => /^\d+ new for /.test(line));
  const summary = lines.findIndex((line, index) => index > checkIn && line.startsWith("Your last 24h:"));
  if (checkIn >= 0 && summary > checkIn) {
    const items = [];
    for (let index = checkIn + 1; index < summary;) {
      if (!lines[index].startsWith("- lifecycle step ")) break;
      const item = [lines[index++]];
      if (lines[index]?.startsWith("  ")) item.push(lines[index++]);
      items.push(item);
    }
    if (items.length > 1) lines.splice(checkIn + 1, items.flat().length, ...items.sort(([a], [b]) => a.localeCompare(b)).flat());
  }
  return lines.join("\n");
};
const total = (byOp) => Object.values(byOp).reduce((sum, count) => sum + count, 0);

test("overview reuses the visible person cards when resolving area seats", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected external fetch"); });
  const run = await fixture(10, BATCHED, { withoutAssistants: true });
  const result = await run("orient", {}, false);
  const reads = result.propsPaths.filter((paths) => paths.includes("areas/people/p0.md"));
  // One area read and one bot-card search; seat resolution must not request the person cards again.
  assert.equal(reads.length, 2, JSON.stringify(result.propsPaths));
  assert.match(result.text, /owner @p0/);
});

test("orient with mcp.orient-batched-reads gives the same answers and asks the workspace far fewer times", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  const off = await fixture(10, FLAGS);
  const on = await fixture(10, BATCHED);
  for (const [label, args, bound, most] of [
    ["overview", {}, false, 12],
    ["area", { area: "areas/ops" }, true, 12],
    ["unbound check", checkIn, false, 20],
    ["runner first check", checkIn, true, 45],
    ["runner repeat check", checkIn, true, 8],
  ]) {
    await t.test(label, async () => {
      const before = await off("orient", args, bound);
      const after = await on("orient", args, bound);
      assert.equal(same(after.text), same(before.text));
      assert.ok(total(after.byOp) <= most, `at most ${most} calls, got ${total(after.byOp)}: ${JSON.stringify(after.byOp)}`);
      assert.ok(total(after.byOp) <= total(before.byOp), `${JSON.stringify(after.byOp)} vs ${JSON.stringify(before.byOp)}`);
      assert.ok((after.byOp["ws.facts:jobs"] ?? 0) <= 1, `jobs asked once: ${JSON.stringify(after.byOp)}`);
    });
  }
});

test("a connected app's orient receives its feature flags through callToolForSession", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  const direct = await fixture(10, BATCHED);
  const routed = await fixture(10, BATCHED);
  const expected = await direct("orient", {}, false);
  const actual = await routed("orient", {}, false, true);
  assert.equal(same(actual.text), same(expected.text));
  assert.deepEqual(actual.folders, expected.folders);
  assert.ok(
    total(actual.byOp) <= 12,
    `the routed flag should batch orient's reads; got ${total(actual.byOp)} calls: ${JSON.stringify(actual.byOp)}`,
  );

  const expectedList = await direct("list_notes", { prefix: "areas/" }, false);
  const actualList = await routed("list_notes", { prefix: "areas/" }, false, true);
  assert.equal(same(actualList.text), same(expectedList.text));
  assert.ok(
    total(actualList.byOp) <= total(expectedList.byOp),
    `the routed flag should keep tree listing narrow; got ${total(actualList.byOp)} calls vs ${total(expectedList.byOp)}`,
  );
  const expectedCheck = await direct("orient", checkIn, true);
  const actualCheck = await routed("orient", checkIn, true, true);
  assert.equal(same(actualCheck.text), same(expectedCheck.text));
  assert.equal(actualCheck.byOp["ws.lifecycle.saved"], 10);
  assert.equal(expectedCheck.byOp["ws.lifecycle.saved"], 10);
  const sweepLookups = (seq) => seq.slice(0, seq.indexOf("ws.bots.check")).filter((op) => op === "ws.rows.lookup").length;
  assert.equal(sweepLookups(actualCheck.seq), 1, JSON.stringify(actualCheck.seq));
});

test("each check-in flag applies through callToolForSession on its own and all three together", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  for (const { label, flags } of [
    { label: "mcp.orient-batched-reads alone", flags: ROUTED_BATCHED },
    { label: "mcp.orient-narrow-listing alone", flags: ROUTED_NARROW },
    { label: "mcp.check-sweep-behind alone", flags: [...ROUTED_BASE, "mcp.check-sweep-behind"] },
    { label: "all three together", flags: ROUTED_ALL },
  ]) {
    await t.test(label, async () => {
      const directOff = await fixture(10, ROUTED_BASE);
      const routedOff = await fixture(10, ROUTED_BASE);
      const directOn = await fixture(10, flags);
      const routedOn = await fixture(10, flags);

      const expectedOff = await directOff("orient", {}, false);
      const actualOff = await routedOff("orient", {}, false, true);
      assert.equal(same(actualOff.text), same(expectedOff.text));
      assert.deepEqual(actualOff.folders, expectedOff.folders);

      const expectedOn = await directOn("orient", {}, false);
      const actualOn = await routedOn("orient", {}, false, true);
      assert.equal(same(actualOn.text), same(expectedOn.text));
      assert.deepEqual(actualOn.folders, expectedOn.folders);

      if (flags.includes("mcp.orient-batched-reads")) {
        assert.ok(
          total(actualOn.byOp) <= 12,
          `routed orient with batched reads should use at most 12 workspace calls; got ${total(actualOn.byOp)}: ${JSON.stringify(actualOn.byOp)}`,
        );
        assert.ok(
          total(actualOn.byOp) < total(actualOff.byOp),
          `routed orient with mcp.orient-batched-reads off should use more calls: ${JSON.stringify(actualOff.byOp)} vs ${JSON.stringify(actualOn.byOp)}`,
        );
      }

      if (flags.includes("mcp.orient-narrow-listing")) {
        const expectedList = await directOn("list_notes", { prefix: "areas/" }, false);
        const actualList = await routedOn("list_notes", { prefix: "areas/" }, false, true);
        assert.equal(same(actualList.text), same(expectedList.text));
        assert.ok(
          total(actualList.byOp) <= total(expectedList.byOp),
          `routed list_notes should use no more calls than direct; got ${total(actualList.byOp)} vs ${total(expectedList.byOp)}`,
        );
        // Narrow listing asks only the named folders; off asks the whole tree.
        assert.ok(
          actualOn.folders.some((folder) => folder !== ""),
          `narrow listing should list named folders; got ${JSON.stringify(actualOn.folders)}`,
        );
        assert.ok(
          actualOff.folders.every((folder) => folder === ""),
          `without narrow listing orient lists the whole tree; got ${JSON.stringify(actualOff.folders)}`,
        );
      }
    });
  }
});

test("a routed check-in waits for the lifecycle sweep when mcp.check-sweep-behind is on", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  const sweepOn = [...ROUTED_BATCHED, "mcp.check-sweep-behind"];
  const directOn = await fixture(10, sweepOn);
  const routedOn = await fixture(10, sweepOn);
  const directOff = await fixture(10, ROUTED_BATCHED);
  const routedOff = await fixture(10, ROUTED_BATCHED);
  DELAY.get = 900;
  try {
    const on = await routedOn("orient", checkIn, true, true);
    assert.equal(same(on.text), same((await directOn("orient", checkIn, true)).text));
    assert.equal(on.byOp["ws.lifecycle.saved"], 10);
    assert.ok(
      on.seq.indexOf("ws.bots.check") < on.seq.indexOf("ws.lifecycle.saved"),
      `sweep behind should let the check-in pass the sweep: ${JSON.stringify(on.seq)}`,
    );

    const off = await routedOff("orient", checkIn, true, true);
    assert.equal(same(off.text), same((await directOff("orient", checkIn, true)).text));
    assert.equal(off.byOp["ws.lifecycle.saved"], 10);
    assert.ok(
      off.seq.indexOf("ws.lifecycle.saved") < off.seq.indexOf("ws.bots.check"),
      `without the flag the check-in waits for the sweep: ${JSON.stringify(off.seq)}`,
    );
  } finally {
    DELAY.get = 0;
  }
});

test("a bot's first check-in hands over every stale lifecycle sheet with one lookup", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected external fetch");
  });
  const off = await fixture(10, FLAGS);
  const on = await fixture(10, BATCHED);
  const before = await off("orient", checkIn, true);
  const after = await on("orient", checkIn, true);
  assert.equal(before.byOp["ws.lifecycle.saved"], 10);
  assert.equal(after.byOp["ws.lifecycle.saved"], 10);
  const lookups = (seq) => seq.slice(0, seq.indexOf("ws.bots.check")).filter((op) => op === "ws.rows.lookup").length;
  assert.equal(lookups(before.seq), 10);
  assert.equal(lookups(after.seq), 1);
  // Handed over: the next check-in finds nothing stale either way.
  assert.equal((await on("orient", checkIn, true)).byOp.get, undefined);
});
