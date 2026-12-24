import assert from "node:assert/strict";
import { test } from "node:test";
import { orgGuideForConnection, orgGuideSection } from "../src/orient/orgGuide.js";

const SEATS = [{ id: "pos-3", kind: "bot", actor: "kite", parent: null, areas: [], path: "organization/positions/ops-lead/about.md", aliases: ["ops-lead"], title: "Ops lead" }];

test("seat notes start while the policy tree is still loading", async () => {
  let release;
  const tree = new Promise((resolve) => { release = resolve; });
  let reads = 0;
  const store = {
    objectReading: { home: "object", workspaceId: "ws-x", scope: "team", client: { readDecision: async () => ({ ok: true, decision: { version: 1, record: { mailSeats: SEATS, links: [] } } }) } },
    get: async () => { reads++; return null; },
  };
  const result = orgGuideSection(store, { bots: ["kite"], entries: () => tree });
  await new Promise((resolve) => setImmediate(resolve));
  try { assert.ok(reads > 0, "seat reads should not wait for the tree"); } finally { release([]); await result; }
});

test("overview reads the chart once per connection without caching across requests", async () => {
  let reads = 0;
  const store = {
    actor: { grantId: "grant-1" },
    objectReading: { home: "object", workspaceId: "ws-x", scope: "team", client: {
      readDecision: async () => { reads++; return { ok: true, decision: { version: 1, record: { mailSeats: SEATS, links: [] } } }; },
      mail: { bound: async () => ({ served: true, bots: [{ bot: "kite" }] }) },
    } },
  };
  assert.match(await orgGuideForConnection(store, {}), /How this organization works/);
  assert.equal(reads, 1);
  await orgGuideForConnection(store, {});
  assert.equal(reads, 2);
});
