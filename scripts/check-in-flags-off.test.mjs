/**
 * `check-in-flags-off.mjs`: only the two check-in flags, only off or back, and it says "everybody" only once a whole
 * walk had nothing left to write.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEADLINE_MS, SETTINGS, TRIAL_PR, checkInputs, checkReview, offSince, switchFlag, walk } from "./check-in-flags-off.mjs";

const [TRIP, ONCE] = ["mcp.orient-one-trip-check", "mcp.orient-check-once"];
const SETTING = SETTINGS[ONCE];
const LINK = `https://github.com/Supa-Media/context/pull/${TRIAL_PR}#pullrequestreview-7`;
const SINCE = "2026-12-25T12:00:00.000Z";
const review = (submitted_at, pr = TRIAL_PR) => ({ submitted_at, pull_request_url: `https://api.github.com/repos/Supa-Media/context/pulls/${pr}` });
const off = { environment: "production", flag: ONCE, action: "off" };
const clear = { ...off, action: "clear", approval: LINK };
const STAFF_LINE = "ADMIN_EMAILS=fake@example.invalid";

/** A stand-in deployment: its settings, and what each walk answers. A walk is a list of pages; the last one repeats. */
function deployment({ settings = {}, walks = [[{ pushed: 0, same: 3, failed: 0 }]], keeps = true, reviewed = null } = {}) {
  const calls = [];
  const held = { ...settings };
  let at = 0;
  let clock = Date.parse(SINCE);
  const run = (args) => {
    calls.push(args.slice(1).join(" "));
    clock += 1000;
    if (args[1] === "env" && args[2] === "list") return [STAFF_LINE, ...Object.entries(held).map(([name, value]) => `${name}=${value}`)].join("\n");
    if (args[1] === "env") {
      if (keeps && args[2] === "set") held[args[3]] = args[4];
      if (keeps && args[2] === "remove") delete held[args[3]];
      return "";
    }
    const { after, chain } = JSON.parse(args[3]);
    assert.equal(chain, false, "the pages are walked here, not scheduled as well");
    const pages = walks[Math.min(at, walks.length - 1)];
    if (pages === "broken") {
      at += 1;
      throw new Error("fake_deployment_name");
    }
    const page = after === null ? 0 : Number(after);
    const next = page + 1 < pages.length ? String(page + 1) : null;
    if (next === null) at += 1;
    return JSON.stringify({ skipped: 0, ...pages[page], next });
  };
  const readReview = async (id) => (calls.push(`review ${id}`), reviewed);
  return { deps: { run, readReview, now: () => clock, wait: async (ms) => void (clock += ms), log: () => {} }, calls, held };
}

