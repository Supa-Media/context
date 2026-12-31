// The mails when main's full run fails (scripts/red-main-mail.mjs, the two mail jobs of revert-red-main.yml).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AUDIENCE, drillSpell, main, MAX_SUSPECTS, NOTICE_URL, redSpell, send, WAIT_MS } from "./red-main-mail.mjs";

const sha = (c) => c.repeat(40);
const START = Date.parse("2026-12-25T06:00:00Z");
const run = (id, head_sha, conclusion, over = {}) => ({ id, head_sha, event: "push", head_branch: "main", status: "completed", conclusion, updated_at: new Date(START).toISOString(), path: ".github/workflows/full-checks.yml", ...over });
const commit = (id) => ({ sha: id, commit: { message: "A change (#1)" } });
const commits = ["e", "d", "c", "b", "a"].map((c) => commit(sha(c)));
const history = async (from) => commits.slice(commits.findIndex((c) => c.sha === from));
const GREEN = run(1, sha("a"), "success");
const RED = run(2, sha("c"), "failure");

/** GitHub and the gateway, faked. `runs` is read afresh on every call, so a test can turn main green while it waits. */
function world({ runs = [RED, GREEN], answers = [{ status: 200, body: { sent: 1 } }], env = {} } = {}) {
  const w = { runs, now: START + 60_000, slept: [], sent: [], tokens: [], logs: [], pages: [], reads: 0, faults: {} };
  w.env = { GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", NOTICE: "red", ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.test/?v=1", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "bearer", ...env };
  const reply = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
  w.request = async (url, init = {}) => {
    if (url.startsWith("https://token.test/")) {
      w.tokens.push(url);
      return reply({ value: `signed-${w.tokens.length}` });
    }
    if (url === NOTICE_URL) {
      w.sent.push({ auth: init.headers.Authorization, body: JSON.parse(init.body) });
      const { status, body } = answers[Math.min(w.sent.length, answers.length) - 1];
      return reply(body, status);
    }
    const path = new URL(url).pathname.replace("/repos/o/r", "");
    w.reads += 1;
    const fault = w.faults[w.reads];
    if (fault === "dropped") throw new TypeError("fetch failed");
    if (fault) return reply({ message: "bad" }, fault);
    if (path.startsWith("/actions/workflows/full-checks.yml/runs")) {
      const page = Number(new URL(url).searchParams.get("page") ?? 1);
      w.pages.push(page);
      return reply({ workflow_runs: w.runs.slice((page - 1) * 100, page * 100) });
    }
    if (path.startsWith("/actions/runs/")) return reply(w.runs.find((each) => String(each.id) === path.split("/")[3]) ?? {}, w.runs.some((each) => String(each.id) === path.split("/")[3]) ? 200 : 404);
    if (path === "/commits") return reply(await history(new URL(url).searchParams.get("sha")));
    return reply({}, 404);
  };
  w.options = { request: w.request, now: () => w.now, log: (line) => w.logs.push(line), sleep: async (ms) => { w.slept.push(ms); w.now += ms; w.whileAsleep?.(); } };
  w.go = () => main(w.env, w.options);
  return w;
}

test("a red main: the red run, the last green one and the merges between them, and nothing else", async () => {
  const w = world();
  assert.deepEqual(await w.go(), { sent: 1 });
  assert.deepEqual(w.sent, [{ auth: "Bearer signed-1", body: { kind: "red", run: "2", green: "1", suspects: [sha("b"), sha("c")] } }]);
  assert.match(w.tokens[0], new RegExp(`&audience=${AUDIENCE}$`));
  assert.deepEqual(w.slept, []);
});

test("a second red run names the first one again, so the gateway sends nothing twice", async () => {
  const spell = await redSpell([run(4, sha("e"), "failure"), run(3, sha("d"), "failure"), RED, GREEN], history);
  assert.equal(spell.run, "2");
  assert.deepEqual(spell.suspects, [sha("b"), sha("c")]);
});

