import test from "node:test";
import assert from "node:assert/strict";

import { NAMESPACE_LIMIT, PREVIEW_NAMESPACES, TEX_NAMESPACES, RESERVED_NAMESPACES, headroomFor, headroomLines, listNamespaces, summarize } from "./namespaces.mjs";

const ns = (script, count = 1) => Array.from({ length: count }, (_, i) => ({ script, class: `C${i}` }));

test("namespaces are counted per pull request by the complete preview Worker name", () => {
  const summary = summarize([...ns("context-mcp-pr7", 10), ...ns("context-agent-pr7", 8), ...ns("context-mcp", 9), ...ns("context-mcp-pr07"), ...ns("context-mcp-staging", 9)]);
  assert.equal(summary.used, 37);
  assert.equal(summary.free, NAMESPACE_LIMIT - 37);
  assert.equal(summary.previews, 18);
  assert.deepEqual([...summary.byPullRequest], [["7", 18]]);
});

test("a new preview deploys only when a full preview fits above the reserve", () => {
  const fits = NAMESPACE_LIMIT - RESERVED_NAMESPACES - PREVIEW_NAMESPACES;
  assert.equal(headroomFor(summarize(ns("context-mcp", fits)), 5).ok, true);
  assert.equal(headroomFor(summarize(ns("context-mcp", fits + 1)), 5).ok, false);
  assert.equal(headroomFor(summarize(ns("context-mcp", 498)), 5).needed, PREVIEW_NAMESPACES);
});

test("an existing preview reserves headroom for its remaining namespace budget", () => {
  const preview = ns("context-mcp-pr5", 10);
  const required = PREVIEW_NAMESPACES - preview.length;
  const fits = NAMESPACE_LIMIT - RESERVED_NAMESPACES - PREVIEW_NAMESPACES;
  assert.deepEqual(headroomFor(summarize([...ns("context-mcp", fits), ...preview]), 5),
    { ok: true, needed: required, existing: preview.length, adds: true });
  assert.deepEqual(headroomFor(summarize([...ns("context-mcp", fits + 1), ...preview]), 5),
    { ok: false, needed: required, existing: preview.length, adds: true });
  assert.equal(headroomFor(summarize([...ns("context-mcp", fits), ...preview]), 6).ok, false);
});

test("a preview already holding its full budget can redeploy", () => {
  const summary = summarize([...ns("context-mcp", NAMESPACE_LIMIT - PREVIEW_NAMESPACES), ...ns("context-mcp-pr5", PREVIEW_NAMESPACES)]);
  assert.deepEqual(headroomFor(summary, 5), { ok: true, needed: 0, existing: PREVIEW_NAMESPACES, adds: false });
});

test("a recreated preview starts with a full budget even if prior namespaces still appear", () => {
  const summary = summarize([...ns("context-mcp", 450), ...ns("context-mcp-pr5", PREVIEW_NAMESPACES)]);
  assert.deepEqual(headroomFor(summary, 5, { recreate: true }),
    { ok: false, needed: PREVIEW_NAMESPACES, existing: 0, adds: true });
});

test("the sweep warns when headroom is low", () => {
  assert.equal(headroomLines(summarize(ns("context-mcp", 100))).length, 1);
  const low = headroomLines(summarize(ns("context-mcp", 450)));
  assert.match(low[1], /^::warning::Only 50 Durable Object namespaces are free, room for about 1 more preview/);
});

test("a list that is not a list or may be truncated is refused", async () => {
  await assert.rejects(listNamespaces({ request: async () => null }, "a"), /not a list/);
  await assert.rejects(listNamespaces({ request: async () => ns("x", 1000) }, "a"), /cannot be trusted/);
  assert.equal((await listNamespaces({ request: async () => ns("x", 3) }, "a")).length, 3);
});

test("verified sharing leaves six gateway classes and emulators in the account-wide pool", () => {
  const summary = { free: 36, byPullRequest: new Map() };
  assert.deepEqual(headroomFor(summary, 801, { shared: true }), { ok: true, needed: 14, existing: 0, adds: true });
  assert.equal(headroomFor(summary, 801).ok, false);
});

test("a preview without Tex needs room only for its own classes", () => {
  const fits = NAMESPACE_LIMIT - RESERVED_NAMESPACES - (PREVIEW_NAMESPACES - TEX_NAMESPACES);
  const summary = summarize(ns("context-mcp", fits));
  assert.deepEqual(headroomFor(summary, 5, { tex: false }), { ok: true, needed: PREVIEW_NAMESPACES - TEX_NAMESPACES, existing: 0, adds: true });
  assert.equal(headroomFor(summary, 5).ok, false);
});

test("a gateway keeping its own four classes in one budgets three namespaces fewer", () => {
  const summary = summarize(Array.from({ length: 460 }, () => ({ script: "context-mcp", class: "X" })));
  assert.deepEqual(headroomFor(summary, 801, { objects: "v1" }), { ok: true, needed: PREVIEW_NAMESPACES - 3, existing: 0, adds: true });
  assert.deepEqual(headroomFor(summary, 801, { shared: true, objects: "v1" }), { ok: true, needed: 11, existing: 0, adds: true });
  // On the shared host and without Tex, a preview makes that one class and BotStore, added since; one more is kept as slack.
  assert.deepEqual(headroomFor(summary, 801, { shared: true, objects: "v1", tex: false }), { ok: true, needed: 3, existing: 0, adds: true });
  const full = summarize(Array.from({ length: 479 }, () => ({ script: "context-mcp", class: "X" })));
  assert.equal(headroomFor(full, 801, { shared: true, objects: "v1", tex: false }).ok, false, "the reserve for production and staging still holds");
});

test("a new preview with every gateway class in one budgets its gateway's, its emulators' and Tex's", () => {
  const summary = summarize(ns("context-mcp", 460));
  // One for the gateway, one for the emulators, and one kept as slack.
  assert.deepEqual(headroomFor(summary, 801, { objects: "v2", tex: false }), { ok: true, needed: 3, existing: 0, adds: true });
  assert.equal(headroomFor(summary, 801, { objects: "v2" }).needed, 3 + TEX_NAMESPACES);
  assert.equal(headroomFor(summary, 801, { objects: "no" }).needed, PREVIEW_NAMESPACES);
  const deployed = summarize([...ns("context-mcp", 470), ...ns("context-mcp-pr801"), ...ns("context-emulators-pr801")]);
  assert.equal(headroomFor(deployed, 801, { objects: "v2", tex: false }).adds, false, "a push to it takes no turn");
});
