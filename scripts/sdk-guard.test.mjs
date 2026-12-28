import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectSdk, inventory, sdkBindings, legacy, directCalls, additions, callsSdk } from "./sdk-guard.mjs";

test("every gateway entry is accounted for; chart is one of twelve operations, not the whole tool", () => {
  const report = inspectSdk();
  assert.ok(report.sdk.includes("organization.chart"));
  assert.ok(report.sdk.includes("notes.properties"));
  assert.ok(report.human.some(x => x.includes("/machines/app/answer")));
  assert.ok(report.legacy.includes("tool:project_authority.vote"));
  assert.ok(!report.legacy.includes("tool:project_authority.chart"));
});

test("unregistered routes, operations and loss of a binding break the gate", () => {
  for (const id of ["route:/new", "tool:project_authority.surprise", "manage.surprise", "tool:write_note.new_field"]) {
    assert.throws(() => inspectSdk({ entries: [...inventory(), id] }), /unregistered/);
  }
  assert.throws(() => inspectSdk({ bindings: [] }), /unregistered/);
  assert.throws(() => inspectSdk({ bindings: [...sdkBindings, sdkBindings[0]] }), /duplicate/);
  assert.throws(() => inspectSdk({ previous: legacy.slice(1) }), /grew/);
  assert.throws(() => inspectSdk({ entries: inventory().filter(x => x !== "tool:project_authority.chart") }), /missing/);
  const [chart, ...rest] = sdkBindings;
  assert.throws(() => inspectSdk({ bindings: [{ ...chart, agent: { ...chart.agent, name: "fake" } }, ...rest] }), /MCP/);
});

test("adding an unmediated client call in an old file is detected, including a second call", () => {
  const read = text => directCalls("demo.ts", text);
  const old = read('fetch("/files/a")');
  assert.deepEqual(additions(old, read('// fetch("fake")\nfetch( "/files/a" )')), []);
  assert.equal(additions(old, read('fetch("/files/a"); fetch("/files/a")')).length, 1);
  assert.equal(additions(old, read('fetch("/files/b")')).length, 1);
  assert.ok(read('useMutation(api.functions.team.change)').length);
  assert.ok(read('send({ action: "new_action" })').length);
});

test("an unused import, a comment and a local namesake cannot register a client", () => {
  const uses = source => callsSdk("app.ts", source, "propertyEdit", "apply");
  const imported = 'import { propertyEdit } from "@context/sdk";';
  assert.equal(uses(imported + ' // propertyEdit.apply()'), false);
  assert.equal(uses('propertyEdit.apply()'), false);
  assert.equal(uses(imported + ' propertyEdit.apply(text, changes)'), true);
  const [chart, edit] = sdkBindings;
  assert.throws(() => inspectSdk({ bindings: [chart, { ...edit, client: chart.client.slice(0, 1) }] }), /missing SDK client/);
  assert.throws(() => inspectSdk({ bindings: [chart, edit, { id: "fake", path: "/fake", handoff: "ask" }] }), /handoff/);
});

test("a concurrent success cannot hide a failed SDK guard in the local check", async () => {
  const { runGuards } = await import("./quick-check.mjs");
  const status = await runGuards(["setup", "sdk", "other"], {}, async (_, task) => task === "sdk" ? 1 : 0);
  assert.equal(status, 1);
});

test("a client binding cannot claim a different SDK operation", () => {
  const [chart, edit] = sdkBindings;
  assert.throws(() => inspectSdk({ bindings: [{ ...chart, client: edit.client }, edit] }), /missing SDK client/);
  const extra = { ...chart, action: "extra", id: "organization.extra" };
  assert.throws(() => inspectSdk({ entries: [...inventory(), "tool:project_authority.extra"], bindings: [...sdkBindings, extra] }), /missing SDK client/);
});
