#!/usr/bin/env node
/**
 * Every pull request says whether it fixes something an earlier one broke or
 * missed, so the follow-up fix rate can be counted (Dev2, 2026-11-27: "a lot of
 * issues ... stem around something being changed in one note but other nodes or
 * pieces of an architecture don't have visibility into what changed"; the goal
 * is a lower bug rate after features and fixes, measured in Context;
 * docs/decisions/observability/follow-up-rate.md).
 *
 * A description carries one line:
 *
 *   Follows: none
 *   Follows: #N (service-contract)
 *   Follows: #N, #N (incomplete)
 *
 * The kind names the hidden link the earlier pull request did not see, so the
 * rate can be split by the fix that would have prevented it.
 *
 * An `incomplete` follow-up proves its case (Bug Basher as DevOps lead,
 * 2026-12-05, on Hermes's ask t_auyt): it adds or changes a test (a test file,
 * a replay or bench case, or a case in a script's own `selfTest`), or its
 * description says how the missed case was run, on one line:
 *
 *   Missed case tested: <the run's link, or how it ran>
 *
 * A revert (a "Reverts #N" line) needs neither: it removes the change rather
 * than finishing it. Why: from 05:34Z to 16:00Z on Dec 5, 26 of 57 merged pull
 * requests in Context and Tex were follow-ups, 23 of them `incomplete`, most
 * in chains (context#307, #310, #312; tex#508, #523, #526, #549), where each
 * fix finds the next missed case on main. A fix with nothing that runs its
 * case is the link a chain grows from.
 *
 *   node scripts/pr-follows.mjs                 # in CI: BASE_SHA, TEX_PR_BODY; fails on a missing or bad line,
 *                                               # or an `incomplete` one with no test and no stated run
 *                                               # (locally, an empty description passes: precheck before the PR exists)
 *   node scripts/pr-follows.mjs --label         # on main: PR_BODY, PR (number); prints the label to set
 *   node scripts/pr-follows.mjs --self-test
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

import { addedLines } from "./check-workflow-step-tests.mjs";

/** What kind of hidden link the earlier change did not see. */
export const KINDS = Object.freeze({
  "retold-rule": "a rule enforced in one place and restated by hand elsewhere (a prompt, a tool description, a check)",
  "copied-logic": "the same decision coded twice, and only one copy changed",
  "service-contract": "a message or call between two parts (Worker, gateway, bridge, app) whose other side was not changed",
  "shape-assumption": "code that relied on an order, a position or a shape the earlier change moved",
  "lab-vs-live": "the Lab, a test chat or a preview took a different path from production",
  incomplete: "the earlier change did not finish its own job (a case it missed)",
  other: "none of the above; say why in the description",
});

export const LINE = "Follows:";
/** The label a merged pull request carries, read by the GitHub data source as its `follow_up` column. */
export const LABEL_PREFIX = "follow-up:";

