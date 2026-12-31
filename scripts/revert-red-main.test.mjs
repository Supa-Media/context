// A red main comes out fast (scripts/revert-red-main.mjs, .github/workflows/revert-red-main.yml).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { analyse, branchFor, RATE_LIMIT_WAIT_MS, gitRunner, isRevertSubject, main, prFromSubject, readTarget, revertText, runsByCommit, summary } from "./revert-red-main.mjs";

const sha = (c) => c.repeat(40);
const run = (head_sha, conclusion, over = {}) => ({ id: Math.random(), head_sha, event: "push", head_branch: "main", status: "completed", conclusion, ...over });
const commit = (c, subject = `Change ${c} (#${c.charCodeAt(0)})`) => ({ sha: sha(c), commit: { message: `${subject}\n\nbody` }, parents: [{ sha: sha("0") }] });
// main, newest first: e d c b a; a was green.
const main5 = ["e", "d", "c", "b", "a"].map((c) => commit(c));
const history = async (from) => main5.slice(main5.findIndex((c) => c.sha === from));

test("one merge between the last green run and the first red one: open its revert", async () => {
  const plan = await analyse([run(sha("b"), "failure"), run(sha("a"), "success")], history);
  assert.equal(plan.action, "open");
  assert.equal(plan.commit.sha, sha("b"));
  assert.equal(plan.green, sha("a"));
});

test("later red runs on an already red main do not widen the suspects", async () => {
  // a green, b red, c and d merged while red (d's run covered both), e red.
  const runs = [run(sha("e"), "failure"), run(sha("d"), "failure"), run(sha("b"), "failure"), run(sha("a"), "success")];
  const plan = await analyse(runs, history);
  assert.equal(plan.action, "open");
  assert.equal(plan.commit.sha, sha("b"));
});

test("several merges in the first red run: open nothing, list them oldest first", async () => {
  const plan = await analyse([run(sha("d"), "failure"), run(sha("a"), "success")], history);
  assert.equal(plan.action, "report");
  assert.deepEqual(plan.suspects.map((c) => c.sha), [sha("b"), sha("c"), sha("d")]);
  const text = summary({ ...plan, repo: "o/r" });
  assert.match(text, /\(3\), oldest first:\n\n- bbbbbbb Change b/);
  assert.match(text, /gh workflow run revert-red-main\.yml --repo o\/r --ref main -f target=b{40}/);
});

test("a full run still going decides; nothing is opened before it ends", async () => {
  for (const status of ["queued", "in_progress", "waiting", "pending"]) {
    const plan = await analyse([run(sha("c"), null, { status }), run(sha("b"), "failure"), run(sha("a"), "success")], history);
    assert.equal(plan.action, "wait");
  }
});

test("main green again, or a latest run that did not fail, opens nothing", async () => {
  assert.equal((await analyse([run(sha("c"), "success"), run(sha("b"), "failure")], history)).action, "none");
  assert.equal((await analyse([run(sha("c"), "timed_out"), run(sha("a"), "success")], history)).action, "none");
  assert.equal((await analyse([], history)).action, "none");
});

test("a cancelled run was replaced and says nothing; a run on a branch or by hand is not main's", async () => {
  const runs = [run(sha("e"), "cancelled"), run(sha("d"), "success", { event: "workflow_dispatch" }), run(sha("c"), "success", { head_branch: "x" }), run(sha("b"), "failure"), run(sha("a"), "success")];
  const plan = await analyse(runs, history);
  assert.equal(plan.action, "open");
  assert.equal(plan.commit.sha, sha("b"));
  assert.equal(runsByCommit(runs).has(sha("e")), false);
});

test("a re-run that failed outranks the older pass of the same commit (runs come newest first)", () => {
  const map = runsByCommit([run(sha("a"), "failure"), run(sha("a"), "success")]);
  assert.equal(map.get(sha("a")).conclusion, "failure");
});

test("no green run in reach: open nothing, say so", async () => {
  const plan = await analyse([run(sha("c"), "failure")], history);
  assert.equal(plan.action, "report");
  assert.match(plan.reason, /no green full run/);
});

test("targets, subjects and branch names", () => {
  assert.deepEqual(readTarget(""), {});
  assert.deepEqual(readTarget("#1873"), { pr: 1873 });
  assert.deepEqual(readTarget("1873"), { pr: 1873 });
  assert.deepEqual(readTarget("ABCDEF1"), { sha: "abcdef1" });
  assert.ok(readTarget("main; rm -rf /").problem);
  assert.ok(readTarget("abc").problem);
  assert.equal(prFromSubject("Fix the thing (#1802)\n\nbody"), 1802);
  assert.equal(prFromSubject("Fix (#1802) and more"), 0);
  assert.ok(isRevertSubject('Revert "Fix the thing (#1802)" (#1803)'));
  assert.ok(!isRevertSubject("Reverting nothing: rename"));
  assert.equal(branchFor(sha("a")), "revert-main-aaaaaaaaaaaa");
});

