// What merge-check.yml's parts hand each other (scripts/merge-check-parts.mjs, scripts/precheck-parts.mjs).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { REUSE_MS, reusable, verdict } from "./merge-check-parts.mjs";
import { CODE_PARTS, PULL_REQUEST_NAMES, envFor, guardsOf, partOf } from "./precheck-parts.mjs";
import { scriptsToRun } from "./precheck.mjs";

const SCRIPT = fileURLToPath(new URL("./merge-check-parts.mjs", import.meta.url));
const room = mkdtempSync(join(tmpdir(), "merge-check-parts-"));
after(() => rmSync(room, { recursive: true, force: true }));
const HEAD = "a".repeat(40);

test("a pass counts again on the same commit only, and only for a few hours", () => {
  const now = 1_800_000_000_000;
  const kept = (over = {}) => JSON.stringify({ head: HEAD, at: now - 60_000, ...over });
  assert.equal(reusable(kept(), HEAD, now), true);
  assert.equal(reusable(kept({ at: now - REUSE_MS }), HEAD, now), false, "too old");
  assert.equal(reusable(kept({ at: now + 1 }), HEAD, now), false, "from the future");
  assert.equal(reusable(kept(), "b".repeat(40), now), false, "another commit");
  for (const at of [undefined, null, "soon"]) assert.equal(reusable(kept({ at }), HEAD, now), false, String(at));
  for (const text of ["", "null", "{}", "not json"]) assert.equal(reusable(text, HEAD, now), false, text);
  assert.equal(reusable(JSON.stringify({ head: "", at: now }), "", now), false, "no commit named");
  assert.equal(reusable(JSON.stringify({ at: now }), undefined, now), false, "no commit at all");
});

test("the commands note a pass and find it, and find none in an empty place", () => {
  const [pass, out] = [join(room, "pass.json"), join(room, "out")];
  const run = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, HEAD_SHA: HEAD, ...env } });
  const says = (env) => {
    writeFileSync(out, "");
    assert.equal(run(["reuse", pass], env).status, 0);
    return readFileSync(out, "utf8");
  };
  assert.equal(says(), "reuse=false\n");
  assert.equal(run(["passed", pass]).status, 0);
  assert.equal(says(), "reuse=true\n");
  assert.equal(says({ HEAD_SHA: "b".repeat(40) }), "reuse=false\n");
  assert.equal(says({ HEAD_SHA: "" }), "reuse=false\n");
  assert.equal(run(["reuse"]).status, 1);
  const ends = (needs) => run(["verdict"], { NEEDS: JSON.stringify(needs) });
  assert.equal(ends({ words: { result: "success" }, code: { result: "success" } }).status, 0);
  assert.equal(ends({ words: { result: "success" }, code: { result: "failure" } }).status, 1);
  assert.equal(run(["verdict"]).status, 1, "no results at all");
});

test("only success is a pass: a part skipped, cancelled or missing is not", () => {
  const ends = (code, words = "success") => verdict({ words: { result: words }, code: code && { result: code } });
  assert.equal(ends("success"), undefined);
  for (const result of ["failure", "skipped", "cancelled", null]) {
    assert.match(ends(result), /code/);
    assert.match(ends("success", result), /words/);
  }
});

test("the words' guards and the code's guards are all of them, and the code's are told nothing of the pull request", () => {
  const workflow = readFileSync(new URL("../.github/workflows/fast-guards.yml", import.meta.url), "utf8");
  const all = scriptsToRun(workflow);
  const [words, code] = ["words", "guards"].map((part) => guardsOf(part, all, workflow));
  assert.equal(words.length + code.length, all.length);
  assert.deepEqual(guardsOf(undefined, all, workflow), all);
  assert.ok(words[0].includes("--print-body"), "the description is read first");
  // Every real run of a script that judges the pull request itself. A self-test may run anywhere.
  for (const script of ["check-public-values.mjs --pr", "pr-follows.mjs", "pr-project.mjs", "pr-ui-guide.mjs", "pr-size.mjs", "pr-self-review.mjs", "check-pr-project-link.mjs", "check-convex-scope.mjs", "check-workflow-step-tests.mjs"]) {
    assert.ok(words.some((body) => body.includes(`node scripts/${script}\n`) || body.endsWith(`node scripts/${script}`)), script);
  }
  const env = { PATH: "p", BASE_SHA: "b", ...Object.fromEntries(PULL_REQUEST_NAMES.map((name) => [name, "x"])) };
  for (const part of CODE_PARTS) assert.deepEqual(envFor(part, env), { PATH: "p", BASE_SHA: "b" });
  for (const part of ["words", undefined]) assert.deepEqual(envFor(part, env), env);
});

test("a part that doesn't exist is refused, not run as nothing", () => {
  assert.equal(partOf([]), undefined);
  assert.equal(partOf(["--only", "types"]), "types");
  for (const wrong of [["--only"], ["--only", "typo"]]) assert.throws(() => partOf(wrong), /--only takes/);
});