test("only the two check-in flags, only off or clear, and on production clear only with a review on the trial", () => {
  assert.deepEqual(Object.keys(SETTINGS), [TRIP, ONCE]);
  for (const flag of ["mcp.orient-bound-held", "toString", "", undefined, `${ONCE},app.other`]) assert.throws(() => checkInputs({ ...off, flag }), /only the two/);
  for (const action of ["on", "everyone", "people", "", undefined]) assert.throws(() => checkInputs({ ...off, action }), /off or clear/);
  assert.throws(() => checkInputs({ ...off, environment: "preview" }), /staging or production/);
  for (const approval of [undefined, "", "yes", LINK.replace(String(TRIAL_PR), "1"), LINK.replace("context", "other"), LINK.replace(/#.*/, ""), `${LINK}\n::add-mask::x`]) {
    assert.throws(() => checkInputs({ ...clear, approval }), /new approval/);
  }
  assert.equal(checkInputs(clear).review, "7");
  assert.doesNotThrow(() => checkInputs({ ...clear, environment: "staging", approval: "" }));
});

test("a refused input reads and changes nothing", async () => {
  const world = deployment();
  await assert.rejects(switchFlag({ ...off, flag: "app.other" }, world.deps));
  await assert.rejects(switchFlag({ ...clear, approval: "" }, world.deps));
  assert.deepEqual(world.calls, []);
});

test("an approval counts only on the trial's pull request, and only when made after the off", () => {
  assert.doesNotThrow(() => checkReview(review("2026-12-25T12:00:01Z"), SINCE));
  assert.throws(() => checkReview(review("2026-12-25T11:59:59Z"), SINCE), /older than the off/);
  assert.throws(() => checkReview(review("2026-12-25T12:00:01Z"), "on"), /older than the off/);
  for (const bad of [null, {}, review("2026-12-25T12:00:01Z", 1), review(null)]) assert.throws(() => checkReview(bad, SINCE), /could not be read/);
});

test("a settings list that was not really read never passes for not switched off", () => {
  assert.throws(() => offSince("", SETTING), /could not be read/);
  assert.throws(() => offSince(`${SETTING}=${SINCE}`, SETTING), /could not be read/);
  assert.equal(offSince(`${STAFF_LINE}\n${SETTINGS[TRIP]}=${SINCE}\n`, SETTING), null);
  assert.equal(offSince(`${STAFF_LINE}\n${SETTING}="${SINCE}"\n`, SETTING), SINCE);
});

test("off is done only once a whole walk finds nothing left to write", async () => {
  const world = deployment({
    walks: [
      [{ pushed: 0, same: 50, failed: 0 }, { pushed: 2, same: 8, failed: 0 }],
      [{ pushed: 0, same: 50, failed: 0 }, { pushed: 0, same: 10, failed: 0 }],
    ],
  });
  const done = await switchFlag(off, world.deps);
  assert.deepEqual(world.held, { [SETTING]: SINCE });
  assert.deepEqual([done.written, done.checked], [2, 60]);
  assert.equal(world.calls.filter((call) => call.startsWith("run ")).length, 4);
});

test("a failed write or a walk that breaks is tried again", async () => {
  const world = deployment({ walks: [[{ pushed: 1, same: 1, failed: 1 }], "broken", [{ pushed: 1, same: 2, failed: 0 }], [{ pushed: 0, same: 3, failed: 0 }]] });
  assert.equal((await switchFlag({ ...off, flag: TRIP }, world.deps)).written, 2);
});

test("it fails at the deadline when somebody cannot be written, or nobody could be checked", async () => {
  for (const [stuck, why] of [[{ pushed: 0, same: 2, failed: 1 }, /1 could not be written/], [{ pushed: 0, same: 0, failed: 0 }, /nobody could be checked/]]) {
    const world = deployment({ walks: [[stuck]] });
    await assert.rejects(switchFlag(off, world.deps), why);
    assert.ok(world.deps.now() >= DEADLINE_MS);
    assert.equal(world.held[SETTING], SINCE, "the setting stays, so the hourly reconcile finishes it");
  }
});

test("a setting that did not take fails before anybody is walked", async () => {
  const world = deployment({ keeps: false });
  await assert.rejects(switchFlag(off, world.deps), /did not take/);
  assert.ok(!world.calls.some((call) => call.startsWith("run ")));
});

test("pressing off again moves its time, so an approval from before the second press is too old", async () => {
  const world = deployment({ settings: { [SETTING]: "2026-12-25T09:00:00.000Z" }, reviewed: review("2026-12-25T10:00:00Z") });
  await switchFlag(off, world.deps);
  assert.equal(world.held[SETTING], SINCE);
  await assert.rejects(switchFlag(clear, world.deps), /older than the off/);
  assert.equal(world.held[SETTING], SINCE);
});

test("clear with a newer approval takes out its own setting and keeps the other flag's", async () => {
  const world = deployment({ settings: { [SETTINGS[TRIP]]: SINCE, [SETTING]: SINCE }, reviewed: review("2026-12-25T12:30:00Z") });
  await switchFlag(clear, world.deps);
  assert.deepEqual(world.held, { [SETTINGS[TRIP]]: SINCE });
  assert.ok(world.calls.includes("review 7"));
});

test("an answer that is not the reconcile's is not read as done", () => {
  for (const answer of ["{}", `{"pushed":0,"failed":0,"next":null}`, `{"pushed":0,"same":1,"failed":0,"next":null}`, `{"pushed":0,"same":1,"failed":0,"skipped":0}`, ""]) assert.throws(() => walk(() => answer));
});

/** The script run as the workflow runs it, with a stand-in `npx` first on PATH that fails and complains loudly. */
test("a failed run exits non-zero and quotes nothing the CLI said", () => {
  const dir = mkdtempSync(join(tmpdir(), "check-in-off-"));
  try {
    writeFileSync(join(dir, "npx"), `#!${process.execPath}\nprocess.stdout.write("fake_stdout");process.stderr.write("fake_stderr");process.exitCode = 1;\n`);
    chmodSync(join(dir, "npx"), 0o755);
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, CONVEX_DEPLOY_KEY: "fake-key", ENVIRONMENT: "staging", FLAG: ONCE, ACTION: "off" };
    const run = spawnSync(process.execPath, [fileURLToPath(new URL("./check-in-flags-off.mjs", import.meta.url))], { env, encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /settings could not be read/);
    assert.doesNotMatch(run.stdout + run.stderr, /fake/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the flags and settings match the ones Convex obeys", () => {
  const source = readFileSync(new URL("../apps/convex/functions/lib/featureFlags.ts", import.meta.url), "utf8");
  for (const [flag, setting] of Object.entries(SETTINGS)) {
    const name = new RegExp(`export const (\\w+) = "${setting}";`).exec(source)?.[1];
    assert.ok(source.includes(`if (flagId === "${flag}") return Boolean(env[${name}]);`), flag);
  }
});

test("the workflow is started by hand, runs main's copy only, and offers nothing but these flags and actions", () => {
  const workflow = readFileSync(new URL("../.github/workflows/check-in-flags-off.yml", import.meta.url), "utf8");
  assert.match(workflow, /^on:\n {2}workflow_dispatch:\n/m);
  assert.doesNotMatch(workflow, /^ {2}(?:push|pull_request|schedule|workflow_call|repository_dispatch)/m);
  assert.match(workflow, /^ {4}if: github\.ref == 'refs\/heads\/main'\n/m);
  assert.match(workflow, /options: \[mcp\.orient-one-trip-check, mcp\.orient-check-once\]/);
  assert.match(workflow, /options: \["off", clear\]/);
  assert.match(workflow, /^permissions:\n {2}contents: read\n {2}pull-requests: read\n\n/m);
  assert.match(workflow, /^ {2}group: check-in-flags-off-\$\{\{ inputs\.environment \}\}-\$\{\{ inputs\.flag \}\}\n {2}cancel-in-progress: false\n/m);
  assert.match(workflow, /^run-name: .*inputs\.flag.*inputs\.action/m);
  assert.deepEqual([...workflow.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]), ["CONVEX_DEPLOY_KEY"]);
  assert.match(workflow, /run: node \.\.\/\.\.\/scripts\/check-in-flags-off\.mjs\n/);
});
