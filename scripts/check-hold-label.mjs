#!/usr/bin/env node
/**
 * Merge check fails while a pull request carries a hold label.
 *
 * Held means a label starting with `hold`, the same rule the auto-merge sweep
 * uses (`.github/workflows/auto-merge-on-ready.yml`: `startswith("hold")`,
 * written `hold:<bot>:<YYYY-MM-DD>`, or a bare `hold`). The match is
 * case-sensitive, as the sweep's is.
 *
 * The labels are read live from the API, never from the event payload, which
 * carries the labels as they were when the event fired. merge-check.yml runs
 * this right after checkout, before dependencies are installed, so a held pull
 * request fails fast.
 *
 * On `merge_group` the event carries no pull request. The queue branch names
 * the pull request the group was built for
 * (`gh-readonly-queue/<base>/pr-<n>-<sha>`), and that sha is the commit the
 * group was built on: main, or the head of the group ahead of it. A group
 * lands its own pull request and every one ahead of it, so each pull request
 * whose commits sit between main and the group's head is read too, found
 * through the commits associated with each pull request
 * (`GET /repos/{repo}/commits/{sha}/pulls`).
 *
 * A pull request or its labels that cannot be read fails the check: an unread
 * hold is not "no hold".
 *
 *   node scripts/check-hold-label.mjs --self-test
 *   GH_TOKEN= GITHUB_REPOSITORY= EVENT_NAME= PR= MERGE_GROUP_REF= MERGE_GROUP_HEAD_SHA= node scripts/check-hold-label.mjs
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { mergeGroupPr } from "./merge-group.mjs";

/** The sweep's rule: a label whose name starts with `hold`. */
export function isHoldLabel(name) {
  return String(name ?? "").startsWith("hold");
}