test("the revert's description carries every line the merge check reads", () => {
  const { title, body } = revertText({ pr: 42, title: 'Say "hi" (SUPA-9)', body: "Follows: none\nProject: SUPA-9\nUI guide: 3-components\nSize: M (7)", sha: sha("b"), why: "Because." });
  assert.equal(title, `Revert "Say 'hi' (SUPA-9)"`);
  assert.match(body, /^Reverts #42$/m);
  assert.match(body, /^Follows: #42 \(incomplete\)$/m);
  assert.match(body, /^Project: SUPA-9$/m);
  assert.match(body, /^UI guide: 3-components$/m);
  assert.match(body, /^Size: L$/m);
  assert.doesNotMatch(body, /Size: M/);
  assert.match(revertText({ pr: 1, title: "t", body: "", sha: sha("b"), why: "" }).body, /^Project: none \(.{10,}\)$/m);
});

// The API, faked: answers by method and path; records what was asked.
function fakeGitHub({ runs = [], commits = main5, pulls = {}, fromBranch = [], open = [] } = {}) {
  const asked = [];
  const request = async (url, init = {}) => {
    const path = new URL(url).pathname.replace(/^\/repos\/o\/r/, "");
    const query = new URL(url).searchParams;
    const method = init.method ?? "GET";
    asked.push(`${method} ${path}${query.get("head") ? `?head=${query.get("head")}` : ""}`);
    const reply = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
    if (method === "POST" && path === "/pulls") return reply({ number: 900, html_url: "https://github.com/o/r/pull/900", sent: JSON.parse(init.body) });
    if (method === "POST") return reply({});
    if (path.startsWith("/actions/workflows/full-checks.yml/runs")) return reply({ workflow_runs: runs });
    if (path === "/commits") return reply(commits.slice(commits.findIndex((c) => c.sha === query.get("sha"))));
    if (path.startsWith("/commits/") && path.endsWith("/pulls")) return reply([]);
    if (path.startsWith("/commits/")) return reply(commits.find((c) => c.sha.startsWith(path.split("/")[2])) ?? {});
    if (path.startsWith("/compare/")) return reply({ status: "ahead" });
    if (path === "/pulls" && query.get("head")) return reply(fromBranch);
    if (path === "/pulls") return reply(open);
    if (path.startsWith("/pulls/")) return reply(pulls[path.split("/")[2]] ?? {});
    return reply({}, 404);
  };
  return { asked, request };
}

function fakeGit({ conflict = false } = {}) {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(" "));
    if (conflict && args[0] === "revert" && args[1] === "--no-edit") throw new Error("conflict");
    return "";
  };
  return { calls, git };
}

const env = { GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t" };
const pr98 = { 98: { number: 98, title: "Change b", body: "Project: SUPA-3", merged_at: "x", base: { ref: "main" }, merge_commit_sha: sha("b") } };

test("a refused hotfix label is logged, and the revert is still returned", async () => {
  const gh = fakeGitHub({ runs: [run(sha("b"), "failure"), run(sha("a"), "success")], pulls: pr98 });
  const request = async (url, init = {}) => {
    if (!new URL(url).pathname.endsWith("/issues/900/labels")) return gh.request(url, init);
    const body = { message: "Resource not accessible by integration" };
    return { ok: false, status: 403, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) };
  };
  const logged = [];
  const result = await main(env, { request, git: fakeGit().git, log: (line) => logged.push(line) });
  assert.equal(result.url, "https://github.com/o/r/pull/900");
  assert.deepEqual(logged, [
    "::warning::revert-red-main: opened #900 without the hotfix label: GitHub POST /issues/900/labels failed (HTTP 403): Resource not accessible by integration",
  ]);
});

test("a red main with one suspect: a draft revert on its own branch, never main", async () => {
  const gh = fakeGitHub({ runs: [run(sha("b"), "failure"), run(sha("a"), "success")], pulls: pr98 });
  const { calls, git } = fakeGit();
  const result = await main(env, { request: gh.request, git, log: () => {} });
  assert.equal(result.url, "https://github.com/o/r/pull/900");
  assert.ok(calls.includes(`revert --no-edit ${sha("b")}`));
  const push = calls.find((call) => call.startsWith("push"));
  assert.equal(push, `push --quiet --force origin HEAD:refs/heads/revert-main-bbbbbbbbbbbb`);
  assert.ok(!calls.some((call) => call.startsWith("push") && /:(?:refs\/heads\/)?main$/.test(call)));
  assert.ok(!gh.asked.some((line) => /\/merge$/.test(line)), "it never merges");
  assert.ok(gh.asked.includes("POST /pulls"));
  assert.match(result.text, /Opened https:\/\/github\.com\/o\/r\/pull\/900, as a draft/);
});