test("a full run still going does not hold the mail back", async () => {
  assert.equal((await redSpell([run(3, sha("d"), null, { status: "in_progress" }), RED, GREEN], history)).run, "2");
});

test("main green again, or a run that did not fail: no mail", async () => {
  for (const runs of [[run(3, sha("d"), "success"), RED, GREEN], [run(3, sha("d"), "timed_out"), GREEN], [GREEN], []]) {
    const w = world({ runs });
    assert.deepEqual(await w.go(), { sent: 0 });
    assert.equal(w.sent.length, 0);
  }
});

test("a newer run that timed out by the first read does not hide the red one", async () => {
  const w = world({ runs: [run(3, sha("d"), "timed_out"), RED, GREEN] });
  assert.deepEqual(await w.go(), { sent: 1 });
  assert.equal(w.sent[0].body.run, "2");
});

test("no green run in reach, or too many merges to name: the run alone", async () => {
  assert.deepEqual(await redSpell([RED], history), { run: "2", green: null, suspects: [], failedAt: START });
  const many = Array.from({ length: MAX_SUSPECTS + 1 }, (_, i) => commit(i.toString(16).padStart(40, "0"))).concat(commit(sha("a")));
  const spell = await redSpell([run(2, many[0].sha, "failure"), GREEN], async () => many);
  assert.deepEqual([spell.run, spell.green, spell.suspects], ["2", "1", []]);
});

test("the reminder goes 30 minutes after the run failed, if main is still red", async () => {
  const w = world({ env: { NOTICE: "still-red" } });
  assert.deepEqual(await w.go(), { sent: 1 });
  assert.deepEqual(w.slept, [WAIT_MS - 60_000]);
  assert.equal(w.sent[0].body.kind, "still-red");
  assert.equal(w.sent[0].body.run, "2");
});

test("no reminder when main went green in the 30 minutes, even if another merge turned it red again", async () => {
  for (const later of [[run(3, sha("d"), "success"), RED, GREEN], [run(4, sha("e"), "failure"), run(3, sha("d"), "success"), RED, GREEN]]) {
    const w = world({ env: { NOTICE: "still-red" } });
    w.whileAsleep = () => (w.runs = later);
    assert.deepEqual(await w.go(), { sent: 0 });
    assert.equal(w.sent.length, 0);
  }
});

test("no green run in reach: a later red run keeps the first one's name, and the reminder still goes", async () => {
  const later = [run(4, sha("e"), "failure"), run(3, sha("d"), "failure"), RED];
  assert.equal((await redSpell(later, history)).run, "2");
  const w = world({ runs: [RED], env: { NOTICE: "still-red" } });
  w.whileAsleep = () => (w.runs = later);
  assert.deepEqual(await w.go(), { sent: 1 });
  assert.deepEqual(w.sent[0].body, { kind: "still-red", run: "2", green: null, suspects: [] });
});

test("an older run that ends in the 30 minutes changes what the reminder says, not whether it goes", async () => {
  // Run 3 went red while run 2, which is older, was still going.
  const newer = run(3, sha("d"), "failure");
  const going = [newer, run(2, sha("c"), null, { status: "in_progress" }), GREEN];
  const cleared = world({ runs: going, env: { NOTICE: "still-red" } });
  cleared.whileAsleep = () => (cleared.runs = [newer, run(2, sha("c"), "success"), GREEN]);
  await cleared.go();
  assert.deepEqual(cleared.sent[0].body, { kind: "still-red", run: "3", green: "2", suspects: [sha("d")] });
  // Red too: it is the first one, and the gateway sends its reminder once whichever run's job asks.
  const first = world({ runs: going, env: { NOTICE: "still-red" } });
  first.whileAsleep = () => (first.runs = [newer, RED, GREEN]);
  await first.go();
  assert.equal(first.sent[0].body.run, "2");
});

test("the reminder keeps its run when that one has left the list, and stops for a green run all the same", async () => {
  for (const [last, sent] of [["failure", 1], ["success", 0]]) {
    const w = world({ runs: [RED], env: { NOTICE: "still-red" } });
    w.whileAsleep = () => (w.runs = [run(4, sha("e"), "failure"), run(3, sha("d"), last)]);
    assert.deepEqual(await w.go(), { sent });
    assert.deepEqual(w.sent.map((each) => each.body.run), sent ? ["2"] : []);
  }
});

