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
import { DEADLINE_MS, SETTINGS, TRIAL_PR, approvalText, checkInputs, checkReview, githubTrial, offSince, switchFlag, walk } from "./check-in-flags-off.mjs";

const [TRIP, ONCE] = ["mcp.orient-one-trip-check", "mcp.orient-check-once"];
const SETTING = SETTINGS[ONCE];
const LINK = `https://github.com/Supa-Media/context/pull/${TRIAL_PR}#pullrequestreview-7`;
const SINCE = "2026-12-25T12:00:00.000Z";
const HEAD = "a".repeat(40);
const review = (submitted_at, more = {}) => ({ id: 7, submitted_at, state: "COMMENTED", body: approvalText(ONCE), commit_id: HEAD, user: { login: "context-bots[bot]" }, author_association: "CONTRIBUTOR", ...more });
const trial = (...reviews) => ({ head: HEAD, reviews });
const LATER = "2026-12-25T12:00:01Z";
const check = (...reviews) => () => checkReview("7", trial(...reviews), SINCE, ONCE);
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
  const readTrial = async () => (calls.push("reviews"), trial(...[reviewed].flat()));
  return { deps: { run, readTrial, now: () => clock, wait: async (ms) => void (clock += ms), log: () => {} }, calls, held };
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

test("an approval counts only when made after the off, and when it is there to read", () => {
  assert.doesNotThrow(check(review(LATER)));
  assert.throws(check(review("2026-12-25T11:59:59Z")), /older than the off/);
  assert.throws(() => checkReview("7", trial(review(LATER)), "on", ONCE), /older than the off/);
  for (const bad of [null, {}, trial(), { reviews: [review(LATER)] }, trial(review(LATER, { id: 8 })), trial(review(null))]) assert.throws(() => checkReview("7", bad, SINCE, ONCE), /could not be read/);
});