/** The line's verdict: `{ kind: "none" }`, `{ kind, prs }`, or `{ problem }`. */
export function readFollows(body) {
  const line = String(body ?? "")
    .split(/\r?\n/)
    .map((text) => text.trim().replace(/^[-*]\s+/, "").replace(/^\*\*(Follows:)\*\*/i, "$1"))
    .find((text) => text.toLowerCase().startsWith(LINE.toLowerCase()));
  if (line === undefined) return { problem: "missing" };
  const rest = line.slice(LINE.length).trim();
  if (/^none\b/i.test(rest)) return { kind: "none", prs: [] };
  const prs = [...rest.matchAll(/#(\d{1,7})\b/g)].map((match) => Number(match[1]));
  const kind = /\(([a-z-]+)\)/i.exec(rest)?.[1]?.toLowerCase();
  if (prs.length === 0) return { problem: `"${line}" names no pull request (#N), and is not "${LINE} none"` };
  if (!kind || !Object.hasOwn(KINDS, kind)) return { problem: `"${line}" names no kind in brackets from: ${Object.keys(KINDS).join(", ")}` };
  return { kind, prs };
}

/** The description line that says how an `incomplete` follow-up's missed case was run, when no test changed. */
export const CASE_LINE = "Missed case tested:";
/** `Workflow step tested:` (scripts/check-workflow-step-tests.mjs) also says how a run went, so it counts too. */
const RUN_LINES = [CASE_LINE, "Workflow step tested:"];
/** A test file, or a case a test reads: replay cases, bench `cases.json`, fixtures under a test folder. */
export const TEST_PATH = /(\.test\.[cm]?[jt]sx?$|\.spec\.[cm]?[jt]sx?$|(^|\/)(__tests__|tests?|cases)\/|(^|\/)cases\.json$)/;

/** The text after a description line that starts with one of `starts`, when it says something (12 characters or more). */
export function statedRun(body, starts = RUN_LINES) {
  for (const text of String(body ?? "").split(/\r?\n/)) {
    const line = text.trim().replace(/^[-*]\s+/, "").replace(/\*\*/g, "");
    const start = starts.find((s) => line.toLowerCase().startsWith(s.toLowerCase()));
    if (start && line.slice(start.length).trim().length >= 12) return line.slice(start.length).trim();
  }
  return "";
}

/** A revert names what it reverts on a line of its own: "Reverts #N" (GitHub's revert button, and Tex's promote-plan). */
export function isRevert(body) {
  return /^\s*(?:[-*]\s+)?Reverts\s+(?:[\w.-]+\/[\w.-]+)?#\d+/im.test(String(body ?? ""));
}

/** The 1-based lines of a script's `function selfTest(` body, through its closing brace at the start of a line. */
export function selfTestLines(text) {
  const lines = String(text ?? "").split("\n");
  const start = lines.findIndex((line) => /^(export\s+)?(async\s+)?function\s+selfTest\s*\(/.test(line));
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && /^\}\s*$/.test(line));
  return { from: start + 2, to: end < 0 ? lines.length : end };
}

/**
 * Whether a change adds or changes a test. `changes`: [{ path, patch, text }] for every file added, changed or renamed
 * (`patch` the `git diff -U0` of a file with a selfTest, `text` the new content).
 */
export function changesATest(changes) {
  return changes.some(({ path, patch, text }) => {
    if (TEST_PATH.test(path)) return Boolean(text);
    const range = selfTestLines(text);
    return Boolean(range) && [...addedLines(patch)].some((n) => n >= range.from && n <= range.to);
  });
}

/** Null when the description's follow-up proves its case, else why not. */
export function caseProblem(body, changes) {
  const read = readFollows(body);
  if (read.kind !== "incomplete" || isRevert(body) || statedRun(body) || changesATest(changes)) return null;
  return `it follows ${read.prs.map((n) => `#${n}`).join(", ")} as incomplete, and changes no test`;
}

/** This branch's added, changed or renamed files since `base`, read from git. */
function changesSince(base) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return git("diff", "--name-only", "--diff-filter=AMR", base, "HEAD")
    .split("\n")
    .filter(Boolean)
    .map((path) => {
      const text = existsSync(path) ? readFileSync(path, "utf8") : "";
      const patch = !TEST_PATH.test(path) && selfTestLines(text) ? git("diff", "-U0", base, "HEAD", "--", path) : "";
      return { path, patch, text };
    });
}

/** The label for a description: `follow-up:none`, `follow-up:<kind>`, or `follow-up:unstated` when the line is missing or bad. */
export function labelFor(body) {
  const read = readFollows(body);
  return `${LABEL_PREFIX}${read.problem ? "unstated" : read.kind}`;
}

function howTo(problem) {
  const kinds = Object.entries(KINDS).map(([kind, meaning]) => `  ${kind}: ${meaning}`).join("\n");
  return [
    problem === "missing" ? `This pull request's description has no "${LINE}" line.` : `The "${LINE}" line is not readable: ${problem}.`,
    `Add one line: "${LINE} none", or "${LINE} #N (kind)" when this fixes something pull request #N broke or missed.`,
    "Kinds:",
    kinds,
    "It counts the follow-up fix rate (docs/decisions/observability/follow-up-rate.md). Editing the description re-runs this check.",
  ].join("\n");
}

