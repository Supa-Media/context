// A lifecycle step moves only with its evidence (`src/projects/lifecycleEvidence.js`; Dev2, 2026-12-16).
import test from "node:test";
import assert from "node:assert/strict";
import { lifecycleEvidenceProblem, withLifecycleColumns, withLifecycleColumnText } from "../src/projects/lifecycleEvidence.js";
import { parseSheet } from "../src/sheets/csv.js";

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

// SUPA-250: a lifecycle sheet saved without by, at or link gets the missing columns, so a missing link can't block done.
test("a lifecycle sheet saved without by, at or link gets the missing columns", () => {
  const legacy = "id,step,state,owner\nbrief,Write the brief,done,Tex Worker\nqa,QA,waiting,Tex Worker\n";
  const out = withLifecycleColumnText("projects/tex-privacy-model/lifecycle.csv", legacy);
  assert.equal(out.split("\n")[0], "id,step,state,owner,by,at,link");
  assert.equal(out.split("\n")[2], "qa,QA,waiting,Tex Worker,,,");
  assert.equal(withLifecycleColumnText("projects/tex-privacy-model/lifecycle.csv", out), out, "already complete: unchanged");
  assert.equal(withLifecycleColumnText("projects/demo/budget.csv", legacy), legacy, "other sheets untouched");
  assert.equal(withLifecycleColumnText("projects/lifecycle.csv", legacy).split("\n")[0], "id,step,state,owner,by,at,link");
  const partial = withLifecycleColumns(PATH, parseSheet("id,step,state,link\nqa,QA,waiting,\n"));
  assert.deepEqual(partial.columns.map((c) => c.name), ["id", "step", "state", "link", "by", "at"]);
});

test("project graphs reject missing blockers, circular waits and premature completion", () => {
  const sheet = [
    "id,step,type,assignee,estimate_min:number,state,depends_on,blocked_by,done_when,instructions,evidence",
    "mix,Mix,work,builder,30,blocked,,Missing stems,clear,,",
    "listen,Listen,review,@sam,5,pending,mix,,OK,,",
  ].join("\n");
  const inspect = text => lifecycleEvidenceProblem(PATH, sheet, text);
  assert.equal(inspect(sheet), null);
  assert.match(inspect(sheet.replace("Missing stems", "")), /blocked_by/);
  assert.match(inspect(sheet.replace("pending", "Done")), /Invalid/);
  assert.match(inspect(sheet.replace("blocked,,", "blocked,listen,")), /Circular/);
  assert.match(inspect(sheet.replace("pending,mix", "active,mix")), /prerequisite/);
  assert.match(inspect(sheet.replace("blocked,,Missing stems", "done,,")), /evidence/);
  const done = sheet.replace("blocked,,Missing stems,clear,,", "done,,,clear,,evidence/mix.wav");
  assert.equal(inspect(done), null);
  assert.equal(withLifecycleColumnText(PATH, done), done);
});
