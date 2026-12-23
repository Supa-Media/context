/** `privacy-staff-window.mjs`: only none_kept opens are kept, and only counts leave it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readOpens, table, workspaceOf } from "./privacy-staff-window.mjs";

const line = (source) => ({ timestamp: 1, $metadata: { id: "e1" }, source });

test("only a none_kept control-plane open gives its workspace", () => {
  assert.equal(workspaceOf(line({ event: "workspace_binding_opened", source: "control_plane", reason: "none_kept", workspaceId: "jd7abc123def456" })), "jd7abc123def456");
  assert.equal(workspaceOf(line(JSON.stringify({ event: "workspace_binding_opened", source: "control_plane", reason: "none_kept", workspaceId: "jd7abc123def456" }))), "jd7abc123def456");
  assert.equal(workspaceOf(line({ event: "workspace_binding_opened", source: "control_plane", reason: "object_unavailable", workspaceId: "jd7abc123def456" })), null);
  assert.equal(workspaceOf(line({ event: "workspace_binding_opened", source: "object", reason: "none_kept", workspaceId: "jd7abc123def456" })), null);
  assert.equal(workspaceOf(line({ event: "workspace_binding_opened", source: "control_plane", reason: "none_kept", workspaceId: "../x" })), null);
});

test("the table holds counts and words, never an id", () => {
  const opens = new Map([["jd7aaaaaaaaaaa1", 3], ["jd7aaaaaaaaaaa2", 1], ["jd7aaaaaaaaaaa3", 2]]);
  const out = table(opens, { flagRow: null, words: ["staff_judged", "not_all_staff", "not_all_staff"] });
  assert.ok(!out.includes("jd7"));
  assert.ok(out.includes("| staff_judged | 1 | 3 |"));
  assert.ok(out.includes("| not_all_staff | 2 | 3 |"));
  assert.ok(out.includes("| all | 3 | 6 |"));
  assert.ok(out.includes("Console row for the flag: none"));
  assert.ok(table(opens, { flagRow: "x<script>", words: ["unknown", "unknown", "unknown"] }).includes("Console row for the flag: other"));
  assert.throws(() => table(opens, { flagRow: null, words: ["unknown"] }));
});

test("pages are followed and only none_kept is asked for", async () => {
  const bodies = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const events = body.offset ? [] : Array.from({ length: 500 }, (_, i) => line({ event: "workspace_binding_opened", source: "control_plane", reason: "none_kept", workspaceId: `jd7aaaaaaaaa${i % 2}` }));
    return { ok: true, json: async () => ({ success: true, result: { events: { events } } }) };
  };
  const { opens, whole } = await readOpens({ from: 1, to: 2, accountId: "a", token: "t", fetchImpl });
  assert.equal(whole, true);
  assert.deepEqual([...opens.values()], [250, 250]);
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].parameters.filters.map((f) => f.value), ["context-mcp", "workspace_binding_opened", "control_plane", "none_kept"]);
});
