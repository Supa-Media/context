import assert from "node:assert/strict";
import { test } from "node:test";
import { afterProjectEdit, checkProjectSave, prepareProjectSave } from "../save.js";

test("migration precedes lifecycle gates and the first refusal stops all further work", async () => {
  const seen = [];
  const input = { path: "projects/p/lifecycle.csv", sheet: true, previous: "old", content: "new" };
  const checks = {
    migrate: text => text + " + comments",
    evidence: text => { seen.push(text); return "missing evidence"; },
    seatStep: () => assert.fail("seat step check after refusal"),
    inbox: () => assert.fail("mail lookup after refusal"),
  };
  assert.deepEqual(await checkProjectSave(input, checks), { refusal: "missing evidence" });
  assert.deepEqual(seen, ["new + comments"]);
  assert.match((await checkProjectSave(input, { ...checks, migrate: () => null })).refusal, /commented/);
  assert.deepEqual(seen, ["new + comments"]);
});

test("project preparation preserves the submitted text separately from the numbered one", async () => {
  const prepared = await prepareProjectSave("original", {
    assignId: text => text + ":id",
    fillOwner: (asked, content) => {
      assert.equal(asked, "original");
      assert.equal(content, "original:id");
      return { newProject: true, content: content + ":owner" };
    },
  });
  assert.deepEqual(prepared, { content: "original:id:owner", startLifecycle: true });
});

test("only a whole app save stamps IDs. Planning watches changed text including collaboration", () => {
  for (const [mode, changed, expected] of [
    ["whole", true, ["id", "plan"]],
    ["whole", false, ["id"]],
    ["selected", true, ["plan"]],
    ["selected", false, []],
    ["collaboration", true, ["plan"]],
  ]) {
    const calls = [];
    afterProjectEdit({ mode, changed }, {
      stampId: () => calls.push("id"),
      closePlanning: () => calls.push("plan"),
    });
    assert.deepEqual(calls, expected);
  }
});
