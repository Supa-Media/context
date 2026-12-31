// What merge-check.yml's parts hand each other (scripts/merge-check-parts.mjs, scripts/precheck-parts.mjs).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { REUSE_MS, reusable, standing, wait } from "./merge-check-parts.mjs";
import { CODE_PARTS, PULL_REQUEST_NAMES, envFor, guardsOf, partOf, readsWords } from "./precheck-parts.mjs";
import { scriptsToRun } from "./precheck.mjs";

const SCRIPT = fileURLToPath(new URL("./merge-check-parts.mjs", import.meta.url));
const room = mkdtempSync(join(tmpdir(), "merge-check-parts-"));
after(() => rmSync(room, { recursive: true, force: true }));
const HEAD = "a".repeat(40);

const ABOUT = { head: HEAD, base: "main" };

test("a pass counts again on the same commit and base only, and only for a few hours", () => {
  const now = 1_800_000_000_000;
  const kept = (over = {}) => JSON.stringify({ ...ABOUT, at: now - 60_000, ...over });
  assert.equal(reusable(kept(), ABOUT, now), true);
  assert.equal(reusable(kept({ at: now - REUSE_MS }), ABOUT, now), false, "too old");
  assert.equal(reusable(kept({ at: now + 1 }), ABOUT, now), false, "from the future");
  assert.equal(reusable(kept(), { ...ABOUT, head: "b".repeat(40) }, now), false, "another commit");
  assert.equal(reusable(kept({ base: "lower/one" }), ABOUT, now), false, "passed as the upper layer of a stack");
  for (const at of [undefined, null, "soon"]) assert.equal(reusable(kept({ at }), ABOUT, now), false, String(at));
  for (const text of ["", "null", "{}", "not json"]) assert.equal(reusable(text, ABOUT, now), false, text);
  assert.equal(reusable(JSON.stringify({ head: "", base: "main", at: now }), { head: "", base: "main" }, now), false, "no commit named");
  assert.equal(reusable(JSON.stringify({ head: HEAD, at: now }), { head: HEAD }, now), false, "no base named");
});

test("the commands note a pass and find it, and find none in an empty place", () => {
  const [pass, out] = [join(room, "pass.json"), join(room, "out")];
  const run = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, HEAD_SHA: HEAD, BASE_REF: "main", ...env } });
  const says = (env) => {
    writeFileSync(out, "");
    assert.equal(run(["reuse", pass], env).status, 0);
    return readFileSync(out, "utf8");
  };
  assert.equal(says(), "reuse=false\n");
  assert.equal(run(["passed", pass]).status, 0);
  assert.equal(says(), "reuse=true\n");
  assert.equal(says({ BASE_REF: "lower/one" }), "reuse=false\n");
  assert.equal(says({ HEAD_SHA: "" }), "reuse=false\n");
  for (const wrong of [["reuse"], ["wait"], ["typo", pass]]) assert.equal(run(wrong).status, 1, wrong[0]);
});

const job = (name, conclusion = "success") => ({ name, status: conclusion ? "completed" : "in_progress", conclusion });

test("only success is a pass: a part skipped, cancelled, listed twice or not there yet is not", () => {
  const all = CODE_PARTS.map((part) => job(part));
  assert.deepEqual(standing([...all, job("Merge check", null)]), { failed: [], waiting: [] });
  for (const end of ["failure", "skipped", "cancelled", "timed_out"]) assert.deepEqual(standing([job("guards", end), ...all.slice(1)]).failed, [`guards: ${end}`]);
  assert.deepEqual(standing([job("guards", null), ...all.slice(1)]).waiting, ["guards"]);
  assert.deepEqual(standing(all.slice(1)).waiting, ["guards"]);
  assert.equal(standing([...all, job("guards")]).failed.length, 1);
  assert.deepEqual(standing([]).waiting, CODE_PARTS);
});

test("the required job waits for the last part, stops at the first failure, and never passes on no answer", async () => {
  const env = { GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "5", GITHUB_RUN_ATTEMPT: "2", GH_TOKEN: "t" };
  const done = CODE_PARTS.map((part) => job(part));
  const half = [job(CODE_PARTS[0]), job(CODE_PARTS[1], null)];
  const ends = async (...answers) => {
    const asked = [];
    const ask = async (url, { headers }) => {
      asked.push([url, headers["if-none-match"]]);
      const jobs = answers[Math.min(asked.length, answers.length) - 1];
      if (typeof jobs === "number") return { status: jobs, ok: false };
      return { status: 200, ok: true, headers: new Map([["etag", `e${asked.length}`]]), json: async () => ({ jobs }) };
    };
    const error = await wait(env, { ask, rest: async () => {}, log: () => {} }).then(() => undefined, (problem) => problem.message);
    return { error, asked };
  };
  const passed = await ends(half, 304, 502, done);
  assert.equal(passed.error, undefined);
  assert.deepEqual(passed.asked.map(([, etag]) => etag), [undefined, "e1", "e1", "e1"]);
  assert.match(passed.asked[0][0], /\/runs\/5\/attempts\/2\/jobs\?per_page=100$/);
  const failed = await ends(half, [job(CODE_PARTS[0], "failure"), job(CODE_PARTS[1], null)], done);
  assert.match(failed.error, /guards: failure/);
  assert.equal(failed.asked.length, 2);
  for (const never of [500, 403]) {
    const silent = await ends(half, never);
    assert.match(silent.error, /did not say/);
    assert.equal(silent.asked.length, 21);
  }
  await assert.rejects(wait({ ...env, GH_TOKEN: "" }), /no run to read/);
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

test("a guard step that sets a name no part is told is refused", () => {
  const step = (name) => `jobs:\n  guards:\n    steps:\n      - name: A\n        env:\n          ${name}: x\n        run: node a.mjs\n`;
  assert.deepEqual(readsWords(step("PR")), [true]);
  assert.deepEqual(readsWords(step("BASE_SHA")), [false]);
  assert.throws(() => readsWords(step("PR_TITLE")), /sets PR_TITLE/);
});
