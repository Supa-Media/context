#!/usr/bin/env node
/**
 * Reads a pull request's description as it is now, for the guards that grade
 * it (`--print-body`, run by fast-guards.yml inside the merge check).
 *
 * A description edit used to re-run the merge check from
 * `.github/workflows/pr-description.yml`. The merge check now listens for
 * `edited` itself, so that re-run and the code that chose it are gone; this
 * file only reads the live description.
 *
 *   node scripts/pr-description.mjs --self-test
 *   PR=<n> EVENT_BODY=... node scripts/pr-description.mjs --print-body
 *   MERGE_GROUP_REF=refs/heads/gh-readonly-queue/main/pr-<n>-<sha> node scripts/pr-description.mjs --print-body
 */
import { execFileSync } from "node:child_process";

import { mergeGroupPr } from "./merge-group.mjs";

/**
 * The description to grade. A run of an older event still carries that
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
  else {
    console.error("pr-description: pass --self-test or --print-body.");
    process.exit(1);
  }
}
