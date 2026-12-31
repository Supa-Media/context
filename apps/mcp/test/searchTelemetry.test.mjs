/**
 * The gateway's search timing is an Analytics Engine point, not a Convex post (SUPA-93, 2026-12-31): one `search`
 * point per workspace searched, with no query, path, title, snippet or searcher's id, and no `/gateway/search-timing`
 * or `/gateway/search-open` call to the control plane. Also covers the key root that still keys the Context usage
 * source's person ids (`search/quality.js`, `search/qualityKeyObject.js`).
 *
 * Sabotage record (temporary local edits, reverted):
 *   dropping the who/surface wiring in `changeReporters`          → the Tex and app surface checks fail
 *   attaching a path or query to the point                         → the "never leaves the gateway" check fails
 *   restoring `reportOpenedNote`'s control-plane post              → the read/fetch checks fail
 */

import test from "node:test";
import assert from "node:assert/strict";
import { handleAppSearch } from "../src/http/appSearch.js";
import { findNotes } from "../src/tools/search.js";
import { callTool } from "../src/tools/dispatch.js";
import { fetchSearchQualityRoot, SearchQualityKeyObject } from "../src/search/qualityKeyObject.js";
import { attachChangeReporters } from "../src/controlPlane/changeReporters.js";
import { attachContextOpener, onceEach } from "../src/http/contextOpener.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";
import { countSearchTiming } from "../src/observability/callCounts.js";
import { deriveSearchQualityKey, searchMac, searchWhoOf } from "../src/search/quality.js";
import { usagePersonKeyOf, USAGE_PERSON_INFO } from "../src/usage/person.js";

function dataset() {
  const points = [];
  return { points, writeDataPoint: (point) => points.push(point) };
}

/** A workspace's notes as a scanned store, as `appSearch.test.mjs` builds them. */
function scannedStore(notes, extra = {}) {
  const files = new Map(Object.entries(notes));
  const store = {
    async list({ prefix } = {}) {
      const objects = [...files.keys()]
        .filter((key) => !prefix || key.startsWith(prefix))
        .sort()
        .map((key) => ({ key, size: files.get(key).length, uploaded: new Date(0), etag: `e-${key}` }));
      return { objects, truncated: false };
    },
    async get(key) {
      if (!files.has(key)) return null;
      const body = files.get(key);
      return { etag: `e-${key}`, text: async () => body, size: body.length };
    },
    async head(key) {
      return files.has(key) ? { etag: `e-${key}`, size: files.get(key).length } : null;
    },
    ...extra,
  };
  return withServedTree(store);
}

const rowsOf = (store) => withPrivacyAuthority(store, { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });

const NOTES = {
  "inbox/todo.md": "# Todo\n\nCall the carrier about the renewal quote.\n",
  "areas/diagnosis.md": "# Private diagnosis\n\nRenewal of the hunter2 password.\n",
};

const ASK = "renewal";

/** A fake control plane that records any call, including the retired search telemetry routes. */
function fakeControlPlane() {
  const calls = [];
  return {
    calls,
    reportSearchTiming: async (fields) => { calls.push({ path: "/gateway/search-timing", body: fields }); return { ok: true }; },
    reportSearchOpen: async (body) => { calls.push({ path: "/gateway/search-open", body }); return { ok: true }; },
    reportTreeChange: async () => {},
    reportTreeTouch: async () => {},
    reportWebsiteChange: async () => {},
    reportRoutineChange: async () => {},
    reportActivity: async () => {},
  };
}

function wired(store, workspaceId, telemetryEnv, actor = { grantId: "grant_ai", userId: "user_1", clientId: "mcp_client_ai" }, controlPlane = fakeControlPlane()) {
  store.actor = { workspaceId, ...actor };
  attachChangeReporters(store, workspaceId, controlPlane, { searchEnv: telemetryEnv });
  return { store, controlPlane };
}

function rulesFor() {
  return { rules: [], overrides: new Map() };
}

