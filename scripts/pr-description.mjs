#!/usr/bin/env node
/**
 * A pull request description edit used to re-run Fast repository guards,
 * because it listened for `edited`. That cancelled an in-progress run. The
 * guards no longer listen for `edited`. `.github/workflows/pr-description.yml`
 * does, and re-runs them only when the "Follows:" or "Missed case tested:" line changed. (Tex's replay
 * gate and its owner's skip line moved to Supa-Media/tex with the Tex split.)
 *
 * Other lines the guards read are read from the live description on the next
 * push. A re-run started here also reads the live description.
 *
 *   node scripts/pr-description.mjs --self-test
 *   PR=<n> EVENT_BODY=... node scripts/pr-description.mjs --print-body
 *   MERGE_GROUP_REF=refs/heads/gh-readonly-queue/main/pr-<n>-<sha> node scripts/pr-description.mjs --print-body
 *   BEFORE= AFTER= HEAD_SHA= node scripts/pr-description.mjs
 */
import { execFileSync } from "node:child_process";

import { mergeGroupPr } from "./merge-group.mjs";
import { CASE_LINE, LINE as FOLLOWS_LINE, RAN_LINE } from "./pr-follows.mjs";
export const WORKFLOWS = ["fast-guards.yml"];
const RUNNING = new Set(["queued", "in_progress", "waiting", "pending", "requested"]);

/** The "Follows:" line, trimmed, or "" (`scripts/pr-follows.mjs`): only Fast repository guards reads it. */
export function followsLine(body, start = FOLLOWS_LINE) {
  return (
    String(body ?? "")
      .split(/\r?\n/)
      .map((text) => text.trim())
      .find((text) => text.toLowerCase().replace(/^[-*]\s+/, "").replace(/\*\*/g, "").startsWith(start.toLowerCase())) ?? ""
  );
}

/** The workflows a description edit re-runs: the guards, when the "Follows:", "Missed case tested:" or "Ran for real:" line changed. */
export function workflowsToRerun(before, after) {
  const changed = [FOLLOWS_LINE, CASE_LINE, RAN_LINE].some((start) => followsLine(before, start) !== followsLine(after, start));
  return changed ? WORKFLOWS : [];
}

/**
 * The description to grade. A re-run of an older event still carries that
 * event's body, so a pull request number reads the live one. `run` throws
 * when the live read fails, and the event body stands.
 */
export function liveBody({ pr, eventBody, run }) {
  if (!pr) return eventBody ?? "";
  try {
    return String(run() ?? "").replace(/\n$/, "");
  } catch {
    return eventBody ?? "";
  }
}

/**
 * What `--print-body` writes. A pull request reads the live description (`run`).
 * With no pull request, a preset body (local precheck sets `TEX_PR_BODY`) wins
 * over the event body, so running the workflow's step locally does not wipe it.
 */
export function printedBody({ pr, eventBody, preset, run }) {
  if (!pr && preset) return preset;
  return liveBody({ pr, eventBody, run });
}

function selfTest() {
  const cases = [
    ["prose edited around no Follows line re-runs nothing", workflowsToRerun("Hello", "Hello world").length === 0],
    ["an empty body re-runs nothing", workflowsToRerun("", "").length === 0],
    ["whitespace around the same Follows line re-runs nothing", workflowsToRerun("  Follows: none  ", "Follows: none").length === 0],
    ["a Follows line added re-runs only the guards", workflowsToRerun("Intro", "Intro\nFollows: none").join() === "fast-guards.yml"],
    ["a Follows line changed re-runs only the guards", workflowsToRerun("Follows: none", "Follows: #3 (other)").join() === "fast-guards.yml"],
    ["prose around the same Follows line re-runs nothing", workflowsToRerun("Follows: none", "More\nFollows: none").length === 0],
    ["a removed Follows line re-runs the guards", workflowsToRerun("Follows: none", "Intro").join() === "fast-guards.yml"],
    ["a Missed case tested line added re-runs the guards", workflowsToRerun("Follows: #3 (incomplete)", "Follows: #3 (incomplete)\nMissed case tested: run 5 on the branch").join() === "fast-guards.yml"],
    ["a Ran for real line added re-runs the guards", workflowsToRerun("Follows: #3 (incomplete)", "Follows: #3 (incomplete)\nRan for real: https://github.com/o/r/actions/runs/5").join() === "fast-guards.yml"],
    ["no pull request uses the event body", liveBody({ pr: "", eventBody: "event", run: () => "live" }) === "event"],
    ["a live read wins", liveBody({ pr: "1", eventBody: "event", run: () => "live\n" }) === "live"],
    ["a failed live read keeps the event body", liveBody({ pr: "1", eventBody: "event", run: () => { throw new Error("no"); } }) === "event"],
    ["no pull request keeps a preset body", printedBody({ pr: "", eventBody: "", preset: "local", run: () => "live" }) === "local"],
    ["a pull request ignores the preset and reads live", printedBody({ pr: "1", eventBody: "event", preset: "local", run: () => "live\n" }) === "live"],
  ];
  const queueRef = "refs/heads/gh-readonly-queue/main/pr-41-0123456789abcdef0123456789abcdef01234567";
  cases.push(
    ["a merge group reads the pull request its branch names", bodySource({ pr: "", mergeGroupRef: queueRef }).pr === "41" && bodySource({ pr: "", mergeGroupRef: queueRef }).queued === true],
    ["an event's pull request wins over a merge group ref", bodySource({ pr: "7", mergeGroupRef: queueRef }).pr === "7" && bodySource({ pr: "7", mergeGroupRef: queueRef }).queued === false],
    ["a push names no pull request", bodySource({ pr: "", mergeGroupRef: "" }).pr === "" && bodySource({ pr: "", mergeGroupRef: "refs/heads/main" }).queued === false],
  );
  const calls = [];
  rerun("o/r", "abc123", {
    ghRun: (args) => {
      calls.push(args.join(" "));
      if (args[1] === "list") return JSON.stringify([{ databaseId: 9, status: "completed" }]);
      return "";
    },
    sleepFor: () => {
      throw new Error("waited on a finished run");
    },
  });
  const reruns = calls.filter((line) => line.startsWith("run rerun 9"));
  cases.push(["a finished run is re-run once per workflow, without waiting", reruns.length === WORKFLOWS.length && !calls.some((line) => line.includes("in_progress"))]);
  let refused = false;
  try {
    rerun("o/r", "abc123", {
      ghRun: () => JSON.stringify([{ databaseId: 4, status: "in_progress" }]),
      sleepFor: () => {},
      waitMs: -1,
    });
  } catch (error) {
    refused = error instanceof Error && /still in_progress/.test(error.message);
  }
  cases.push(["a run that is still going is not re-run", refused]);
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

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8" });
}

