// SUPA-501 PR2 slice 1: execute's inner reads are write-free and silent on timeout.
import test from "node:test";
import assert from "node:assert/strict";
import { callToolForSession } from "../src/tools/session.js";
import { toolExecute } from "../src/tools/execute/tool.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const RULES = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] };
const NOTES = {
  "projects/plan.md": "# Plan\n\nzanzibar rota\n",
  "projects/kiln.md": "# Kiln\n\nzanzibar cones\n",
};

function storeWithSpies({ delayPath = null, delayMs = 0 } = {}) {
  const files = new Map(Object.entries(NOTES));
  const calls = [];
  const spy = (name) => (...args) => { calls.push([name, ...args]); };
  const base = {
    async list({ prefix } = {}) {
      const objects = [...files.keys()].filter((key) => !prefix || key.startsWith(prefix)).sort().map((key) => ({ key, size: files.get(key).length, uploaded: new Date(0), etag: `e-${key}` }));
      return { objects, truncated: false };
    },
    async get(key) {
      if (delayPath === key && delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      const body = files.get(key);
      return body === undefined ? null : { key, etag: `e-${key}`, size: body.length, text: async () => body, arrayBuffer: async () => new TextEncoder().encode(body).buffer };
    },
    async head(key) { return files.has(key) ? { key, etag: `e-${key}`, size: files.get(key).length } : null; },
    defer: spy("defer"),
    reportSearchTiming: spy("reportSearchTiming"),
    reportSearchOpen: spy("reportSearchOpen"),
    put: async (...args) => { calls.push(["put", ...args]); return { etag: "new" }; },
    delete: async (...args) => { calls.push(["delete", ...args]); return {}; },
    countPersonUse: spy("countPersonUse"),
  };
  return { store: withPrivacyAuthority(withServedTree(base), { rules: RULES }), calls };
}

const session = () => ({ scope: "private", workspaceId: "ws-own", actorClientId: "some-client", flags: ["mcp.readonly-execute"] });

test("execute inner reads record no open, receipt, search timing, deferred work or stored write", async () => {
  const { store, calls } = storeWithSpies();
  const result = await callToolForSession({
    name: "execute",
    arguments: { code: 'const note = await tools.read_note({ path: "projects/plan.md" }); const hits = await tools.search({ query: "zanzibar" }); return [note.length > 0, hits.length > 0];' },
  }, store, session());
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  assert.deepEqual(calls, [], "no stored read marker, deferred work or open/receipt was recorded");
});

test("a timed-out execute inner read records no stored marker after the timeout returns", async () => {
  const { store, calls } = storeWithSpies({ delayPath: "projects/plan.md", delayMs: 60 });
  const result = await toolExecute(null, { code: 'return await tools.read_note({ path: "projects/plan.md" });' }, {
    limits: { timeoutMs: 15 },
    innerCall: (name, args, options) => callToolForSession({ name, arguments: args }, store, session(), { ...options, readOnlyInner: true }),
  });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /timed out/);
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.deepEqual(calls, [], "the in-flight inner read leaves no stored marker when it finishes after the timeout");
});