/** The commit a merge group's branch was built on, from its name, or "". */
export function mergeGroupBase(ref) {
  const match = /^(?:refs\/heads\/)?gh-readonly-queue\/.+\/pr-[1-9][0-9]*-([0-9a-f]{7,64})$/.exec(String(ref ?? "").trim());
  return match ? match[1] : "";
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function api(ghRun, path) {
  return JSON.parse(ghRun(["api", path]) || "null");
}

/** The live label names on a pull request, every page. */
export function liveLabels(repo, pr, ghRun = gh) {
  const pages = JSON.parse(ghRun(["api", "--paginate", "--slurp", `repos/${repo}/issues/${pr}/labels?per_page=100`]) || "[]");
  return pages.flat().map((label) => String(label?.name ?? ""));
}

/** Pull request numbers GitHub associates with a commit. */
function pullsForCommit(repo, sha, ghRun) {
  const pulls = api(ghRun, `repos/${repo}/commits/${sha}/pulls?per_page=100`);
  return Array.isArray(pulls) ? pulls.map((pull) => String(pull.number)) : [];
}

/**
 * The pull requests a merge group lands: the one its branch names, and the
 * ones ahead of it, whose commits lie between main and the group's head.
 */
export function mergeGroupPulls({ repo, ref, headSha, ghRun = gh }) {
  const own = mergeGroupPr(ref);
  if (!own) throw new Error(`"${ref}" is not a merge group branch, so its pull request cannot be found.`);
  const found = new Set([own]);
  const base = mergeGroupBase(ref);
  if (!headSha) throw new Error("the merge group's head commit is not named, so the pull requests it lands cannot be found.");
  let sha = headSha;
  let reachedBase = false;
  for (let steps = 0; sha && steps < 250; steps += 1) {
    for (const pr of pullsForCommit(repo, sha, ghRun)) found.add(pr);
    if (sha === base || sha.startsWith(base)) {
      reachedBase = true;
      break;
    }
    const commit = api(ghRun, `repos/${repo}/commits/${sha}`);
    const parents = Array.isArray(commit?.parents) ? commit.parents : [];
    // The first parent follows the queue branch back toward main; the second
    // parent of a merge commit is the pull request's own head.
    if (parents.length > 1) for (const pr of pullsForCommit(repo, parents[1].sha, ghRun)) found.add(pr);
    sha = parents[0]?.sha ?? "";
  }
  // Past the commit the group was built on lies main, whose merged pull
  // requests this group does not land. Not reaching it means the walk was cut
  // short, and a pull request ahead could be unread.
  if (!reachedBase) throw new Error(`the merge group's history did not reach ${base}, the commit it was built on.`);
  return [...found];
}

/**
 * The verdict: { ok, lines }. `event` is pull_request or merge_group.
 */
export function checkHolds({ event, repo, pr, mergeGroupRef, headSha, ghRun = gh }) {
  let pulls;
  if (event === "merge_group" || (!pr && mergeGroupRef)) {
    pulls = mergeGroupPulls({ repo, ref: mergeGroupRef, headSha, ghRun });
  } else if (pr) {
    pulls = [String(pr)];
  } else {
    throw new Error("no pull request and no merge group to read labels for.");
  }
  const held = [];
  const lines = [];
  for (const number of pulls) {
    const labels = liveLabels(repo, number, ghRun);
    const holds = labels.filter(isHoldLabel);
    if (holds.length > 0) held.push(`#${number} has ${holds.map((name) => `"${name}"`).join(", ")}`);
    else lines.push(`#${number} has no hold label.`);
  }
  if (held.length > 0) {
    return { ok: false, lines: [`Merge check fails while a hold label is on: ${held.join("; ")}. Remove the label to run it again.`] };
  }
  return { ok: true, lines };
}

function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) {
    console.error("::error::check-hold-label: GITHUB_REPOSITORY is not set, so the pull request's labels cannot be read.");
    process.exit(1);
  }
  try {
    const verdict = checkHolds({
      event: process.env.EVENT_NAME || process.env.GITHUB_EVENT_NAME || "",
      repo,
      pr: process.env.PR || process.env.PR_NUMBER || "",
      mergeGroupRef: process.env.MERGE_GROUP_REF || "",
      headSha: process.env.MERGE_GROUP_HEAD_SHA || process.env.GITHUB_SHA || "",
    });
    for (const line of verdict.lines) console.log(verdict.ok ? line : `::error::check-hold-label: ${line}`);
    process.exit(verdict.ok ? 0 : 1);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.error(`::error::check-hold-label: could not read the live labels: ${message}`);
    process.exit(1);
  }
}