test("an AI search writes one Analytics Engine timing point and sends nothing to the control plane", async () => {
  const ae = dataset();
  const { store, controlPlane } = wired(rowsOf(scannedStore(NOTES)), "ws_home", { CALL_COUNTS: ae });
  const { rules, overrides } = rulesFor();
  const found = await findNotes(store, "private", rules, overrides, ASK, "");
  assert.ok(found.hits.length >= 1);
  assert.equal(ae.points.length, 1);
  assert.equal(controlPlane.calls.length, 0, "no search timing or open call to Convex");
  const [point] = ae.points;
  assert.deepEqual(point.indexes, ["ws_home"]);
  assert.equal(point.blobs[0], "search");
  assert.equal(point.blobs[1], "ai");
  assert.ok(["fast", "index", "scan"].includes(point.blobs[2]));
  assert.equal(point.blobs[3], "ai");
  assert.equal(point.blobs[4], "");
  assert.equal(point.doubles.length, 9);
  assert.equal(point.doubles[0], 1);
  assert.ok(Number.isInteger(point.doubles[1]) && point.doubles[1] >= 0);
  assert.equal(point.doubles[2], 1, "found");
  const serialized = JSON.stringify(ae.points);
  for (const secret of [ASK, "inbox/todo.md", "areas/diagnosis.md", "Todo", "hunter2", "diagnosis"]) {
    assert.ok(!serialized.includes(secret), `"${secret}" reached Analytics Engine`);
  }
});

test("a Tex turn's search is who tex", async () => {
  for (const clientId of ["context_texts", "context_texts_group", "context_routines", "context_housekeeping", "context_dreams", "context_heartbeat"]) {
    const ae = dataset();
    const { store } = wired(rowsOf(scannedStore(NOTES)), "ws_home", { CALL_COUNTS: ae }, { grantId: "grant_tex", userId: "user_1", clientId });
    const { rules, overrides } = rulesFor();
    await findNotes(store, "private", rules, overrides, ASK, "");
    assert.equal(ae.points[0].blobs[3], "tex", clientId);
  }
});

test("the app's bar is its own surface, with no searcher", async () => {
  const ae = dataset();
  const { store, controlPlane } = wired(rowsOf(scannedStore(NOTES)), "ws_home", { CALL_COUNTS: ae }, { grantId: "grant_console", userId: "user_1", clientId: "context_console" });
  const session = {
    actorClientId: "context_console",
    workspaceId: "ws_home",
    workspaceSlug: "me",
    scope: "private",
    workspaces: [{ slug: "me", workspaceId: "ws_home", role: "owner", kind: "personal" }],
    scopes: ["read"],
    grantScopes: ["read"],
  };
  const response = await handleAppSearch(
    new Request("https://gateway.test/app/search", { method: "POST", body: JSON.stringify({ query: ASK }) }),
    store,
    session,
  );
  assert.equal(response.status, 200);
  assert.equal(ae.points.length, 1);
  assert.equal(ae.points[0].blobs[1], "app");
  assert.equal(ae.points[0].blobs[3], "", "the app surface carries no who");
  assert.equal(controlPlane.calls.length, 0);
});

test("a fan-out search writes one point per workspace, under each workspace's own id", async () => {
  const ae = dataset();
  const cp = fakeControlPlane();
  const otherAe = dataset();
  const others = wired(
    rowsOf(scannedStore({ "areas/renewal.md": "# Workers comp renewal\n\nCarrier quote due in March.\n" })),
    "ws_ops",
    { CALL_COUNTS: otherAe },
    { grantId: "grant_ai", userId: "user_1", clientId: "mcp_client_ai" },
    cp,
  );
  const home = wired(
    rowsOf(scannedStore(NOTES, {
      async openContext(name) {
        if (name !== "@ops") throw new Error("not reachable");
        return { session: { scope: "private", workspaceId: "ws_ops" }, store: others.store };
      },
    })),
    "ws_home",
    { CALL_COUNTS: ae },
    { grantId: "grant_ai", userId: "user_1", clientId: "mcp_client_ai" },
    cp,
  );
  home.store.contexts = [
    { name: "me", current: true, role: "owner" },
    { name: "@ops", current: false, role: "member" },
  ];
  const { rules, overrides } = rulesFor();
  await findNotes(home.store, "private", rules, overrides, ASK, "");
  assert.equal(ae.points.length, 1);
  assert.deepEqual(ae.points[0].indexes, ["ws_home"]);
  assert.equal(otherAe.points.length, 1);
  assert.deepEqual(otherAe.points[0].indexes, ["ws_ops"]);
  assert.equal(cp.calls.length, 0);
});

