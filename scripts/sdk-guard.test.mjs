import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectSdk, inventory, sdkBindings, legacy, directCalls, additions, callsSdk } from "./sdk-guard.mjs";

test("every gateway entry is accounted for; one property operation shares a tool with older operations", () => {
  const report = inspectSdk();
  assert.ok(report.sdk.includes("notes.properties"));
  assert.ok(report.human.some(x => x.includes("/machines/app/answer")));
  assert.ok(report.legacy.includes("tool:project_authority.vote"));
  assert.ok(!report.legacy.includes("tool:write_note.properties"));
});

test("unregistered routes, operations and loss of a binding break the gate", () => {
  for (const id of ["route:/new", "tool:project_authority.surprise", "manage.surprise", "tool:write_note.new_field"]) {
    assert.throws(() => inspectSdk({ entries: [...inventory(), id] }), /unregistered/);
  }
  assert.throws(() => inspectSdk({ bindings: [] }), /unregistered/);
  assert.throws(() => inspectSdk({ bindings: [...sdkBindings, sdkBindings[0]] }), /duplicate/);
  assert.throws(() => inspectSdk({ previous: legacy.slice(1) }), /grew/);
  assert.throws(() => inspectSdk({ entries: inventory().filter(x => x !== "tool:write_note.properties") }), /missing/);
  const [edit, ...rest] = sdkBindings;
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, agent: { ...edit.agent, name: "fake" } }, ...rest] }), /MCP/);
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
  const [edit] = sdkBindings;
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, client: edit.client.slice(0, 1) }] }), /missing SDK client/);
  assert.throws(() => inspectSdk({ bindings: [edit, { id: "fake", path: "/fake", handoff: "ask" }] }), /handoff/);
});

test("a concurrent success cannot hide a failed SDK guard in the local check", async () => {
  const { runGuards } = await import("./quick-check.mjs");
  const status = await runGuards(["setup", "sdk", "other"], {}, async (_, task) => task === "sdk" ? 1 : 0);
  assert.equal(status, 1);
});

test("a client binding cannot claim a different SDK operation", () => {
  const [edit] = sdkBindings;
  const noCall = ["apps/mobile/features/console/files/listBlock/model.ts", ...edit.client.slice(1)];
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, client: noCall }] }), /missing SDK client/);
  const extra = { ...edit, field: "extra", id: "notes.extra" };
  assert.throws(() => inspectSdk({ entries: [...inventory(), "tool:write_note.extra"], bindings: [...sdkBindings, extra] }), /missing SDK client/);
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, mcp: undefined }] }), /missing MCP/);
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, apply: undefined }] }), /missing implementation/);
});