test("a run that timed out or was cancelled since does not make a red main green; a re-run that passed does", async () => {
  for (const [first, sent] of [[run(3, sha("d"), "timed_out"), 1], [run(3, sha("d"), "cancelled"), 1], [run(3, sha("d"), null, { status: "in_progress" }), 1]]) {
    const w = world({ env: { NOTICE: "still-red" } });
    w.whileAsleep = () => (w.runs = [first, RED, GREEN]);
    assert.deepEqual(await w.go(), { sent }, first.conclusion);
  }
  const again = world({ env: { NOTICE: "still-red" } });
  again.whileAsleep = () => (again.runs = [{ ...RED, conclusion: "success" }, GREEN]);
  assert.deepEqual(await again.go(), { sent: 0 });
});

test("older runs are read until a green one, so the first red run is found past the first hundred", async () => {
  const cancelled = Array.from({ length: 150 }, (_, i) => run(300 - i, sha("d"), "cancelled"));
  const w = world({ runs: [run(301, sha("e"), "failure"), ...cancelled, RED, GREEN] });
  assert.deepEqual(await w.go(), { sent: 1 });
  assert.deepEqual(w.sent[0].body, { kind: "red", run: "2", green: "1", suspects: [sha("b"), sha("c")] });
  assert.deepEqual(w.pages, [1, 2]);
  const near = world();
  await near.go();
  assert.deepEqual(near.pages, [1]);
});

test("one bad answer from GitHub, on any read, does not cost the notice", async () => {
  for (const fault of [502, "dropped"]) {
    for (const NOTICE of ["red", "still-red"]) {
      const clean = world({ env: { NOTICE } });
      await clean.go();
      assert.equal(clean.reads, NOTICE === "red" ? 2 : 4, "the runs and main's commits, and for the reminder both again");
      for (let read = 1; read <= clean.reads; read += 1) {
        const w = world({ env: { NOTICE } });
        w.faults = { [read]: fault };
        assert.deepEqual(await w.go(), { sent: 1 }, `${NOTICE}, read ${read}, ${fault}`);
        assert.deepEqual(w.sent[0].body, clean.sent[0].body);
      }
    }
  }
});

test("GitHub down for good fails the job after five tries, after the wait too; a refusal fails at once", async () => {
  const down = world({ env: { NOTICE: "still-red" } });
  down.faults = Object.fromEntries([3, 4, 5, 6, 7].map((read) => [read, 502]));
  await assert.rejects(down.go(), /HTTP 502/);
  assert.equal(down.reads, 7);
  assert.equal(down.sent.length, 0);
  const refusal = world();
  refusal.faults = { 1: 404 };
  await assert.rejects(refusal.go(), /HTTP 404/);
  assert.equal(refusal.reads, 1);
});

test("a busy gateway is tried again, each time with a new run token; a refusal is not", async () => {
  const busy = world({ answers: [{ status: 503, body: { error: "later" } }, { status: 200, body: { sent: 1 } }] });
  assert.deepEqual(await busy.go(), { sent: 1 });
  assert.deepEqual(busy.sent.map((each) => each.auth), ["Bearer signed-1", "Bearer signed-2"]);
  const refused = world({ answers: [{ status: 401, body: { error: "expired" } }] });
  await assert.rejects(refused.go(), /refused the notice \(HTTP 401: expired\)/);
  assert.equal(refused.sent.length, 1);
  const away = world({ answers: [{ status: 503, body: {} }] });
  await assert.rejects(send(away.env, {}, away.options), /not sent after 5 tries/);
  const index = readFileSync(new URL("../apps/mcp/src/workspaceStore/redMainIndex.js", import.meta.url), "utf8");
  const claim = Number(/CLAIM_MS = (\d+) \* 60_000/.exec(index)[1]) * 60_000;
  assert.ok(away.slept.reduce((sum, ms) => sum + ms, 0) > claim, "the last try comes after a dead one's claim has ended");
});

