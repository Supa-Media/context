/**
 * The gateway's key root (`search/quality.js`, `search/qualityKeyObject.js`) and the absence of gateway
 * search telemetry to the control plane.
 *
 * The gateway's search timing and quality reporting to Convex was removed for SUPA-93 on 2026-12-31. The key
 * root stays because the Context usage source's person ids (`usage/person.js`) derive under it; the quality
 * info string and the key object's behaviour are pinned here with Web Crypto directly, not with the gateway's
 * own helpers, so a wrong info string fails this check rather than matching itself.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { findNotes } from "../src/tools/search.js";
import { callTool } from "../src/tools/dispatch.js";
import { fetchSearchQualityRoot, SearchQualityKeyObject } from "../src/search/qualityKeyObject.js";
import { attachChangeReporters } from "../src/controlPlane/changeReporters.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";
import { deriveSearchQualityKey, searchMac } from "../src/search/quality.js";

/** A test root, long enough to derive from. Not a secret: it exists only in this file. */
const TEST_ROOT = "test-root-for-search-quality";
const KEY_PROMISE = deriveSearchQualityKey(TEST_ROOT);

/**
 * The expected MAC, computed here with Web Crypto from an HKDF derivation written out independently of
 * `search/quality.js`, so a wrong info string or a wrong key derivation in the gateway fails these checks.
 */
const EXPECTED_KEY = (async () => {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(TEST_ROOT), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("context-search-quality-v1") },
    base,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
})();

async function mac(text) {
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", await EXPECTED_KEY, new TextEncoder().encode(text)));
  return [...digest.subarray(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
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

test("the key is HKDF of the root under the quality info string, and a short root gives no key", async () => {
  const key = await deriveSearchQualityKey(TEST_ROOT);
  assert.ok(key, "a key");
  assert.equal(await deriveSearchQualityKey("short"), null, "a root too short to derive from gives no key");
  assert.equal(await searchMac(key, "search-actor:grant_ai"), await mac("search-actor:grant_ai"));
  assert.equal(await searchMac(key, "usage-person:user_1"), await mac("usage-person:user_1"));
});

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
  const down = keyNamespace({ fail: true });
  assert.equal(await fetchSearchQualityRoot({ SEARCH_QUALITY_KEY: down }), null, "unreachable: no root");
  const object = new SearchQualityKeyObject({ storage: { get: async () => undefined, put: async () => {} } });
  assert.equal((await object.fetch(new Request("https://x.invalid/", { method: "GET" }))).status, 405);
});

test("a request store attaches no search timing or open reporter, and a search and a read send the control plane neither", async () => {
  const calls = [];
  const controlPlane = {
    reportSearchTiming: async (fields) => { calls.push({ path: "/gateway/search-timing", body: fields }); },
    reportSearchOpen: async (body) => { calls.push({ path: "/gateway/search-open", body }); },
  };
  const store = rowsOf(scannedStore(NOTES));
  const pending = [];
  store.defer = (work) => pending.push(Promise.resolve(work));
  store.actor = { workspaceId: "ws_home", grantId: "grant_ai", userId: "user_1", clientId: "mcp_client_ai" };
  attachChangeReporters(store, "ws_home", controlPlane, {});
  assert.equal(store.reportSearchTiming, undefined, "no timing reporter is attached");
  assert.equal(store.reportSearchOpen, undefined, "no open reporter is attached");

  const { rules, overrides } = { rules: [], overrides: new Map() };
  const found = await findNotes(store, "private", rules, overrides, "renewal", "");
  assert.ok(found.hits.length >= 1, "the search still answers");
  const read = await callTool("read_note", { path: "inbox/todo.md" }, store, "private");
  assert.notEqual(read.isError, true, "the read still answers");
  while (pending.length) await Promise.allSettled(pending.splice(0));
  assert.deepEqual(calls, [], "no search timing and no search open reached the control plane");
});
