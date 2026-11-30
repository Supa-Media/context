// The required gate (scripts/ci-required-gate.mjs): a skipped, failed or
// cancelled job fails it unless an allowed reason holds on this run.
import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, parseAllow } from "./ci-required-gate.mjs";

const needs = (jobs) => JSON.stringify(jobs);
const run = (jobs, { draft = false, args = [] } = {}) => judge({ needsJson: needs(jobs), draft, allow: parseAllow(args) });

test("every job succeeded: pass", () => {
  assert.equal(run({ a: { result: "success" }, b: { result: "success" } }).ok, true);
});

test("a failure or a cancel fails, allow-list or not", () => {
  assert.equal(run({ a: { result: "failure" } }, { args: ["--allow-skip", "a=draft"], draft: true }).ok, false);
  assert.equal(run({ a: { result: "cancelled" } }, { args: ["--allow-skip", "a=draft"], draft: true }).ok, false);
});

test("a skip fails unless it is allowed and its reason holds", () => {
  assert.equal(run({ a: { result: "skipped" } }).ok, false, "not on the list");
  assert.equal(run({ a: { result: "skipped" } }, { args: ["--allow-skip", "a=draft"] }).ok, false, "on the list, not a draft");
  assert.equal(run({ a: { result: "skipped" } }, { args: ["--allow-skip", "a=draft"], draft: true }).ok, true, "a draft");
  assert.equal(run({ a: { result: "skipped" }, b: { result: "skipped" } }, { args: ["--allow-skip", "a=draft"], draft: true }).ok, false, "only the job it names");
});

test("a detector's output allows a skip only when the detector succeeded with that value", () => {
  const args = ["--allow-skip", "graph=draft,test.graph_run=false"];
  assert.equal(run({ test: { result: "success", outputs: { graph_run: "false" } }, graph: { result: "skipped" } }, { args }).ok, true);
  assert.equal(run({ test: { result: "success", outputs: { graph_run: "true" } }, graph: { result: "skipped" } }, { args }).ok, false, "the detector said run");
  assert.equal(run({ test: { result: "failure", outputs: { graph_run: "false" } }, graph: { result: "skipped" } }, { args }).ok, false, "the detector failed");
  assert.equal(run({ test: { result: "skipped" }, graph: { result: "skipped" } }, { args }).ok, false, "the detector skipped outside a draft");
});

test("bad input fails closed", () => {
  assert.equal(judge({ needsJson: "", draft: false, allow: new Map() }).ok, false);
  assert.equal(judge({ needsJson: "{}", draft: false, allow: new Map() }).ok, false);
  assert.equal(run({ a: {} }).ok, false, "no result");
  assert.equal(run({ a: { result: "success" } }, { args: ["--allow-skip", "z=draft"] }).ok, false, "an allowed job the gate does not need");
  assert.throws(() => parseAllow(["--allow-skip", "a=whenever"]), /unknown skip reason/);
  assert.throws(() => parseAllow(["--oops"]), /unknown argument/);
});

test("a negated output allows a skip only when the detector succeeded with any other value", () => {
  const args = ["--allow-skip", "full=build.affected!=true,build.daily!=true"];
  const at = (outputs, result = "success") => run({ build: { result, outputs }, full: { result: "skipped" } }, { args }).ok;
  assert.equal(at({ affected: "false", daily: "true" }), true);
  assert.equal(at({ affected: "true", daily: "" }), true, "an unset output is not true");
  assert.equal(at({ affected: "true", daily: "true" }), false, "both said run");
  assert.equal(at({ affected: "false", daily: "false" }, "failure"), false, "the detector failed");
});
