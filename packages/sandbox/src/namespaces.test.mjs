import test from "node:test";
import assert from "node:assert/strict";

import { NAMESPACE_LIMIT, PREVIEW_NAMESPACES, RESERVED_NAMESPACES, headroomFor, headroomLines, listNamespaces, summarize } from "./namespaces.mjs";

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

test("a preview whose Workers exist redeploys even when the account is nearly full", () => {
  const summary = summarize([...ns("context-mcp", 480), ...ns("context-mcp-pr5", 10), ...ns("context-agent-pr5", 8)]);
  assert.equal(headroomFor(summary, 5).ok, true);
  assert.equal(headroomFor(summary, 6).ok, false, "another pull request's namespaces do not count as this one's");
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
