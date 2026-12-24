/** `binding-refusals.mjs`: what it reads, and that nothing but counts and short reason words can leave it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { lineOf, readLines, reasonOf, stepOf, table } from "./binding-refusals.mjs";

const from = Date.parse("2026-12-23T18:30:00Z");
const event = (source, at = from) => ({ timestamp: at, $metadata: { id: "e1" }, source });

test("a reason is printed only as short words and small numbers", () => {
  assert.equal(reasonOf("object rules not held"), "object_rules_not_held");
  assert.equal(reasonOf("control plane 503"), "control_plane_503");
  assert.equal(reasonOf("none_kept"), "none_kept");
  assert.equal(reasonOf("jd7a8f3k2m9q4x1v5c6b0n2z8w3e7r4t"), "other");
  assert.equal(reasonOf("ws 12345"), "other");
  assert.equal(reasonOf("projects/a.md"), "other");
  assert.equal(reasonOf(undefined), "none");
});

test("only the two lines are kept, and of them only the kind and reason", () => {
  assert.deepEqual(lineOf(event({ event: "storage_unavailable", reason: "object_rules_not_held", workspace: "w1" })), { at: from, kind: "refused", reason: "object_rules_not_held" });
  assert.deepEqual(lineOf(event(JSON.stringify({ event: "workspace_binding_opened", source: "control_plane", reason: "stale", workspaceId: "w1" }))), { at: from, kind: "asked", reason: "stale" });
  assert.equal(lineOf(event({ event: "workspace_binding_opened", source: "object", reason: null })), null);
  assert.equal(lineOf(event({ event: "other" })), null);
  assert.equal(lineOf({ timestamp: from, source: "not json" }), null);
});

test("each step has its rows, and the whole stretch its totals", () => {
  const stretch = { from, to: from + 60 * 60_000 };
  const lines = [
    event({ event: "storage_unavailable", reason: "not bound" }),
    event({ event: "workspace_binding_opened", source: "control_plane", reason: "stale" }, from + 31 * 60_000),
    event({ event: "workspace_binding_opened", source: "control_plane", reason: "stale" }, from + 32 * 60_000),
  ].map(lineOf);
  const rows = table(lines, stretch, stepOf(30)).split("\n").slice(2);
  assert.deepEqual(rows, ["| 18:30 | refused | not_bound | 1 |", "| 19:00 | asked | stale | 2 |", "| all | asked | stale | 2 |", "| all | refused | not_bound | 1 |"]);
  assert.equal(table([], stretch, stepOf(30)).split("\n")[2], "| 18:30 | - | - | 0 |");
  assert.throws(() => stepOf(5));
});

test("pages are followed, and the service and filters are asked for", async () => {
  const bodies = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const events = body.offset ? [] : Array.from({ length: 500 }, (_, i) => ({ timestamp: from, $metadata: { id: `e${i}` }, source: { event: "storage_unavailable", reason: "x" } }));
    return { ok: true, json: async () => ({ success: true, result: { events: { events } } }) };
  };
  const { lines, whole } = await readLines({ from, to: from + 1, accountId: "a", token: "t", filters: [{ key: "event", operation: "eq", type: "string", value: "storage_unavailable" }], fetchImpl });
  assert.equal(lines.length, 500);
  assert.equal(whole, true);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].offset, "e499");
  assert.deepEqual(bodies[0].parameters.filters.map((f) => f.value), ["context-mcp", "storage_unavailable"]);
  await assert.rejects(readLines({ from, to: from + 1, accountId: "a", token: "t", filters: [], fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) }) }));
});

test("a failed object call is counted by why it failed, and a failure word is printed only as short words", () => {
  const asked = (failure) => lineOf(event({ event: "workspace_binding_opened", source: "control_plane", reason: "object_unavailable", ...(failure === undefined ? {} : { failure }), workspaceId: "w1" }));
  assert.equal(asked("overloaded").reason, "object_unavailable:overloaded");
  assert.equal(asked("status_500").reason, "object_unavailable:status_500");
  assert.equal(asked(undefined).reason, "object_unavailable");
  assert.equal(asked("projects/a.md").reason, "object_unavailable:other");
});