test("the opened pull request is a draft into main from the revert branch", async () => {
  let sent;
  const gh = fakeGitHub({ runs: [run(sha("b"), "failure"), run(sha("a"), "success")], pulls: pr98 });
  const request = async (url, init = {}) => {
    if (init.method === "POST" && new URL(url).pathname.endsWith("/pulls")) sent = JSON.parse(init.body);
    return gh.request(url, init);
  };
  await main(env, { request, git: fakeGit().git, log: () => {} });
  assert.equal(sent.draft, true);
  assert.equal(sent.base, "main");
  assert.equal(sent.head, "revert-main-bbbbbbbbbbbb");
  assert.match(sent.body, /^Reverts #98$/m);
  assert.match(sent.body, /^Project: SUPA-3$/m);
});

test("no duplicate: a pull request from the branch, or an open one reverting the same, stops it", async () => {
  for (const over of [{ fromBranch: [{ number: 5, state: "closed", merged_at: "x" }] }, { open: [{ number: 6, body: "Reverts #98\n" }] }]) {
    const gh = fakeGitHub({ runs: [run(sha("b"), "failure"), run(sha("a"), "success")], pulls: pr98, ...over });
    const { calls, git } = fakeGit();
    const result = await main(env, { request: gh.request, git, log: () => {} });
    assert.equal(result.url, undefined);
    assert.equal(calls.length, 0);
    assert.ok(!gh.asked.includes("POST /pulls"));
    assert.match(result.text, /already/);
  }
});

test("a revert that conflicts, or a merge that is itself a revert, opens nothing", async () => {
  const gh = fakeGitHub({ runs: [run(sha("b"), "failure"), run(sha("a"), "success")], pulls: pr98 });
  const { calls, git } = fakeGit({ conflict: true });
  const result = await main(env, { request: gh.request, git, log: () => {} });
  assert.match(result.text, /does not revert cleanly/);
  assert.ok(calls.includes("revert --abort"));
  assert.ok(!calls.some((call) => call.startsWith("push")));

  const reverted = [commit("e"), commit("d"), commit("c"), commit("b", 'Revert "x" (#97) (#98)'), commit("a")];
  const gh2 = fakeGitHub({ runs: [run(sha("b"), "failure"), run(sha("a"), "success")], commits: reverted, pulls: pr98 });
  const second = await main(env, { request: gh2.request, git: fakeGit().git, log: () => {} });
  assert.match(second.text, /itself a revert/);
});

test("by hand with a target: that merge, checked to be on main", async () => {
  const gh = fakeGitHub({ pulls: pr98 });
  const result = await main({ ...env, TARGET: "#98" }, { request: gh.request, git: fakeGit().git, log: () => {} });
  assert.equal(result.number, 900);
  assert.ok(gh.asked.some((line) => line.startsWith("GET /compare/")));
  await assert.rejects(main({ ...env, TARGET: "#5" }, { request: fakeGitHub().request, git: fakeGit().git }), /was not merged into main/);
  await assert.rejects(main({ ...env, TARGET: "x y" }, { request: fakeGitHub().request, git: fakeGit().git }), /neither/);
});

test("no token: nothing is read or opened, and the run says why", async () => {
  const result = await main({ GITHUB_REPOSITORY: "o/r", GH_TOKEN: "" }, { request: () => assert.fail("no call"), git: () => assert.fail("no git"), log: () => {} });
  assert.match(result.text, /no GH_ADMIN_TOKEN/i);
});

// A clock that moves only when the script sleeps, and GitHub refusing the first `times` calls.
function refusing(gh, { times, status = 403, message, headers = {} }) {
  let clock = 1_800_000_000_000;
  const slept = [];
  let left = times;
  const request = async (url, init) => {
    if (left-- <= 0) return gh.request(url, init);
    const body = JSON.stringify({ message });
    return { ok: false, status, headers: new Headers(typeof headers === "function" ? headers(clock) : headers), json: async () => JSON.parse(body), text: async () => body };
  };
  return { slept, options: { request, git: fakeGit().git, log: () => {}, now: () => clock, sleep: async (ms) => { slept.push(ms); clock += ms; } } };
}
const LIMIT = "API rate limit exceeded for user ID 1.";
const redMain = () => fakeGitHub({ runs: [run(sha("b"), "failure"), run(sha("a"), "success")], pulls: { 98: { title: "Change b", body: "Project: SUPA-1" } } });

test("GitHub's hourly limit is waited out, and the revert is still opened (2026-12-24, 11:34 PM ET)", async () => {
  const reset = (clock) => ({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(clock / 1000 + 1800) });
  const { slept, options } = refusing(redMain(), { times: 1, message: LIMIT, headers: reset });
  const result = await main(env, options);
  assert.equal(result.url, "https://github.com/o/r/pull/900");
  assert.deepEqual(slept, [1_801_000]);
});

test("main green again by the time the revert is ready, after a wait say: nothing is pushed or opened", async () => {
  const runs = [run(sha("b"), "failure"), run(sha("a"), "success")];
  const hub = fakeGitHub({ runs, pulls: { 98: { title: "Change b", body: "Project: SUPA-1" } } });
  const { calls, git } = fakeGit();
  // Main turns green after the merge to revert was picked: its pull request is read just before the revert is made.
  const request = async (url, init) => {
    if (url.endsWith("/pulls/98")) runs.unshift(run(sha("c"), "success"));
    return hub.request(url, init);
  };
  const result = await main(env, { request, git, log: () => {} });
  assert.equal(result.url, undefined);
  assert.match(result.text, /main changed while this ran: main's latest full run passed/);
  assert.ok(!calls.some((call) => call.startsWith("push")));
  assert.ok(!hub.asked.some((asked) => asked.startsWith("POST")));
});

test("a limit that never lifts ends the run by its deadline, in GitHub's words", async () => {
  const { slept, options } = refusing(redMain(), { times: Infinity, message: LIMIT });
  await assert.rejects(main(env, options), /full-checks\.yml\/runs failed \(HTTP 403\): API rate limit exceeded/);
  assert.equal(slept.reduce((sum, ms) => sum + ms, 0), RATE_LIMIT_WAIT_MS);
});

test("a 403 that is not the limit, a missing permission say, fails at once and names itself", async () => {
  const { slept, options } = refusing(redMain(), { times: Infinity, message: "Resource not accessible by\n::personal access token" });
  await assert.rejects(main(env, options), /\(HTTP 403\): Resource not accessible by ::personal access token$/);
  assert.deepEqual(slept, []);
});

test("the job outlasts the wait, and a wait does not hold up a revert asked for by hand", () => {
  const text = readFileSync(new URL("../.github/workflows/revert-red-main.yml", import.meta.url), "utf8");
  assert.ok(Number(/timeout-minutes: (\d+)/.exec(text)[1]) * 60_000 >= RATE_LIMIT_WAIT_MS + 5 * 60_000);
  assert.match(text, /group: revert-red-main-\$\{\{ inputs\.target \|\| 'auto' \}\}\n/);
});

test("git gets the token in its environment only, never in its arguments", () => {
  let seen;
  const git = gitRunner({ GH_TOKEN: "secret-token" }, (file, args, options) => {
    seen = { file, args, options };
    return "";
  });
  git(["push", "origin", "HEAD:refs/heads/x"]);
  assert.ok(!seen.args.join(" ").includes("secret-token"));
  assert.ok(!seen.args.join(" ").includes(Buffer.from("x-access-token:secret-token").toString("base64")));
  assert.match(seen.options.env.GIT_CONFIG_VALUE_0, /^AUTHORIZATION: basic /);
  assert.equal(seen.options.env.GIT_CONFIG_KEY_0, "http.https://github.com/.extraheader");
});

test("the workflow runs main's copy after a failed full run on main, holds the key only there, and can't push main", () => {
  const text = readFileSync(new URL("../.github/workflows/revert-red-main.yml", import.meta.url), "utf8");
  assert.match(text, /workflow_run:\n    workflows: \["Full checks"\]\n    types: \[completed\]/);
  assert.doesNotMatch(text, /^\s+pull_request/m);
  assert.match(text, /github\.event\.workflow_run\.conclusion == 'failure'/);
  assert.match(text, /github\.event\.workflow_run\.head_branch == 'main'/);
  assert.match(text, /github\.event\.workflow_run\.event == 'push'/);
  assert.match(text, /github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /persist-credentials: false/);
  assert.match(text, /ref: main\n/);
  assert.match(text, /GH_TOKEN: \$\{\{ secrets\.GH_ADMIN_TOKEN \}\}/);
  assert.match(text, /run: node scripts\/revert-red-main\.mjs\n/);
  assert.match(text, /cancel-in-progress: false/);
});
