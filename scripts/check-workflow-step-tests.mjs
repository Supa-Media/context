#!/usr/bin/env node
/**
 * A pull request that adds shell logic to a workflow's `run:` steps either
 * changes a test that runs that workflow's step, or says in its description
 * how the step was run before the merge (`Workflow step tested: …`).
 *
 * Why (Bug Basher as DevOps lead, 2026-12-05; Hermes's ask t_auyt on the
 * follow-up fix rate): `incomplete` was 136 of the 162 follow-ups merged into
 * Context and Tex from Nov 28 to Dec 5. A pull request that changed a workflow
 * was about twice as likely to need one in Context: 27 of the 69 Context pull
 * requests an `incomplete` follow-up named had changed a workflow, against 11
 * of 60 that needed none. Inline workflow shell is the one code here that
 * nothing runs before main does: a schedule, a dispatch from main or a deploy
 * is its first run, so its missed cases are found on main and fixed by the
 * next pull request (the splice scan: #164 to #175, nine pull requests in
 * seven hours; the auto-merge sweep: #253, #272, #276, then #277 added the test
 * that runs the step). `scripts/auto-merge-sweep.test.mjs` shows the shape: it
 * extracts the step's own shell and runs it with a stub `gh` on PATH.
 *
 * What counts: added lines inside `run:` blocks that are not blank, not a
 * comment and not one plain call of a script or tool (`node scripts/x.mjs
 * --flag`), since a script has its own tests. At `LIMIT` such lines or more in
 * one workflow file, a test file changed in the same pull request must name
 * that workflow's file name, or the description carries the line.
 *
 *   node scripts/check-workflow-step-tests.mjs              # BASE_SHA, TEX_PR_BODY (CI: the live description)
 *   node scripts/check-workflow-step-tests.mjs --self-test
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";

export const LIMIT = 6;
export const LINE = "Workflow step tested:";
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const TEST = /(\.test\.[cm]?[jt]sx?$|\.spec\.[cm]?[jt]sx?$|(^|\/)__tests__\/|(^|\/)test\/)/;
/** One call of a script or tool with plain arguments: its logic lives where its own tests are. */
const PLAIN_CALL =
  /^(node|pnpm|npx|npm|bash|sh|python3?|deno|bun)(\s+(--?[\w.:=/-]+|"?\$\{?\w+\}?"?|[\w./@:-]+))*\s*(>{1,2}\s*"?[\w$/{}.-]+"?)?\s*$/;

/** The 1-based line numbers of `text` that sit inside a `run:` value. */
export function runLines(text) {
  const lines = String(text).split("\n");
  const inside = new Set();
  for (let i = 0; i < lines.length; i++) {
    const match = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[i]);
    if (!match) continue;
    const keyIndent = match[1].length;
    const rest = match[2].trim();
    if (!/^[|>][+-]?\d*\s*(#.*)?$/.test(rest)) {
      if (rest) inside.add(i + 1);
      continue;
    }
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line.trim() === "") continue;
      if (line.length - line.trimStart().length <= keyIndent) break;
      inside.add(j + 1);
    }
  }
  return inside;
}

/** The new-file line numbers a unified diff (`git diff -U0`, or GitHub's `patch`) adds. */
export function addedLines(patch) {
  const added = new Set();
  let next = 0;
  for (const line of String(patch ?? "").split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      next = Number(hunk[1]);
      continue;
    }
    if (!next || line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added.add(next++);
    else if (line.startsWith(" ")) next++;
  }
  return added;
}

/** A run line that holds logic: not blank, not a comment, not one plain call. */
export function isLogic(line) {
  const text = String(line).trim().replace(/^-?\s*run:\s*/, "");
  if (text === "" || text.startsWith("#")) return false;
  return !PLAIN_CALL.test(text);
}

/** How many logic lines a change adds inside a workflow's `run:` blocks. */
export function addedLogic(newText, patch) {
  const lines = String(newText).split("\n");
  const inside = runLines(newText);
  let count = 0;
  for (const number of addedLines(patch)) if (inside.has(number) && isLogic(lines[number - 1])) count++;
  return count;
}

/** The description's `Workflow step tested:` line, when it says something. */
export function statedRun(body) {
  const line = String(body ?? "")
    .split(/\r?\n/)
    .map((text) => text.trim().replace(/^[-*]\s+/, "").replace(/\*\*/g, ""))
    .find((text) => text.toLowerCase().startsWith(LINE.toLowerCase()));
  if (!line) return "";
  const said = line.slice(LINE.length).trim();
  return said.length >= 12 ? said : "";
}

/**
 * The workflow files that need a test or a stated run.
 * `changes`: [{ path, patch, text }] for every changed file (`text` is the new content, "" when deleted).
 */
