/**
 * `check-in-flags-off.mjs`: only the two check-in flags, only off or back, and it says "everybody" only once one whole
 * walk wrote everybody and failed nobody.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEADLINE_MS, SETTINGS, TRIAL_PR, approvalLine, checkInputs, checkReview, offSince, switchFlag, walk } from "./check-in-flags-off.mjs";

const [TRIP, ONCE] = ["mcp.orient-one-trip-check", "mcp.orient-check-once"];
const SETTING = SETTINGS[ONCE];
const LINK = `https://github.com/Supa-Media/context/pull/${TRIAL_PR}#pullrequestreview-7`;
const SINCE = "2026-12-25T12:00:00.000Z";
const review = (submitted_at, { pr = TRIAL_PR, state = "COMMENTED", body = `The hour was clean.\n\n**${approvalLine(ONCE)}**\n` } = {}) => ({ submitted_at, state, body, pull_request_url: `https://api.github.com/repos/Supa-Media/context/pulls/${pr}` });
const off = { environment: "production", flag: ONCE, action: "off" };
const clear = { ...off, action: "clear", approval: LINK };
const STAFF_LINE = "ADMIN_EMAILS=fake@example.invalid";

/** A stand-in deployment: its settings, and what each walk answers. A walk is a list of pages; the last one repeats. */
function deployment({ settings = {}, walks = [[{ pushed: 3, failed: 0 }]], keeps = true, reviewed = null, refuses = () => false } = {}) {
  const calls = [];
  const held = { ...settings };
  let at = 0;
  let clock = Date.parse(SINCE);
  const run = (args) => {
    calls.push(args.slice(1).join(" "));
    clock += 1000;
    const nth = calls.filter((call) => call.startsWith(args.slice(1, 3).join(" "))).length;
    if (args[1] === "env" && refuses(args[2], nth)) throw new Error("fake_setting_value");
    if (args[1] === "env" && args[2] === "list") return [STAFF_LINE, ...Object.entries(held).map(([name, value]) => `${name}=${value}`)].join("\n");
    if (args[1] === "env") {
      if (keeps && args[2] === "set") held[args[3]] = args[4];
      if (keeps && args[2] === "remove") delete held[args[3]];
      return "";
    }
    const { after, all, chain } = JSON.parse(args[3]);
    assert.equal(all, true, "everybody is written, whatever was recorded before");
    assert.equal(chain, false, "the pages are walked here, not scheduled as well");
    const pages = walks[Math.min(at, walks.length - 1)];
    if (pages === "broken") {
      at += 1;
      throw new Error("fake_deployment_name");
    }
    const page = after === null ? 0 : Number(after);
    const next = page + 1 < pages.length ? String(page + 1) : null;
    if (next === null) at += 1;
    return JSON.stringify({ same: 0, skipped: 0, ...pages[page], next });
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
  assert.doesNotThrow(() => checkReview(review("2026-12-25T12:00:01Z"), SINCE, ONCE));
  assert.throws(() => checkReview(review("2026-12-25T11:59:59Z"), SINCE, ONCE), /older than the off/);
  assert.throws(() => checkReview(review("2026-12-25T12:00:01Z"), "on", ONCE), /older than the off/);
  for (const bad of [null, {}, review("2026-12-25T12:00:01Z", { pr: 1 }), review(null)]) assert.throws(() => checkReview(bad, SINCE, ONCE), /could not be read/);
});

