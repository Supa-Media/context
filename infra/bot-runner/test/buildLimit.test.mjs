// SUPA-309: heavy commands take turns through the box's lock (`heavy-lock.sh`), so the cap on code steps a dispatch
// may hold at once (SUPA-241) is 3, not 1. Kept apart from unified.test.mjs, which is at the file-size limit.
// SUPA-317 lifts that cap while helper classes are on (helperClasses.test.mjs); these hold it with HELPER_CLASSES=0,
// the rollback, and with the lock off (HEAVY_LOCK=0), which keeps one code step at a time either way.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildLimit, correctiveHint, orient, work } from "../src/work.mjs";
import { workList } from "../../../apps/mcp/src/orient/workList.js";
// SUPA-317: a fixed box size (Standard-4), so the light-helper count never depends on the machine running the tests.
process.env.BOX_MEMORY_MIB ??= "12288";

process.env.WORK_HELPERS_HOLD_MS = "0";

function setup(t, items) {
  const dir = mkdtempSync(join(tmpdir(), "runner-build-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const call = (fields) => orient("https://test.invalid/mcp", "worker", fields, async (_, init) =>
    Response.json({ result: await workList("worker", { items, projects: [], cursor: 5 }, JSON.parse(init.body).params.arguments) }));
  return { dir, invoke: (...args) => work(dir, call, args) };
}

function codeRows(t, count) {
  const rows = [
    ...Array.from({ length: count }, (_, i) => ({ kind: "doc", note: "code" + i + ".md", thread: "lifecycle:code", at: i })),
    { kind: "doc", note: "mail.md", thread: "t1", at: 9 },
  ];
  const box = setup(t, rows);
  return { ...box, async claims() {
    await box.invoke("start");
    const list = await box.invoke("list");
    return { code: list.filter(r => /code/.test(r.note)).map(r => r.claim), mail: list.find(r => r.note === "mail.md").claim };
  } };
}
function withEnv(t, values) {
  const old = Object.fromEntries(Object.keys(values).map(name => [name, process.env[name]]));
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  t.after(() => {
    for (const [name, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

test("two code steps dispatched together both start, up to three at once (SUPA-309)", async t => {
  withEnv(t, { INBOX_BUILD_LIMIT: undefined, HEAVY_LOCK: undefined, HELPER_CLASSES: "0" });
  const { dir, invoke, claims } = codeRows(t, 4);
  const { code: [c1, c2, c3, c4], mail } = await claims();
  assert.deepEqual(await invoke("dispatch", c1, "+", c2), { dispatched: [1, 2] });
  await assert.rejects(invoke("dispatch", c3, "+", c4), /Build limit/);
  await invoke("dispatch", c3, "+", mail);
  await assert.rejects(invoke("dispatch", c4), /Build limit/);
  writeFileSync(join(dir, "helper-1.json"), JSON.stringify({ status: "done", report: "evidence" }));
  await invoke("verified", c1, "built and tested");
  await invoke("dispatch", c4);
});

for (const classes of ["0", "1"]) test(`with the lock off, code steps go one at a time again (HEAVY_LOCK=0, HELPER_CLASSES=${classes})`, async t => {
  withEnv(t, { INBOX_BUILD_LIMIT: undefined, HEAVY_LOCK: "0", HELPER_CLASSES: classes });
  const { dir, invoke, claims } = codeRows(t, 2);
  const { code: [c1, c2], mail } = await claims();
  await assert.rejects(invoke("dispatch", c1, "+", c2), /Build limit/);
  await invoke("dispatch", c1, "+", mail);
  await assert.rejects(invoke("dispatch", c2), /Build limit/);
  writeFileSync(join(dir, "helper-1.json"), JSON.stringify({ status: "done", report: "evidence" }));
  await invoke("verified", c1, "built and tested");
  await invoke("dispatch", c2);
});

test("INBOX_BUILD_LIMIT overrides the default, lower or higher", async t => {
  withEnv(t, { INBOX_BUILD_LIMIT: "1", HEAVY_LOCK: undefined, HELPER_CLASSES: "0" });
  const low = codeRows(t, 2);
  const { code: [a1, a2] } = await low.claims();
  await assert.rejects(low.invoke("dispatch", a1, "+", a2), /Build limit/);
  process.env.INBOX_BUILD_LIMIT = "5";
  process.env.HEAVY_LOCK = "0";
  const high = codeRows(t, 5);
  const { code } = await high.claims();
  assert.deepEqual(await high.invoke("dispatch", ...code.flatMap((claim, i) => i ? ["+", claim] : [claim])), { dispatched: [1, 2, 3, 4, 5] });
});

test("buildLimit reads the override, then the lock switch", () => {
  assert.equal(buildLimit(undefined, undefined), 3);
  assert.equal(buildLimit(undefined, "1"), 3);
  assert.equal(buildLimit(undefined, "0"), 1);
  assert.equal(buildLimit("2", "0"), 2);
  assert.equal(buildLimit("6", "1"), 6);
  for (const bad of ["0", "7", "x", ""]) assert.equal(buildLimit(bad, "1"), 3);
  assert.match(correctiveHint(Error("Build limit")), /as this box allows at once/);
  assert.doesNotMatch(correctiveHint(Error("Build limit")), /one build at a time/);
});
