/**
 * The auto-merge sweep's own decisions (`.github/workflows/auto-merge-on-ready.yml`), run as the workflow runs them.
 *
 * The sweep holds `GH_ADMIN_TOKEN` and turns auto-merge on for every ready pull request into main that is not held, so
 * what counts as held is a control a person relies on (CLAUDE.md: "Skip a pull request Nora said to hold"). That rule
 * was rewritten twice in one evening — #272 ignored switch-offs by the sweep's own login, #276 found that the token
 * shares an account with people and agents and decided by the **label state at each switch-off** instead — and it had
 * no test either time. This is that test.
 *
 * It pins four things, one of them a non-decision: **a timeline read that fails must not read as "nobody held it"**.
 * The sweep's shape makes that true by having no `|| true` on the read, so a failure aborts the job under
 * `set -euo pipefail`; a later edit that adds one back would switch auto-merge on against a person's hold.
 *
 * The step's own shell is extracted and run with a stub `gh` on PATH, so this tests the workflow's text rather than a
 * copy of it. Every value here is obviously fake.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const WORKFLOW = ".github/workflows/auto-merge-on-ready.yml";

/** The sweep step's `run: |` block, dedented. */
function sweepScript() {
  const text = read(WORKFLOW);
  const at = text.indexOf("run: |");
  assert.notEqual(at, -1, "the sweep step must have a run block");
  const lines = text.slice(text.indexOf("\n", at) + 1).split("\n");
  const indent = lines[0].length - lines[0].trimStart().length;
  const body = [];
  for (const line of lines) {
    if (line.trim() !== "" && line.length - line.trimStart().length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

const HEAD = "0123456789abcdef0123456789abcdef01234567";

/** A stand-in `node` for the approval gate, which has its own tests: it answers yes only to the exact question. */
function stubGate(dir, approved) {
  const node = join(dir, "node");
  writeFileSync(node, `#!/usr/bin/env bash\n[[ "$*" == "scripts/approval-gate.mjs --allows "[79]" ${HEAD}" ]] && exit ${approved ? 0 : 1}\nexit 1\n`, "utf8");
  chmodSync(node, 0o755);
}

/** One timeline event as the sweep asks for it (`--jq '.[] | {event, label}'`). */
const event = (name, label = "") => JSON.stringify({ event: name, label });

/**
 * The sweep run with a stub `gh`, over one open pull request (#7: ready, unheld, auto-merge off).
 * `timeline` is the lines the timeline read answers, or "fails" for a read that errors.
 */
function sweep(timeline, { token = "fake-token", approved = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sweep-"));
  stubGate(dir, approved);
  const gh = join(dir, "gh");
  writeFileSync(
    gh,
    [
      "#!/usr/bin/env bash",
      'if [[ "$*" == *"/pulls?"* ]]; then',
      // The held-by-label loop asks first and finds nothing; then the ready list answers #7.
      '  if [[ "$*" == *"auto_merge != null"* ]]; then exit 0; fi',
      `  echo "7 ${HEAD}"; exit 0`,
      "fi",
      'if [[ "$*" == *"/timeline?"* ]]; then',
      '  if [ "$TIMELINE" = "fails" ]; then echo "gh: could not read the timeline" >&2; exit 1; fi',
      '  printf "%s" "$TIMELINE"; exit 0',
      "fi",
      'if [ "$1 $2" = "pr merge" ]; then echo "MERGE-CALLED $*"; exit 0; fi',
      'echo "unexpected gh $*" >&2; exit 1',
    ].join("\n"),
    "utf8",
  );
  chmodSync(gh, 0o755);
  const script = join(dir, "sweep.sh");
  writeFileSync(script, sweepScript(), "utf8");
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, GH_TOKEN: token, GITHUB_REPOSITORY: "owner/repo", TIMELINE: timeline };
  try {
    return { out: execFileSync("bash", [script], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }), failed: false };
  } catch (error) {
    return { out: `${error.stdout ?? ""}`, failed: true };
  }
}

test("a switch-off with no hold label on holds the pull request", () => {
  const { out, failed } = sweep(`${event("auto_merge_disabled")}\n`);
  assert.equal(failed, false);
  assert.match(out, /#7: auto-merge was switched off before; left alone\./);
  assert.doesNotMatch(out, /MERGE-CALLED/);
});

test("a switch-off made while a hold label was on does not count, so the sweep turns auto-merge on", () => {
  // #276: the sweep's own switch-off happens with the hold label on, and removing the label brings the PR back.
  const timeline = [event("labeled", "hold:billy:2026-12-05"), event("auto_merge_disabled"), event("unlabeled", "hold:billy:2026-12-05")].join("\n");
  const { out, failed } = sweep(`${timeline}\n`);
  assert.equal(failed, false);
  assert.match(out, /MERGE-CALLED pr merge 7 .*--auto --squash/);
  assert.match(out, /#7: auto-merge on/);
});

test("a label that is not a hold does not excuse a switch-off", () => {
  const timeline = [event("labeled", "documentation"), event("auto_merge_disabled")].join("\n");
  const { out } = sweep(`${timeline}\n`);
  assert.match(out, /left alone/);
  assert.doesNotMatch(out, /MERGE-CALLED/);
});

test("a timeline read that fails stops the sweep rather than counting as nobody holding it", () => {
  // The read carries no `|| true`, so the failure aborts the job: a pull request a person switched off is never
  // switched back on because an API call errored. Adding `|| true` back here would reverse that.
  const { out, failed } = sweep("fails");
  assert.equal(failed, true, "the sweep must not finish on a failed timeline read");
  assert.doesNotMatch(out, /MERGE-CALLED/, "and it must not have switched auto-merge on");
});

test("no token at all leaves auto-merge to the authors", () => {
  const { out, failed } = sweep("", { token: "" });
  assert.equal(failed, false);
  assert.match(out, /no GH_ADMIN_TOKEN; auto-merge left to authors/);
});

/**
 * Auto-merge that is on but never fires (context#306, tex#517): the sweep merges a clean pull request itself once
 * every required check has been green for 10+ minutes. This stub answers each `gh api` read from a JSON fixture and
 * applies the workflow's own `--jq` filter to it with real jq, so the selection (holds, forks, jewunetie) is tested
 * as written, not restated.
 */
function stallSweep({ pr = {}, mergeable = "clean", required = ["Fast repository guards", "required gate (ci)"], checks = [], approved = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "stall-"));
  stubGate(dir, approved);
  const head = HEAD;
  const pull = {
    number: 9,
    draft: false,
    auto_merge: { merge_method: "squash" },
    user: { login: "some-agent" },
    labels: [],
    head: { sha: head, repo: { full_name: "owner/repo" } },
    base: { repo: { full_name: "owner/repo" } },
    ...pr,
  };
  writeFileSync(join(dir, "pulls.json"), JSON.stringify([pull]));
  writeFileSync(join(dir, "pr.json"), JSON.stringify({ number: 9, mergeable_state: mergeable }));
  writeFileSync(join(dir, "branch.json"), JSON.stringify({ protection: { required_status_checks: { contexts: required } } }));
  writeFileSync(join(dir, "checks.json"), JSON.stringify({ check_runs: checks }));
  writeFileSync(join(dir, "timeline.json"), "[]");
  const gh = join(dir, "gh");
  writeFileSync(
    gh,
    [
      "#!/usr/bin/env bash",
      'if [ "$1 $2" = "pr merge" ]; then echo "MERGE-CALLED $*"; exit 0; fi',
      'method=GET; expr="."; path=""; shift',
      'while [ $# -gt 0 ]; do case "$1" in -X) method="$2"; shift 2;; --jq) expr="$2"; shift 2;; --paginate) shift;; -f) shift 2;; *) path="$1"; shift;; esac; done',
      `if [ "$method" = "PUT" ]; then echo "MERGE-PUT $path $*" >> "${dir}/merges"; exit 0; fi`,
      'case "$path" in',
      '  *"/pulls?"*) file=pulls.json;;',
      '  */timeline*) file=timeline.json;;',
      '  */branches/main) file=branch.json;;',
      '  */check-runs*) file=checks.json;;',
      '  */pulls/*) file=pr.json;;',
      '  *) echo "unexpected gh $path" >&2; exit 1;;',
      "esac",
      `jq -r "$expr" "${dir}/$file"`,
    ].join("\n"),
    "utf8",
  );
  chmodSync(gh, 0o755);
  const script = join(dir, "sweep.sh");
  writeFileSync(script, sweepScript(), "utf8");
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, GH_TOKEN: "fake-token", GITHUB_REPOSITORY: "owner/repo" };
  const merges = () => (existsSync(join(dir, "merges")) ? readFileSync(join(dir, "merges"), "utf8") : "");
  try {
    const out = execFileSync("bash", [script], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
    return { out: out + merges(), failed: false, head };
  } catch (error) {
    return { out: `${error.stdout ?? ""}${error.stderr ?? ""}${merges()}`, failed: true, head };
  }
}

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString().replace(/\.\d+Z$/, "Z");
const run = (name, { conclusion = "success", status = "completed", started = 20, done = 12 } = {}) => ({
  name,
  status,
  conclusion: status === "completed" ? conclusion : null,
  started_at: minutesAgo(started),
  completed_at: status === "completed" ? minutesAgo(done) : null,
});
const allGreen = (done = 12) => [run("Fast repository guards", { done }), run("required gate (ci)", { done }), run("Not required", { conclusion: "failure" })];

test("a clean pull request with auto-merge on and every required check green 10+ minutes is merged at its head", () => {
  const { out, failed, head } = stallSweep({ checks: allGreen() });
  assert.equal(failed, false, out);
  assert.match(out, /MERGE-PUT repos\/owner\/repo\/pulls\/9\/merge/);
  assert.match(out, new RegExp(`#9: auto-merge stalled .*merged at ${head.slice(0, 7)}`));
  assert.match(sweepScript(), /-f sha="\$sha"/, "the merge is pinned to the head that was checked");
});

test("required checks green for under 10 minutes are left to auto-merge", () => {
  const { out } = stallSweep({ checks: allGreen(4) });
  assert.match(out, /#9: auto-merge on, clean, green for under 10 minutes/);
  assert.doesNotMatch(out, /MERGE-PUT/);
});

test("a missing, running or red required check is never merged", () => {
  for (const checks of [
    [run("Fast repository guards")],
    [run("Fast repository guards"), run("required gate (ci)", { status: "in_progress" })],
    [run("Fast repository guards"), run("required gate (ci)", { conclusion: "failure" })],
    // An older green attempt does not cover a newer red one.
    [run("Fast repository guards"), run("required gate (ci)", { started: 30 }), run("required gate (ci)", { conclusion: "failure", started: 15 })],
  ]) {
    const { out } = stallSweep({ checks });
    assert.doesNotMatch(out, /MERGE-PUT/, JSON.stringify(checks));
  }
});

test("a newer green attempt covers an older red one", () => {
  const checks = [run("Fast repository guards"), run("required gate (ci)", { conclusion: "failure", started: 40, done: 35 }), run("required gate (ci)", { started: 20 })];
  assert.match(stallSweep({ checks }).out, /MERGE-PUT/);
});

test("a pull request that is not clean, held, from a fork or jewunetie's is not merged by the stall sweep", () => {
  for (const options of [
    { mergeable: "blocked" },
    { pr: { labels: [{ name: "hold:steve:2026-12-07" }] } },
    { pr: { head: { sha: "f".repeat(40), repo: { full_name: "someone/fork" } } } },
    { pr: { user: { login: "jewunetie" } } },
    { required: [] },
  ]) {
    const { out } = stallSweep({ ...options, checks: allGreen() });
    assert.doesNotMatch(out, /MERGE-PUT/, JSON.stringify(options));
  }
});

test("a pull request without its approvals never gets auto-merge, and never merges on an old green check", () => {
  const ready = sweep("", { approved: false });
  assert.equal(ready.failed, false, ready.out);
  assert.match(ready.out, /#7: left alone; its approvals are not in\./);
  assert.doesNotMatch(ready.out, /MERGE-CALLED/);
  const stalled = stallSweep({ checks: allGreen(), approved: false });
  assert.equal(stalled.failed, false, stalled.out);
  assert.match(stalled.out, /#9: not merged; its approvals are not in\./);
  assert.doesNotMatch(stalled.out, /MERGE-PUT/);
});

test("auto-merge is turned on for the commit that was approved, not a later one", () => {
  assert.match(sweep("").out, new RegExp(`MERGE-CALLED pr merge 7 .*--match-head-commit ${HEAD}`));
});

test("the sweep reads main's copy of the gate, and wakes when an approval has been read", () => {
  const text = read(WORKFLOW);
  assert.match(text, /uses: actions\/checkout@v5\n {8}with:\n {10}ref: main\n {10}persist-credentials: false\n/);
  assert.match(text, /workflows: \["Ready signal", "Approval recheck"\]/);
  assert.match(text, /workflow_run\.name == 'Approval recheck'/);
});

test("a wake-up that skips the job can't take the place of a sweep that is waiting", () => {
  const text = read(WORKFLOW);
  assert.doesNotMatch(text, /^concurrency:/m);
  assert.match(text, /^    concurrency:\n      group: auto-merge-on-ready\n      cancel-in-progress: false$/m);
});