test("a context opened by name reports its search on the parent's surface and who", async () => {
  for (const [surface, clientId, expectedSurface, expectedWho] of [
    ["app", "context_console", "app", ""],
    [undefined, "mcp_client_ai", "ai", "ai"],
  ]) {
    const ae = dataset();
    const cp = fakeControlPlane();
    const session = {
      workspaceId: "ws_home",
      workspaceSlug: "home",
      workspaceKind: "personal",
      role: "owner",
      grantId: "grant_ai",
      actorUserId: "user_1",
      actorClientId: clientId,
      grantScopes: ["context:read"],
      workspaces: [{ workspaceId: "ws_ops", slug: "ops", kind: "shared", role: "member" }],
    };
    Object.defineProperty(session, "accessToken", { value: "fake-token" });
    const parentStore = rowsOf(scannedStore(NOTES));
    parentStore.actor = { workspaceId: "ws_home", grantId: "grant_ai", userId: "user_1", clientId };
    if (surface !== undefined) parentStore.searchSurface = surface;
    const targetStore = rowsOf(scannedStore({ "areas/renewal.md": "# Renewal\n\nThe renewal plan.\n" }));
    const manifest = targetStore.treeManifest;
    const facts = targetStore.treeFacts;
    cp.readTreeManifest = async (_token, workspaceId, page, options) => {
      assert.equal(workspaceId, "ws_ops");
      return manifest(page, options);
    };
    cp.readTreeFacts = async (_token, workspaceId, request) => {
      assert.equal(workspaceId, "ws_ops");
      return facts(request);
    };
    attachContextOpener(parentStore, session, {
      env: { CALL_COUNTS: ae },
      controlPlane: cp,
      origin: "https://example.test",
      openOnce: onceEach(async () => targetStore),
      pinnedName: "@context-lc",
    });
    const { store: opened } = await parentStore.openContext("@ops");
    assert.equal(opened, targetStore);
    const { rules, overrides } = rulesFor();
    const found = await findNotes(opened, "private", rules, overrides, ASK, "");
    assert.ok(found.hits.length >= 1);
    assert.equal(ae.points.length, 1);
    assert.deepEqual(ae.points[0].indexes, ["ws_ops"]);
    assert.equal(ae.points[0].blobs[1], expectedSurface);
    assert.equal(ae.points[0].blobs[3], expectedWho);
    assert.equal(cp.calls.length, 0);
  }
});

test("reading a note or fetching it writes no search telemetry point", async () => {
  const ae = dataset();
  const { store, controlPlane } = wired(rowsOf(scannedStore(NOTES)), "ws_home", { CALL_COUNTS: ae });
  const read = await callTool("read_note", { path: "inbox/todo.md" }, store, "private");
  assert.notEqual(read.isError, true);
  const fetched = await callTool("fetch", { id: "inbox/todo.md" }, store, "private");
  assert.notEqual(fetched.isError, true);
  assert.equal(ae.points.length, 0);
  assert.equal(controlPlane.calls.length, 0);
});

test("a missing, disabled or failing Analytics Engine binding never breaks a search", async () => {
  const { rules, overrides } = rulesFor();
  for (const telemetryEnv of [
    {},
    { DISABLE_GATEWAY_COUNTERS: "1", CALL_COUNTS: dataset() },
    { CALL_COUNTS: { writeDataPoint: () => { throw new Error("full"); } } },
  ]) {
    const { store } = wired(rowsOf(scannedStore(NOTES)), "ws_home", telemetryEnv);
    const found = await findNotes(store, "private", rules, overrides, ASK, "");
    assert.ok(found.hits.length >= 1);
  }
});

test("countSearchTiming keeps the refresh outcome and listing counts, and rejects malformed fields", () => {
  const ae = dataset();
  const env = { CALL_COUNTS: ae };
  countSearchTiming(env, {
    workspaceId: "ws-1",
    answeredBy: "index",
    found: false,
    ms: 7.4,
    surface: "ai",
    who: "ai",
    refresh: "rechecked",
    refreshWork: { touched: 2, removed: 0, pending: 0, truncated: false, pages: 3, objects: 41 },
  });
  assert.deepEqual(ae.points, [{
    indexes: ["ws-1"],
    blobs: ["search", "ai", "index", "ai", "rechecked"],
    doubles: [1, 7, 0, 2, 0, 0, 0, 3, 41],
  }]);
  countSearchTiming(env, { workspaceId: "bad id", answeredBy: "fast", found: true, ms: 1 });
  countSearchTiming(env, { workspaceId: "ws-1", answeredBy: "bogus", found: true, ms: 1 });
  countSearchTiming(env, { workspaceId: "ws-1", answeredBy: "fast", found: "yes", ms: 1 });
  countSearchTiming(env, { workspaceId: "ws-1", answeredBy: "fast", found: true, ms: -1 });
  assert.equal(ae.points.length, 1);
  assert.equal(searchWhoOf({ clientId: "context_texts" }), "tex");
  assert.equal(searchWhoOf({ clientId: "mcp_client_ai" }), "ai");
});