function sleep(seconds) {
  execFileSync("sleep", [String(seconds)]);
}

/** Re-run the latest guards on this commit, once each has finished. */
export function rerun(repo, sha, { ghRun = gh, sleepFor = sleep, waitMs = 12 * 60 * 1000, workflows = WORKFLOWS } = {}) {
  for (const workflow of workflows) {
    const started = Date.now();
    let row = null;
    for (;;) {
      const list = JSON.parse(ghRun(["run", "list", "--repo", repo, "--workflow", workflow, "--commit", sha, "--limit", "1", "--json", "databaseId,status"]));
      row = list[0] ?? null;
      if (row && !RUNNING.has(row.status)) break;
      if (Date.now() - started > waitMs) break;
      console.log(row ? `${workflow} run ${row.databaseId} is ${row.status}; waiting to re-run it` : `${workflow} has no run on ${sha.slice(0, 7)} yet`);
      sleepFor(10);
    }
    if (!row) {
      console.log(`${workflow}: no run to re-run`);
      continue;
    }
    if (RUNNING.has(row.status)) throw new Error(`${workflow} run ${row.databaseId} was still ${row.status}`);
    ghRun(["run", "rerun", String(row.databaseId), "--repo", repo]);
    console.log(`re-ran ${workflow} run ${row.databaseId}`);
  }
}

/**
 * The pull request to read: the event's, or the one a merge group's branch
 * was built for. A merge group event carries no description at all, so there
 * a failed live read is `queued: true` and must not be graded as an empty one.
 */
export function bodySource({ pr, mergeGroupRef }) {
  if (pr) return { pr: String(pr), queued: false };
  const queued = mergeGroupPr(mergeGroupRef);
  return { pr: queued, queued: Boolean(queued) };
}

function printBody() {
  const { pr, queued } = bodySource({ pr: process.env.PR || process.env.PR_NUMBER || "", mergeGroupRef: process.env.MERGE_GROUP_REF });
  if (process.env.MERGE_GROUP_REF && !queued && !process.env.PR && !process.env.PR_NUMBER) {
    console.error(`::error::pr-description: "${process.env.MERGE_GROUP_REF}" is not a merge group branch, so its pull request's description cannot be read.`);
    process.exit(1);
  }
  const read = () => gh(["pr", "view", pr, "--repo", process.env.GITHUB_REPOSITORY, "--json", "body", "--jq", ".body"]);
  if (queued) {
    // No event body to fall back on: an unread description would silently
    // drop a "No replay case:" line and fail the guard for the wrong reason.
    try {
      process.stdout.write(String(read() ?? "").replace(/\n$/, ""));
    } catch (error) {
      console.error(`::error::pr-description: could not read #${pr}'s description for its merge group: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
      process.exit(1);
    }
    return;
  }
  const body = printedBody({
    pr,
    eventBody: process.env.EVENT_BODY ?? "",
    preset: process.env.TEX_PR_BODY ?? "",
    run: read,
  });
  process.stdout.write(body);
}

if (process.argv[1]?.endsWith("pr-description.mjs")) {
  if (process.argv.includes("--self-test")) selfTest();
  else if (process.argv.includes("--print-body")) printBody();
  else if (workflowsToRerun(process.env.BEFORE, process.env.AFTER).length === 0) {
    console.log("pr-description: the Follows line did not change; not re-running.");
  } else {
    const repo = process.env.GITHUB_REPOSITORY;
    const sha = process.env.HEAD_SHA;
    if (!repo || !sha) {
      console.error("pr-description: HEAD_SHA and GITHUB_REPOSITORY are required to re-run.");
      process.exit(1);
    }
    const workflows = workflowsToRerun(process.env.BEFORE, process.env.AFTER);
    console.log(`pr-description: the description's Follows line changed; re-running ${workflows.join(" and ")}.`);
    rerun(repo, sha, { workflows });
  }
}