export function unproven(changes, body) {
  if (statedRun(body)) return [];
  const tests = changes.filter((change) => TEST.test(change.path) && change.text);
  const missing = [];
  for (const change of changes) {
    if (!WORKFLOW.test(change.path) || !change.text) continue;
    const count = addedLogic(change.text, change.patch);
    if (count < LIMIT) continue;
    const name = basename(change.path);
    if (tests.some((test) => test.text.includes(name))) continue;
    missing.push({ path: change.path, count });
  }
  return missing;
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

/** This branch's changed files since `base`, read from git. */
function changesSince(base) {
  const paths = git("diff", "--name-only", "--diff-filter=AMR", base, "HEAD").split("\n").filter(Boolean);
  return paths.map((path) => ({
    path,
    patch: WORKFLOW.test(path) ? git("diff", "-U0", base, "HEAD", "--", path) : "",
    text: existsSync(path) ? readFileSync(path, "utf8") : "",
  }));
}

function selfTest() {
  const workflow = [
    "jobs:",
    "  sweep:",
    "    steps:",
    "      - run: node --version",
    "      - name: Sweep",
    "        run: |",
    "          set -euo pipefail",
    "          for pr in $prs; do",
    '            if gh pr merge "$pr" --auto; then echo ok; fi',
    "          done",
    "",
    "          # a comment",
    "          node scripts/x.mjs --self-test",
    "      - name: After",
    "        env:",
    "          A: b",
  ].join("\n");
  const allAdded = `@@ -0,0 +1,16 @@\n${workflow.split("\n").map((line) => `+${line}`).join("\n")}`;
  const sixLogic = workflow.replace("set -euo pipefail", "set -euo pipefail\n          a=1\n          b=2");
  const sixAdded = `@@ -0,0 +1,18 @@\n${sixLogic.split("\n").map((line) => `+${line}`).join("\n")}`;
  const flow = (text, patch) => ({ path: ".github/workflows/sweep.yml", patch, text });
  const cases = [
    ["a run block's lines are found, and the next key ends it", runLines(workflow).has(9) && !runLines(workflow).has(15)],
    ["a one-line run counts", runLines(workflow).has(4)],
    ["a hunk's added lines are numbered in the new file", [...addedLines("@@ -3,0 +4,2 @@\n+a\n+b")].join() === "4,5"],
    ["context lines move the count", [...addedLines("@@ -1,3 +1,4 @@\n a\n+b\n c\n+d")].join() === "2,4"],
    ["a plain script call is not logic", !isLogic("node scripts/x.mjs --self-test")],
    ["a call writing to a file is not logic", !isLogic('node scripts/pr-description.mjs --print-body > "$RUNNER_TEMP/pr-body"')],
    ["a comment is not logic", !isLogic("# why")],
    ["a loop is logic", isLogic("for pr in $prs; do")],
    ["a pipe is logic", isLogic("gh api x --jq .y | jq -s .")],
    ["the fixture adds four logic lines", addedLogic(workflow, allAdded) === 4],
    ["four lines pass", unproven([flow(workflow, allAdded)], "").length === 0],
    ["six lines with no test fail", unproven([flow(sixLogic, sixAdded)], "").length === 1],
    [
      "a changed test naming the workflow passes",
      unproven([flow(sixLogic, sixAdded), { path: "scripts/sweep.test.mjs", patch: "", text: "read('.github/workflows/sweep.yml')" }], "").length === 0,
    ],
    [
      "a test naming another workflow does not",
      unproven([flow(sixLogic, sixAdded), { path: "scripts/other.test.mjs", patch: "", text: "other.yml" }], "").length === 1,
    ],
    ["a stated run passes", unproven([flow(sixLogic, sixAdded)], "Why\n- **Workflow step tested:** dispatched on the branch, run 123").length === 0],
    ["an empty stated run does not", unproven([flow(sixLogic, sixAdded)], "Workflow step tested: yes").length === 1],
    ["a script, not a workflow, is not graded", unproven([{ path: "scripts/a.mjs", patch: sixAdded, text: sixLogic }], "").length === 0],
    ["a deleted workflow is not graded", unproven([flow("", sixAdded)], "").length === 0],
    ["six lines that only move, unchanged, are not added", addedLogic(sixLogic, "@@ -1,2 +1,2 @@\n-jobs:\n+jobs:") === 0],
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

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--self-test")) selfTest();
  else {
    const { BASE_SHA, TEX_PR_BODY = "" } = process.env;
    if (!BASE_SHA) {
      console.log("workflow-step-tests: not a pull request (no BASE_SHA); nothing to check.");
      process.exit(0);
    }
    const missing = unproven(changesSince(BASE_SHA), TEX_PR_BODY);
    if (missing.length === 0) {
      console.log("workflow-step-tests: every workflow change with new step logic has a test or a stated run.");
      process.exit(0);
    }
    if (TEX_PR_BODY.trim() === "" && process.env.GITHUB_ACTIONS !== "true") {
      // precheck before a pull request exists: the description may still carry the line, and CI reads it.
      for (const { path, count } of missing) console.log(`workflow-step-tests: ${path} adds ${count} lines of step logic; CI will need a test naming it or a "${LINE}" line.`);
      process.exit(0);
    }
    for (const { path, count } of missing) {
      console.error(`::error file=${path}::${path} adds ${count} lines of shell logic to its run steps, and nothing runs them before main does.`);
    }
    console.error(
      [
        "",
        `Either change a test that runs the step and names ${missing.map(({ path }) => basename(path)).join(", ")}`,
        "(scripts/auto-merge-sweep.test.mjs extracts a step's shell and runs it with a stub gh), move the logic into a",
        `script with its own test, or add one description line: "${LINE} <the branch run's link, or how it ran>".`,
        "Why: docs/decisions/observability/follow-up-rate.md (workflow steps first run on main).",
      ].join("\n"),
    );
    process.exit(1);
  }
}