function selfTest() {
  const queue = (pr, base) => `refs/heads/gh-readonly-queue/main/pr-${pr}-${base}`;
  const main = "a".repeat(40);
  const groupA = "b".repeat(40);
  const groupB = "c".repeat(40);
  const prHead = "d".repeat(40);
  // A fake GitHub: labels by pull request, commits by sha, pulls by commit.
  const fake = ({ labels, commits = {}, pulls = {} }) => (args) => {
    const path = args[args.length - 1];
    let m = /issues\/(\d+)\/labels/.exec(path);
    if (m) {
      if (!(m[1] in labels)) throw new Error(`no such pull request ${m[1]}`);
      return JSON.stringify([labels[m[1]].map((name) => ({ name }))]);
    }
    m = /commits\/([0-9a-f]+)\/pulls/.exec(path);
    if (m) return JSON.stringify((pulls[m[1]] ?? []).map((number) => ({ number })));
    m = /commits\/([0-9a-f]+)$/.exec(path);
    if (m) {
      if (!(m[1] in commits)) throw new Error(`no such commit ${m[1]}`);
      return JSON.stringify({ sha: m[1], parents: commits[m[1]].map((sha) => ({ sha })) });
    }
    throw new Error(`unexpected ${path}`);
  };
  const verdict = (input) => {
    try {
      return checkHolds(input);
    } catch (error) {
      return { ok: false, threw: true, lines: [String(error.message)] };
    }
  };
  const single = { commits: { [groupA]: [main], [main]: [] }, pulls: { [groupA]: [41] } };
  // Group B is built on group A's head and merges #42 with a merge commit.
  const stacked = { commits: { [groupB]: [groupA, prHead], [groupA]: [main], [prHead]: [main], [main]: [] }, pulls: { [groupB]: [42], [groupA]: [41], [prHead]: [42] } };

  const cases = [
    ["a bare hold is a hold", isHoldLabel("hold")],
    ["hold:<bot>:<date> is a hold", isHoldLabel("hold:torvalds:2026-12-25")],
    ["Hold with a capital is not, as for the sweep", !isHoldLabel("Hold")],
    ["another label is not a hold", !isHoldLabel("hotfix")],
    ["a merge group branch names the commit it was built on", mergeGroupBase(queue(7, main)) === main],
    ["an ordinary branch names no such commit", mergeGroupBase("refs/heads/main") === ""],

    ["pull_request: a live hold label fails", verdict({ event: "pull_request", repo: "o/r", pr: "5", ghRun: fake({ labels: { 5: ["bug", "hold:torvalds:2026-12-25"] } }) }).ok === false],
    ["pull_request: a bare hold label fails", verdict({ event: "pull_request", repo: "o/r", pr: "5", ghRun: fake({ labels: { 5: ["hold"] } }) }).ok === false],
    ["pull_request: no hold label passes", verdict({ event: "pull_request", repo: "o/r", pr: "5", ghRun: fake({ labels: { 5: ["bug", "hotfix"] } }) }).ok === true],
    ["pull_request: no labels at all passes", verdict({ event: "pull_request", repo: "o/r", pr: "5", ghRun: fake({ labels: { 5: [] } }) }).ok === true],
    ["pull_request: labels that cannot be read fail", verdict({ event: "pull_request", repo: "o/r", pr: "5", ghRun: fake({ labels: {} }) }).threw === true],

    ["merge_group: the group's pull request has a live hold label, fails", verdict({ event: "merge_group", repo: "o/r", mergeGroupRef: queue(41, main), headSha: groupA, ghRun: fake({ labels: { 41: ["hold:billy:2026-12-05"] }, ...single }) }).ok === false],
    ["merge_group: the group's pull request has no hold label, passes", verdict({ event: "merge_group", repo: "o/r", mergeGroupRef: queue(41, main), headSha: groupA, ghRun: fake({ labels: { 41: ["trivial"] }, ...single }) }).ok === true],
    ["merge_group: a pull request ahead in the group has a live hold label, fails", verdict({ event: "merge_group", repo: "o/r", mergeGroupRef: queue(42, groupA), headSha: groupB, ghRun: fake({ labels: { 41: ["hold"], 42: [] }, ...stacked }) }).ok === false],
    ["merge_group: neither the group's pull request nor the one ahead has a hold, passes", verdict({ event: "merge_group", repo: "o/r", mergeGroupRef: queue(42, groupA), headSha: groupB, ghRun: fake({ labels: { 41: [], 42: ["bug"] }, ...stacked }) }).ok === true],
    ["merge_group: a branch that names no pull request fails", verdict({ event: "merge_group", repo: "o/r", mergeGroupRef: "refs/heads/main", headSha: groupA, ghRun: fake({ labels: {} }) }).threw === true],
    ["neither a pull request nor a merge group fails", verdict({ event: "push", repo: "o/r", ghRun: fake({ labels: {} }) }).threw === true],
  ];
  let failed = 0;
  for (const [name, good] of cases) {
    if (!good) failed += 1;
    console.log(`${good ? "ok" : "FAIL"} - ${name}`);
  }
  if (failed) {
    console.error(`\n${failed} self-test case(s) failed.`);
    process.exit(1);
  }
  console.log("\nself-test: all cases behave as stated.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  if (process.argv.includes("--self-test")) selfTest();
  else main();
}
