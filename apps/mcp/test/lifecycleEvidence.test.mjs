// A lifecycle step moves only with its evidence (`src/projects/lifecycleEvidence.js`; Dev2, 2026-12-16).
import test from "node:test";
import assert from "node:assert/strict";
import { lifecycleEvidenceProblem } from "../src/projects/lifecycleEvidence.js";

const HEAD = "id:text,step:text,state:text,by:text,at:text,link:text\n";
const sheet = (...rows) => HEAD + rows.map((r) => r.join(",")).join("\n") + "\n";
const PATH = "projects/demo/lifecycle.csv";
const PR = "https://github.com/example-org/example-repo/pull/12";

test("the code step can't go active or done without a pull request link", () => {
  const before = sheet(["code", "Code complete", "waiting", "", "", ""]);
  assert.match(lifecycleEvidenceProblem(PATH, before, sheet(["code", "Code complete", "active", "Builder", "", ""])), /step code can't be active without a pull request link/);
  assert.match(lifecycleEvidenceProblem(PATH, before, sheet(["code", "Code complete", "done", "Builder", "", "https://example.com/run/1"])), /pull request/);
  assert.equal(lifecycleEvidenceProblem(PATH, before, sheet(["code", "Code complete", "active", "Builder", "", PR])), null);
});

test("other steps need a link or the Context note that shows them", () => {
  const before = sheet(["brief", "Write the brief", "waiting", "", "", ""], ["qa", "QA", "waiting", "", "", ""]);
  assert.match(lifecycleEvidenceProblem(PATH, before, sheet(["brief", "Write the brief", "done", "Owner", "", ""], ["qa", "QA", "waiting", "", "", ""])), /step brief can't be done/);
  assert.equal(lifecycleEvidenceProblem(PATH, before, sheet(["brief", "Write the brief", "done", "Owner", "", "projects/demo/brief.md"], ["qa", "QA", "done", "Owner", "", "https://example.com/actions/runs/9"])), null);
  assert.match(lifecycleEvidenceProblem(PATH, before, sheet(["brief", "Write the brief", "waiting", "", "", ""], ["qa", "QA", "done", "Owner", "", "passed trust me"])), /step qa can't be done/);
});

test("rows already in their state still save, and other sheets are untouched", () => {
  const old = sheet(["code", "Code complete", "active", "Builder", "", ""]);
  assert.equal(lifecycleEvidenceProblem(PATH, old, old), null, "a sheet from before the rule still saves");
  assert.equal(lifecycleEvidenceProblem(PATH, old, sheet(["code", "Code complete", "active", "Builder", "", "receipt line"])), null, "an approval receipt on a step already active");
  assert.match(lifecycleEvidenceProblem(PATH, old, sheet(["code", "Code complete", "done", "Builder", "", "see thread"])), /can't be done/, "moving on to done is checked");
  assert.match(lifecycleEvidenceProblem(PATH, null, old), /pull request/, "a new sheet is checked whole");
  assert.equal(lifecycleEvidenceProblem("projects/demo/budget.csv", null, old), null);
  assert.equal(lifecycleEvidenceProblem(PATH, null, "id:text,step:text\ncode,Code complete\n"), null, "a template with no state column");
});