test("a drill names a failed full run on a branch, and nothing about main", async () => {
  const branch = run(9, sha("f"), "failure", { event: "workflow_dispatch", head_branch: "x/broken" });
  const w = world({ runs: [branch], env: { DRILL: "9" } });
  assert.deepEqual(await w.go(), { sent: 1 });
  assert.deepEqual(w.sent[0].body, { kind: "drill-red", run: "9", green: null, suspects: [sha("f")] });
  const late = world({ runs: [branch], env: { DRILL: "9", NOTICE: "still-red" } });
  await late.go();
  assert.equal(late.sent[0].body.kind, "drill-still-red");
  assert.deepEqual(late.slept, [WAIT_MS - 60_000]);
  const get = (value) => async () => value;
  assert.equal(await drillSpell(get({ ...branch, conclusion: "success" }), "9"), null);
  await assert.rejects(drillSpell(get({ ...branch, head_branch: "main" }), "9"), /never main/);
  await assert.rejects(drillSpell(get({ ...branch, path: ".github/workflows/ci.yml" }), "9"), /not a full-checks/);
  await assert.rejects(drillSpell(get(branch), "9/../8"), /one run id/);
});

// ---- The workflow's shape: Torvalds's first condition.

const text = readFileSync(new URL("../.github/workflows/revert-red-main.yml", import.meta.url), "utf8");
const jobs = Object.fromEntries(text.slice(text.indexOf("\njobs:\n") + 7).split(/\n(?= {2}[a-z-]+:\n)/).map((block) => [/^\s*([a-z-]+):/.exec(block)[1], block]));

test("each mail job holds only contents: read and id-token: write, no secret, and runs main's code", () => {
  assert.deepEqual(Object.keys(jobs), ["revert", "mail", "mail-if-still-red"]);
  for (const name of ["mail", "mail-if-still-red"]) {
    const job = jobs[name];
    assert.match(job, /\n {4}permissions:\n {6}contents: read\n {6}id-token: write\n {4}steps:/);
    assert.doesNotMatch(job, /secrets\.|secrets:|GH_ADMIN_TOKEN|environment:/);
    assert.match(job, /if: \$\{\{ github\.ref == 'refs\/heads\/main' && /);
    assert.match(job, /ref: main\n/);
    assert.match(job, /persist-credentials: false/);
    assert.match(job, /head_branch == 'main'/);
    assert.match(job, /head_repository\.full_name == github\.repository/);
    assert.doesNotMatch(job, /concurrency:/, "a waiting mail never cancels or queues another");
  }
  assert.ok(Number(/timeout-minutes: (\d+)/.exec(jobs["mail-if-still-red"])[1]) * 60_000 > WAIT_MS + 62 * 60_000);
});

test("the revert job gets no id-token, does nothing in a drill, and is not held back by the 30-minute wait", () => {
  assert.doesNotMatch(jobs.revert, /id-token/);
  assert.doesNotMatch(jobs.revert, /\n {4}permissions:/);
  assert.match(text.slice(0, text.indexOf("\njobs:\n")), /\npermissions:\n {2}contents: read\n$/);
  assert.match(jobs.revert, /workflow_dispatch' && inputs\.drill == ''/);
  assert.doesNotMatch(text.slice(0, text.indexOf("\njobs:\n")), /^concurrency:/m);
  assert.match(jobs.revert, /\n {4}concurrency:\n/);
});

test("the gateway expects this workflow and this audience", () => {
  const door = readFileSync(new URL("../apps/mcp/src/redMain/door.js", import.meta.url), "utf8");
  assert.ok(door.includes(`RED_MAIN_AUDIENCE = "${AUDIENCE}"`));
  assert.ok(door.includes(`RED_MAIN_PATH = "${new URL(NOTICE_URL).pathname}"`));
  assert.ok(door.includes(".github/workflows/revert-red-main.yml@refs/heads/main`"));
});