test("a review that asks for changes, was dismissed or says anything but the approval never clears it", () => {
  const text = approvalText(ONCE);
  for (const state of ["CHANGES_REQUESTED", "DISMISSED", "PENDING", undefined]) assert.throws(check(review(LATER, { state })), /asks for changes or was dismissed/);
  for (const body of [
    "",
    null,
    "**Decision: object, for now.** If this head hasn't moved, I can approve it as it is.",
    `Not ${text}`,
    `${text} once the errors stop`,
    `> ${text}`,
    approvalText(TRIP),
    `I object. To clear it later, post this:\n\n\`\`\`\n${text}\n\`\`\``,
    `\`\`\`\n${text}\n\`\`\``,
    `    ${text}\n\nis what I would post, but not now`,
    `I object.\n<!--\n${text}\n-->`,
    `This is NOT:\n\n${text}`,
    `${text}\n\nOnly after the errors stop.`,
  ]) assert.throws(check(review(LATER, { body })), /doesn't approve it/, String(body));
  assert.doesNotThrow(check(review(LATER, { body: `${text}\r\n` })));
  assert.doesNotThrow(check(review(LATER, { state: "APPROVED" })));
});

test("only our own review on the newest commit counts, because anybody can review a public repository", () => {
  for (const user of [{ login: "a-stranger" }, { login: "context-bots" }, null]) assert.throws(check(review(LATER, { user, author_association: "CONTRIBUTOR" })), /isn't from our bots/);
  assert.doesNotThrow(check(review(LATER, { user: { login: "a-member" }, author_association: "MEMBER" })));
  assert.throws(check(review(LATER, { commit_id: "b".repeat(40) })), /older commit/);
});

test("a later review that isn't an approval stops it, whoever wrote it, until a new approval follows", () => {
  const objection = (more) => review("2026-12-25T12:30:00Z", { id: 8, body: "Two check-ins failed. Please keep it off.", ...more });
  assert.throws(check(review(LATER), objection()), /later review may object/);
  assert.throws(check(objection({ submitted_at: LATER }), review(LATER)), /later review may object/, "the same second");
  assert.throws(check(review(LATER), objection({ state: "CHANGES_REQUESTED", body: approvalText(ONCE) })), /later review may object/);
  assert.throws(check(review(LATER), objection({ commit_id: "b".repeat(40) })), /later review may object/, "whichever commit it is on");
  assert.throws(check(review(LATER), objection({ user: { login: "a-member" }, author_association: "MEMBER" })), /later review may object/);
  assert.doesNotThrow(check(review(LATER), objection({ state: "DISMISSED" })));
  for (const author_association of ["CONTRIBUTOR", "NONE", undefined]) {
    const theirs = objection({ user: { login: "a-person" }, author_association });
    assert.throws(check(review(LATER), theirs), /later review may object/, `GitHub can list an admin as ${author_association}`);
    assert.throws(check(review(LATER), { ...theirs, state: "CHANGES_REQUESTED" }), /later review may object/);
    const again = review("2026-12-25T13:00:00Z", { id: 9 });
    assert.doesNotThrow(() => checkReview("9", trial(review(LATER), theirs, again), SINCE, ONCE), "a new approval after it clears");
    assert.throws(() => checkReview("7", trial(review(LATER), theirs, again), SINCE, ONCE), /later review may object/, "the old approval still doesn't");
  }
  assert.doesNotThrow(check(review(LATER), objection({ body: approvalText(TRIP) })), "the other flag's approval is no objection");
  assert.doesNotThrow(check(objection({ submitted_at: "2026-12-25T12:00:00.500Z" }), review(LATER)), "a new approval after it");
});

test("a contributor's objection after a bot's approval leaves the flag off, and a new approval clears it", async () => {
  const objection = review("2026-12-25T12:30:00Z", { id: 8, state: "CHANGES_REQUESTED", body: "Please keep it off.", user: { login: "a-person" }, author_association: "CONTRIBUTOR" });
  const world = deployment({ settings: { [SETTING]: SINCE }, reviewed: [review(LATER), objection] });
  await assert.rejects(switchFlag(clear, world.deps), /later review may object/);
  assert.deepEqual(world.held, { [SETTING]: SINCE });
  const after = deployment({ settings: { [SETTING]: SINCE }, reviewed: [review(LATER), objection, review("2026-12-25T13:00:00Z", { id: 9 })] });
  await switchFlag({ ...clear, approval: LINK.replace(/7$/, "9") }, after.deps);
  assert.deepEqual(after.held, {});
});

test("every page of reviews is read, so an objection on the last one is seen", async () => {
  const asked = [];
  const pages = { 1: Array.from({ length: 100 }, (_, at) => review(LATER, { id: 7 + at })), 2: [review("2026-12-25T13:00:00Z", { id: 900, body: "I object." })] };
  const get = async (path) => (asked.push(path), path.includes("/reviews?") ? pages[/&page=(\d+)/.exec(path)[1]] : { head: { sha: HEAD } });
  const read = await githubTrial(get);
  assert.equal(read.reviews.length, 101);
  assert.equal(asked.at(-1), `pulls/${TRIAL_PR}`);
  assert.throws(() => checkReview("7", read, SINCE, ONCE), /later review may object/);
  await assert.rejects(githubTrial(async () => ({ message: "fake" })), /not read/);
});

test("an objection made after the off leaves the flag off", async () => {
  for (const reviewed of [review("2026-12-25T12:30:00Z", { body: "I object to clearing this. I can approve it later." }), [review(LATER), review("2026-12-25T12:30:00Z", { id: 8, body: "I object." })]]) {
    const world = deployment({ settings: { [SETTING]: SINCE }, reviewed });
    await assert.rejects(switchFlag(clear, world.deps), /doesn't approve it|later review may object/);
    assert.deepEqual(world.held, { [SETTING]: SINCE });
  }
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
  assert.ok(world.calls.includes("reviews"));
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