test("a review that asks for changes, was dismissed or doesn't say it approves this flag never clears it", () => {
  const says = (body, state) => () => checkReview(review("2026-12-25T12:00:01Z", { body, state }), SINCE, ONCE);
  const line = approvalLine(ONCE);
  for (const state of ["CHANGES_REQUESTED", "DISMISSED", "PENDING", undefined]) assert.throws(() => checkReview({ ...review("2026-12-25T12:00:01Z"), state }, SINCE, ONCE), /asks for changes or was dismissed/);
  for (const body of [
    "",
    null,
    "**Decision: object, for now.** If this head hasn't moved, I can approve it as it is.",
    `I object. Don't read this as "${line}".`,
    `Not ${line}`,
    `${line} once the errors stop`,
    `> ${line}`,
    approvalLine(TRIP),
  ]) assert.throws(says(body, "COMMENTED"), /doesn't approve it/, String(body));
  for (const body of [line, `**${line}**`, `Clean hour.\r\n\r\nApproved to clear \`${ONCE}\`.\r\n`]) assert.doesNotThrow(says(body, "COMMENTED"));
  assert.doesNotThrow(says(line, "APPROVED"));
});

test("an objection made after the off leaves the flag off", async () => {
  const world = deployment({ settings: { [SETTING]: SINCE }, reviewed: review("2026-12-25T12:30:00Z", { body: "I object to clearing this. I can approve it later." }) });
  await assert.rejects(switchFlag(clear, world.deps), /doesn't approve it/);
  assert.deepEqual(world.held, { [SETTING]: SINCE });
});

test("a settings list that was not really read never passes for not switched off", () => {
  assert.throws(() => offSince("", SETTING), /could not be read/);
  assert.throws(() => offSince(`${SETTING}=${SINCE}`, SETTING), /could not be read/);
  assert.equal(offSince(`${STAFF_LINE}\n${SETTINGS[TRIP]}=${SINCE}\n`, SETTING), null);
  assert.equal(offSince(`${STAFF_LINE}\n${SETTING}="${SINCE}"\n`, SETTING), SINCE);
});

test("off is done only once one whole walk wrote everybody and failed nobody", async () => {
  const world = deployment({
    walks: [
      [{ pushed: 50, failed: 0 }, { pushed: 9, failed: 1 }],
      [{ pushed: 49, failed: 1 }, { pushed: 10, failed: 0 }],
      [{ pushed: 50, failed: 0 }, { pushed: 10, failed: 0, skipped: 2 }],
    ],
  });
  const done = await switchFlag(off, world.deps);
  assert.deepEqual(world.held, { [SETTING]: SINCE });
  assert.deepEqual([done.written, done.skipped], [60, 2]);
  assert.equal(world.calls.filter((call) => call.startsWith("run ")).length, 6);
});

test("a walk that breaks is tried again", async () => {
  const world = deployment({ walks: ["broken", [{ pushed: 3, failed: 0 }]] });
  assert.equal((await switchFlag({ ...off, flag: TRIP }, world.deps)).written, 3);
});

test("it fails at the deadline when somebody cannot be written, nobody was, or no walk finishes, and quotes nothing", async () => {
  for (const [stuck, why] of [[[{ pushed: 2, failed: 1 }], /1 could not be written/], [[{ pushed: 0, same: 3, failed: 0 }], /nobody could be written/], ["broken", /a walk did not finish/]]) {
    const world = deployment({ walks: [stuck] });
    await assert.rejects(switchFlag(off, world.deps), (error) => why.test(error.message) && !error.message.includes("fake"));
    assert.ok(world.deps.now() - Date.parse(SINCE) >= DEADLINE_MS);
    assert.equal(world.held[SETTING], SINCE, "the setting stays");
  }
});

test("a settings call that fails is tried again, and a failed first read can't stop an off", async () => {
  const world = deployment({ refuses: (_, nth) => nth <= 3 });
  await switchFlag(off, world.deps);
  assert.equal(world.held[SETTING], SINCE);
  assert.ok(world.calls[0].startsWith("env set"), "an off saves before it reads anything");
  const back = deployment({ settings: { [SETTING]: SINCE }, reviewed: review("2026-12-25T12:30:00Z"), refuses: (_, nth) => nth <= 2 });
  await switchFlag(clear, back.deps);
  assert.deepEqual(back.held, {});
});

test("settings calls that never work fail at the deadline, before anybody is walked, and quote nothing", async () => {
  for (const [world, inputs, why] of [
    [deployment({ refuses: () => true }), off, /could not be confirmed/],
    [deployment({ refuses: (verb) => verb === "list" }), off, /could not be confirmed/],
    [deployment({ keeps: false }), off, /could not be confirmed/],
    [deployment({ settings: { [SETTING]: "2026-12-25T09:00:00.000Z" }, keeps: false }), off, /could not be confirmed/],
    [deployment({ refuses: () => true }), clear, /nothing was changed/],
  ]) {
    await assert.rejects(switchFlag(inputs, world.deps), (error) => why.test(error.message) && !error.message.includes("fake"));
    assert.ok(world.deps.now() - Date.parse(SINCE) >= DEADLINE_MS);
    assert.ok(!world.calls.some((call) => call.startsWith("run ")));
  }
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
  for (const answer of ["{}", `{"pushed":1,"failed":0,"next":null}`, `{"pushed":1,"skipped":0,"next":null}`, `{"pushed":1,"failed":0,"skipped":0}`, ""]) assert.throws(() => walk(() => answer));
});

/** The script run as the workflow runs it, with a stand-in `npx` first on PATH whose settings hold made-up secrets. */
test("a run that works prints the flag, counts and seconds, and nothing from the settings list or the CLI", () => {
  const dir = mkdtempSync(join(tmpdir(), "check-in-off-"));
  try {
    writeFileSync(
      join(dir, "npx"),
      `#!${process.execPath}
const { existsSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const [verb, second, name, value] = process.argv.slice(3);
const file = ${JSON.stringify(join(dir, "held"))};
process.stderr.write("fake_stderr\\n");
if (verb === "run") console.log(JSON.stringify({ pushed: 4, same: 0, failed: 0, skipped: 1, next: null }));
else if (second === "set") writeFileSync(file, name + "=" + value);
else if (second === "remove") rmSync(file, { force: true });
else console.log("ADMIN_EMAILS=fake_staff@example.invalid\\nJWT_PRIVATE_KEY=fake_secret_value\\nFAKE_NAME=1\\n" + (existsSync(file) ? readFileSync(file, "utf8") : ""));
`,
    );
    chmodSync(join(dir, "npx"), 0o755);
    const summary = join(dir, "summary");
    for (const action of ["off", "clear"]) {
      writeFileSync(summary, "");
      const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, CONVEX_DEPLOY_KEY: "fake-key", GITHUB_TOKEN: "fake-token", ENVIRONMENT: "staging", FLAG: ONCE, ACTION: action, GITHUB_STEP_SUMMARY: summary };
      const run = spawnSync(process.execPath, [fileURLToPath(new URL("./check-in-flags-off.mjs", import.meta.url))], { env, encoding: "utf8", timeout: 20_000 });
      assert.equal(run.status, 0, run.stderr);
      const said = [run.stdout, run.stderr, readFileSync(summary, "utf8")].join("\n");
      assert.ok(said.includes(`${ONCE}: ${action} reached everybody`));
      assert.match(said, /4 written, 1 with nothing to write to/);
      assert.doesNotMatch(said, /fake|ADMIN_EMAILS|JWT_PRIVATE_KEY|CHECK_IN_FLAGS_OFF/i);
      assert.equal(run.stdout.trim().split("\n").length, 3, "a new line here is printed in public: check it first");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a refused run exits non-zero and says why in our words", () => {
  const env = { ...process.env, CONVEX_DEPLOY_KEY: "fake-key", ENVIRONMENT: "production", FLAG: ONCE, ACTION: "clear", APPROVAL: "fake" };
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("./check-in-flags-off.mjs", import.meta.url))], { env, encoding: "utf8", timeout: 20_000 });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /needs a link to the new approval/);
  assert.doesNotMatch(run.stdout + run.stderr, /fake/);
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
