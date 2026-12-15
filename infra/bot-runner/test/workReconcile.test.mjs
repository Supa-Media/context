import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { work } from "../src/work.mjs";

test("end preserves the inbox when a paginated work list changes during helper writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "context-work-reconcile-"));
  const inbox = join(dir, "inbox");
  mkdirSync(inbox);
  writeFileSync(join(inbox, "mail.json"), JSON.stringify({ type: "wake", unified: "1" }));
  writeFileSync(join(dir, "tasks.json"), JSON.stringify({ view: { snapshot: "OLD", tasks: [] }, jobs: {}, forms: {}, urgent: [] }));
  let calls = 0;
  const tasks = Array.from({ length: 45 }, (_, index) => ({ id: String(index), version: `v${index}`, disposition: "actionable" }));
  const call = async (fields) => {
    calls++;
    if (fields.workPage) return { snapshot: "CHANGED", total: 46, tasks: tasks.slice(20, 40), nextPage: "CHANGED:40" };
    return { snapshot: "A", total: 45, tasks: tasks.slice(0, 20), nextPage: "A:20" };
  };
  try {
    assert.equal(await work(dir, call, ["end"]), "pending");
    assert.ok(calls >= 6, `expected retries, got ${calls}`);
    assert.equal(readFileSync(join(dir, "inbox-stage"), "utf8"), "end");
    assert.equal(readFileSync(join(dir, "inbox-error"), "utf8"), "changed");
    assert.equal(existsSync(join(inbox, "mail.json")), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