// --- the key root that still keys the Context usage source's person ids ---

/** A Durable Object namespace over one in-memory `SearchQualityKeyObject`, counting the asks. */
function keyNamespace({ fail = false } = {}) {
  const data = new Map();
  const object = new SearchQualityKeyObject({
    storage: { get: async (k) => data.get(k), put: async (k, v) => void data.set(k, v) },
  });
  const ns = {
    asks: 0,
    names: [],
    data,
    idFromName(name) {
      ns.names.push(name);
      return { name };
    },
    get(_id, options) {
      ns.options = options;
      return {
        fetch: async (request) => {
          ns.asks += 1;
          if (fail) throw new Error("object unreachable");
          return object.fetch(request);
        },
      };
    },
  };
  return ns;
}

test("the key object makes one random root and keeps it, and refuses anything but POST", async () => {
  const ns = keyNamespace();
  const first = await fetchSearchQualityRoot({ SEARCH_QUALITY_KEY: ns });
  const second = await fetchSearchQualityRoot({ SEARCH_QUALITY_KEY: ns });
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(second, first, "the same root on every ask");
  assert.deepEqual(ns.names, ["search-quality-key:v1", "search-quality-key:v1"], "one object");
  assert.equal(ns.options?.locationHint, "enam");
  const other = await fetchSearchQualityRoot({ SEARCH_QUALITY_KEY: keyNamespace() });
  assert.notEqual(other, first, "a new object makes a new random root");
  const object = new SearchQualityKeyObject({ storage: { get: async () => undefined, put: async () => {} } });
  assert.equal((await object.fetch(new Request("https://x.invalid/", { method: "GET" }))).status, 405);
});

test("usagePersonKeyOf derives once per env, and a failed ask is asked again", async () => {
  const ns = keyNamespace();
  const env = { SEARCH_QUALITY_KEY: ns, GATEWAY_SECRET: "a-gateway-secret-convex-also-holds" };
  const key = await usagePersonKeyOf(env);
  assert.ok(key, "a key");
  assert.equal(await usagePersonKeyOf(env), key, "derived once per env");
  assert.equal(ns.asks, 1, "one ask for the env");
  const root = ns.data.get("root");
  const expected = await deriveSearchQualityKey(root, USAGE_PERSON_INFO);
  const sign = async (k) => [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("x")))].join(",");
  assert.equal(await sign(key), await sign(expected), "derived under the usage person info");
  const defaultInfo = await deriveSearchQualityKey(root);
  assert.notEqual(await sign(key), await sign(defaultInfo), "not the search-quality key");
  const fromSecret = await deriveSearchQualityKey(env.GATEWAY_SECRET, USAGE_PERSON_INFO);
  assert.notEqual(await sign(key), await sign(fromSecret), "never from GATEWAY_SECRET");

  const down = keyNamespace({ fail: true });
  const downEnv = { SEARCH_QUALITY_KEY: down };
  assert.equal(await usagePersonKeyOf(downEnv), null, "unreachable: no key");
  assert.equal(await usagePersonKeyOf(downEnv), null);
  assert.equal(down.asks, 2, "a failure is not remembered");
  assert.equal(await usagePersonKeyOf({}), null, "no binding: no key");
});

test("the key is HKDF under the caller's info, and GATEWAY_SECRET is never a root", async () => {
  const info = "context-usage-person-v1";
  const key = await deriveSearchQualityKey("r".repeat(64), info);
  assert.ok(key);
  const expected = await (async () => {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode("r".repeat(64)), "HKDF", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode(info) },
      base,
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign"],
    );
  })();
  const sign = async (k) => [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("x")))].join(",");
  assert.equal(await sign(key), await sign(expected), "matches WebCrypto HKDF with the same info");
  assert.equal(await deriveSearchQualityKey("short"), null, "a root too short to derive from gives no key");
  const otherInfo = await deriveSearchQualityKey("r".repeat(64), "context-key-v1");
  assert.notEqual(await sign(key), await sign(otherInfo), "a different info string gives a different key");
  const fromSecret = await deriveSearchQualityKey("a-gateway-secret-convex-also-holds", info);
  assert.notEqual(await sign(key), await sign(fromSecret), "never from GATEWAY_SECRET");
  assert.equal(await searchMac(key, "usage-person:uBea"), await searchMac(key, "usage-person:uBea"));
});