function selfTest() {
  const script = ["export function f() {}", "function selfTest() {", "  ok(1);", "  ok(2);", "}", "selfTest();"].join("\n");
  const incomplete = "Follows: #7 (incomplete)";
  const cases = [
    ["none", readFollows("Why\n\nFollows: none\n").kind === "none"],
    ["none with a reason", readFollows("Follows: none (new feature)").kind === "none"],
    ["one pull request and a kind", readFollows("Follows: #4201 (service-contract)").kind === "service-contract"],
    ["several pull requests", readFollows("Follows: #4238, #4240 (incomplete)").prs.join() === "4238,4240"],
    ["a bullet and bold", readFollows("- **Follows:** #12 (retold-rule)").kind === "retold-rule"],
    ["case of the word", readFollows("follows: NONE").kind === "none"],
    ["missing", readFollows("Why\nsince #4201 this broke").problem === "missing"],
    ["no number", typeof readFollows("Follows: the Reach work (retold-rule)").problem === "string"],
    ["no kind", typeof readFollows("Follows: #4201").problem === "string"],
    ["an unknown kind", typeof readFollows("Follows: #4201 (oops)").problem === "string"],
    ["label for a kind", labelFor("Follows: #1 (lab-vs-live)") === "follow-up:lab-vs-live"],
    ["label for none", labelFor("Follows: none") === "follow-up:none"],
    ["label for a missing line", labelFor("") === "follow-up:unstated"],
    ["the first line wins", readFollows("Follows: none\nFollows: #3 (other)").kind === "none"],
    ["an incomplete follow-up with no test fails", typeof caseProblem(incomplete, [{ path: "src/a.js", patch: "", text: "x" }]) === "string"],
    ["one with a changed test passes", caseProblem(incomplete, [{ path: "src/a.test.mjs", patch: "", text: "x" }]) === null],
    ["a replay case counts as a test", caseProblem(incomplete, [{ path: "apps/mcp/test/replay/cases/a.mjs", patch: "", text: "x" }]) === null],
    ["a bench cases.json counts", caseProblem(incomplete, [{ path: "apps/mcp/bench/respond/cases.json", patch: "", text: "[]" }]) === null],
    ["a deleted test does not count", typeof caseProblem(incomplete, [{ path: "src/a.test.mjs", patch: "", text: "" }]) === "string"],
    ["a case added to a script's selfTest counts", caseProblem(incomplete, [{ path: "scripts/a.mjs", patch: "@@ -3,0 +4 @@\n+  ok(2);", text: script }]) === null],
    ["a line added outside selfTest does not", typeof caseProblem(incomplete, [{ path: "scripts/a.mjs", patch: "@@ -0,0 +1 @@\n+export function f() {}", text: script }]) === "string"],
    ["a stated run passes", caseProblem(`${incomplete}\n- **Missed case tested:** dispatched on the branch, run 123`, []) === null],
    ["a stated workflow step run passes", caseProblem(`${incomplete}\nWorkflow step tested: run 123 on the branch`, []) === null],
    ["an empty stated run does not", typeof caseProblem(`${incomplete}\nMissed case tested: yes`, []) === "string"],
    ["a revert needs no test", caseProblem(`Reverts #8 (aaaaaaa).\n${incomplete}`, []) === null],
    ["a revert named mid-sentence is not one", typeof caseProblem(`This Reverts #8 in part.\n${incomplete}`, []) === "string"],
    ["another kind needs no test", caseProblem("Follows: #7 (service-contract)", []) === null],
    ["none needs no test", caseProblem("Follows: none", []) === null],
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
  else if (process.argv.includes("--label")) process.stdout.write(labelFor(process.env.PR_BODY ?? ""));
  else {
    const { BASE_SHA, TEX_PR_BODY = "" } = process.env;
    if (!BASE_SHA) {
      console.log("pr-follows: not a pull request (no BASE_SHA); nothing to check.");
      process.exit(0);
    }
    if (TEX_PR_BODY.trim() === "" && process.env.GITHUB_ACTIONS !== "true") {
      // precheck before a pull request exists: no description to read yet, and CI reads the real one.
      console.log(`pr-follows: no description yet; CI will need a "${LINE}" line.`);
      process.exit(0);
    }
    const read = readFollows(TEX_PR_BODY);
    if (read.problem) {
      const text = howTo(read.problem);
      console.error(`::error::${text.split("\n")[0]}`);
      console.error(text);
      process.exit(1);
    }
    const problem = caseProblem(TEX_PR_BODY, changesSince(BASE_SHA));
    if (problem) {
      console.error(`::error::This pull request is an incomplete follow-up with nothing that runs the case it missed: ${problem}.`);
      console.error(
        [
          "An incomplete follow-up proves its case, so the next missed case is found here and not on main:",
          "add or change a test that fails without this fix (a test file, a replay or bench case, or a case in the script's",
          `own selfTest), or add one description line: "${CASE_LINE} <the run's link, or how it ran>".`,
          'A revert needs neither: say "Reverts #N" on a line of its own.',
          "Why: docs/decisions/observability/follow-up-rate.md (incomplete follow-ups come in chains).",
        ].join("\n"),
      );
      process.exit(1);
    }
    console.log(`pr-follows: ${read.kind === "none" ? "follows none" : `follows ${read.prs.map((n) => `#${n}`).join(", ")} (${read.kind})`}.`);
  }
}
