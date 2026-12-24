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
 * Every follow-up also shows its fix running for real before it merges (Bug
 * Basher as DevOps lead, 2026-12-05, the step committed to Hermes in t_auyt):
 *
 *   Ran for real: <a run of this repository's Actions on this branch, or this pull request's preview>
 *
 * A change only to `.github/`, `scripts/` and `infra/bot-runner/` whose run can only start from main (a harness that
 * needs a key the branch never meets, or the bot runner, which runs only in production) may say instead, with a reason of 20 characters or more:
 *
 *   Ran for real: main only, <why>
 *
 * Why: on Dec 5, 24 of 45 follow-ups were opened within an hour of the merge
 * they followed, and 17 fixed a pull request that was itself a follow-up. Their
 * tests passed; the first real run (staging, production, a workflow run) found
 * the next case. CI reads the run and refuses one on another branch or one of
 * this guard's own workflow.
 *
 * A refusal cannot be dodged by calling the change new (Steve Jobs, 2026-12-06,
 * t_3kpl: context#348 was refused, switched to "Follows: none", merged, and
 * rooted 9 follow-ups). When an earlier run of this workflow on the same branch
 * refused a follow-up line, "Follows: none" needs one line saying why:
 *
 *   Not a follow-up because: <why>
 *
 * and that line labels the pull request `follow-up:other`, so it still counts
 * in the rate.
 *
 * A planned next piece of a project is not a follow-up (Steve Jobs, 2026-12-08,
 * t_yg16: about 35 of 101 `incomplete` follow-ups from Dec 5 to 8 were the next
 * part of a series). It says "Follows: none" and names the piece it continues:
 *
 *   Part of: #N
 *
 * and is labelled `follow-up:part-of`, which the reclassified rate leaves out
 * and the raw rate keeps. It counts only when this pull request and #N name the
 * same project id on their "Project:" lines; CI reads #N's description and
 * refuses the line otherwise. That the piece is in the project's timeline is
 * read at the metric read, since CI cannot read the workspace. A "Not a
 * follow-up because:" line (after a refusal) wins: it stays `follow-up:other`.
 *
 * A revert (a "Reverts #N" line) needs none of these: it removes the change rather
 * than finishing it. Why: from 05:34Z to 16:00Z on Dec 5, 26 of 57 merged pull
 * requests in Context and Tex were follow-ups, 23 of them `incomplete`, most
 * in chains (context#307, #310, #312; tex#508, #523, #526, #549), where each
 * fix finds the next missed case on main. A fix with nothing that runs its
 * case is the link a chain grows from.
 *
 *   node scripts/pr-follows.mjs                 # in CI: BASE_SHA, TEX_PR_BODY, PR, HEAD_REF, GH_TOKEN; fails on a missing or bad line,
 *                                               # a follow-up with no run of its own (Ran for real),
 *                                               # or an `incomplete` one with no test and no stated run
 *                                               # (locally, an empty description passes: precheck before the PR exists)
 *                                               # a "Part of: #N" whose #N names no project id this one does
 *   node scripts/pr-follows.mjs --label         # on main: PR_BODY, PR (number); prints the label to set
 *   node scripts/pr-follows.mjs --self-test
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

import { addedLines } from "./check-workflow-step-tests.mjs";
import { readProject } from "./pr-project.mjs";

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

/** The description line that shows a follow-up's fix running for real, before the merge. */
export const RAN_LINE = "Ran for real:";
const RUN_LINK = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)/i;
const PREVIEW_LINK = /https:\/\/pr(\d+)\.preview\.context\.lc\b/i;

/** The link on the `Ran for real:` line: `{ repo, id }` for an Actions run, `{ preview }` for a preview, or null. */
export function ranLink(body) {
  const text = statedRun(body, [RAN_LINE]);
  const run = RUN_LINK.exec(text);
  if (run) return { repo: run[1], id: Number(run[2]) };
  const preview = PREVIEW_LINK.exec(text);
  return preview ? { preview: Number(preview[1]) } : null;
}

/**
 * The paths a "Ran for real: main only, <why>" line may cover: CI workflows and repository scripts, which some runs
 * reach only from main (a harness that needs a deploy key the branch never meets: context#448, Workhorse, 2026-12-07),
 * and the bot runner, whose containers run only in production: no preview or staging deploy starts one, so its tests
 * are the check before the merge (Dev2, 2026-12-17). Anything else the product ships still needs a run first.
 */
const MAIN_ONLY_PATH = /^(\.github\/|scripts\/|infra\/bot-runner\/)/;
const MAIN_ONLY = /^main only\b[\s,:;.()-]*(.*)$/i;

/** The reason on a "Ran for real: main only, <why>" line, or "" when there is none or it is too short to say why. */
export function mainOnlyReason(body) {
  const said = MAIN_ONLY.exec(statedRun(body, [RAN_LINE]));
  return said && said[1].trim().length >= 20 ? said[1].trim() : "";
}

/**
 * Null when a follow-up names a run of its own fix (or is none, or a revert), else why not. `repo`, `pr`: this pull
 * request's. `paths`: the files it changes, when known; a change only to workflows and scripts may say "main only".
 */
export function ranProblem(body, { repo = "", pr = "", paths = null } = {}) {
  const read = readFollows(body);
  if (!read.prs?.length || isRevert(body)) return null;
  if (mainOnlyReason(body)) {
    if (!paths?.length) return "a \"main only\" run needs the changed files, and none were read";
    const product = paths.filter((path) => !MAIN_ONLY_PATH.test(path));
    if (product.length) return `"main only" covers .github/, scripts/ and infra/bot-runner/ alone, and it changes ${product.slice(0, 3).join(", ")}`;
    return null;
  }
  const link = ranLink(body);
  if (!link) return `it follows ${read.prs.map((n) => `#${n}`).join(", ")} and has no "${RAN_LINE}" line with a run or preview link`;
  if (link.repo && repo && link.repo.toLowerCase() !== repo.toLowerCase()) return `its run is in ${link.repo}, not ${repo}`;
  if (link.preview && pr && link.preview !== Number(pr)) return `its preview is pull request ${link.preview}'s, not #${pr}'s`;
  return null;
}

/**
 * True when a follow-up's only gap is the missing "Ran for real:" link and this is a local precheck (not CI). That
 * link can only exist after the first push, so a local run warns instead of refusing the push; CI still refuses.
 */
export function ranPendingLocally(body, problem, { ci = false } = {}) {
  const hasLine = String(body ?? "")
    .split(/\r?\n/)
    .some((text) => text.trim().replace(/^[-*]\s+/, "").replace(/\*\*/g, "").toLowerCase().startsWith(RAN_LINE.toLowerCase()));
  return Boolean(problem) && !ci && !hasLine;
}

/** Null when the Actions run (GitHub's run object, or null if not found) ran this branch outside this guard's workflow. */
export function runProblem(run, { headRef = "", ownWorkflow = "" } = {}) {
  if (!run) return "the run linked on the Ran for real line was not found";
  if (headRef && run.head_branch !== headRef) return `the linked run is on ${run.head_branch}, not this branch (${headRef})`;
  if (ownWorkflow && run.path === ownWorkflow) return `the linked run is ${ownWorkflow}, this guard's own workflow, not a run of the fix`;
  return null;
}

/** The Actions run, read with gh, or null. */
function readRun({ repo, id }) {
  try {
    return JSON.parse(execFileSync("gh", ["api", `repos/${repo}/actions/runs/${id}`], { encoding: "utf8" }));
  } catch {
    return null;
  }
}

/** The line a `Follows: none` needs once this branch's guard refused a follow-up line; it labels the PR `follow-up:other`. */
export const NOT_LINE = "Not a follow-up because:";
/** The starts of this guard's refusals, as its `::error::` annotations read. */
export const REFUSALS = ["This follow-up shows no run of its fix", "This pull request is an incomplete follow-up"];

/** Whether any annotation message is one of this guard's follow-up refusals. */
export function wasRefused(messages) {
  return messages.some((message) => REFUSALS.some((start) => String(message ?? "").startsWith(start)));
}

/** Null unless the description says none after a refusal on this branch without saying why. */
export function dodgeProblem(body, refused) {
  if (!refused || readFollows(body).kind !== "none" || statedRun(body, [NOT_LINE])) return null;
  return `an earlier run on this branch refused its follow-up line, and "${LINE} none" gives no "${NOT_LINE}" line`;
}

/** The annotation messages of failed earlier runs of `workflow` on `branch`, read with gh (empty when none or unreadable). */
export function refusalMessages({ repo, workflow, branch }) {
  const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  try {
    const runs = gh(`repos/${repo}/actions/workflows/${workflow.split("/").pop()}/runs?branch=${encodeURIComponent(branch)}&status=failure&per_page=30`).workflow_runs ?? [];
    const messages = [];
    for (const run of runs) {
      for (const job of gh(`repos/${repo}/actions/runs/${run.id}/jobs?filter=all&per_page=50`).jobs ?? []) {
        if (job.conclusion !== "failure") continue;
        for (const note of gh(`repos/${repo}/check-runs/${job.id}/annotations?per_page=50`)) messages.push(note.message);
      }
    }
    return messages;
  } catch (error) {
    console.error(`::warning::pr-follows: could not read this branch's earlier runs (${String(error?.message ?? error).split("\n")[0]}).`);
    return [];
  }
}

/** The line naming the earlier piece of the same project this pull request continues; it labels the PR `follow-up:part-of`. */
export const PART_LINE = "Part of:";

/** The "Part of:" line's verdict: `null` when there is none, `{ prs }`, or `{ problem }`. */
export function readPartOf(body) {
  const line = String(body ?? "")
    .split(/\r?\n/)
    .map((text) => text.trim().replace(/^[-*]\s+/, "").replace(/\*\*/g, ""))
    .find((text) => text.toLowerCase().startsWith(PART_LINE.toLowerCase()));
  if (line === undefined) return null;
  const text = line.slice(PART_LINE.length);
  const prs = [...text.matchAll(/#(\d{1,7})\b/g)].map((match) => Number(match[1]));
  return prs.length === 1 ? { prs } : { problem: `"${PART_LINE}" names ${prs.length ? "more than one" : "no"} pull request; name the one piece it continues (#N)` };
}

/**
 * Why a "Part of: #N" line does not count, or null. It needs "Follows: none", and a project id on this
 * pull request's "Project:" line that #N's also names (`parentBody`, null when #N could not be read).
 */
export function partProblem(body, parentBody, { pr = "" } = {}) {
  const part = readPartOf(body);
  if (!part) return null;
  if (part.problem) return part.problem;
  if (String(part.prs[0]) === String(pr)) return `"${PART_LINE}" names this pull request itself`;
  if (readFollows(body).kind !== "none") return `"${PART_LINE}" goes with "${LINE} none"; a pull request that follows #N up is a follow-up`;
  if (parentBody == null) return `#${part.prs[0]}'s description could not be read`;
  const own = readProject(body);
  const parent = readProject(parentBody);
  if (own.kind !== "ids") return `this pull request names no project id on its "Project:" line`;
  if (parent.kind !== "ids") return `#${part.prs[0]} names no project id on its "Project:" line`;
  if (!own.ids.some((id) => parent.ids.includes(id))) return `this pull request (${own.ids.join(", ")}) and #${part.prs[0]} (${parent.ids.join(", ")}) name no project id in common`;
  return null;
}

function readPullBody({ repo, number }) {
  try {
    return JSON.parse(execFileSync("gh", ["api", `repos/${repo}/pulls/${number}`], { encoding: "utf8" })).body ?? "";
  } catch {
    return null;
  }
}

/** The label for a description: `follow-up:none`, `follow-up:<kind>`, or `follow-up:unstated` when the line is missing or bad. */
export function labelFor(body) {
  const read = readFollows(body);
  if (read.kind === "none" && statedRun(body, [NOT_LINE])) return `${LABEL_PREFIX}other`;
  if (read.kind === "none" && readPartOf(body)?.prs) return `${LABEL_PREFIX}part-of`;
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
    ["a follow-up with no run fails", typeof ranProblem("Follows: #7 (service-contract)") === "string"],
    ["a follow-up with no run is pending, not refused, before the first push", ranPendingLocally("Follows: #7 (service-contract)", ranProblem("Follows: #7 (service-contract)"), { ci: false })],
    ["CI still refuses a follow-up with no run", !ranPendingLocally("Follows: #7 (service-contract)", ranProblem("Follows: #7 (service-contract)"), { ci: true })],
    ["a wrong run link is refused locally too", !ranPendingLocally(`${incomplete}\nRan for real: https://github.com/Supa-Media/tex/actions/runs/123`, "its run is in Supa-Media/tex", { ci: false })],
    ["a main only line with no reason is refused locally too", !ranPendingLocally(`${incomplete}\nRan for real: main only`, ranProblem(`${incomplete}\nRan for real: main only`, { paths: ["scripts/a.mjs"] }), { ci: false })],
    ["a Ran for real line with words and no link is refused locally too", !ranPendingLocally(`${incomplete}\nRan for real: yes, it worked on staging`, ranProblem(`${incomplete}\nRan for real: yes, it worked on staging`), { ci: false })],
    ["no problem is never pending", !ranPendingLocally("Follows: none", null, { ci: false })],
    ["a follow-up with a test and no run still fails", typeof ranProblem(`${incomplete}\nMissed case tested: the test above`) === "string"],
    ["none needs no run", ranProblem("Follows: none") === null],
    ["a revert needs no run", ranProblem(`Reverts #8 (aaaaaaa).\n${incomplete}`) === null],
    [
      "an Actions run link in this repository passes",
      ranProblem(`${incomplete}\n- **Ran for real:** https://github.com/Supa-Media/context/actions/runs/123 on the branch`, { repo: "Supa-Media/context" }) === null,
    ],
    [
      "a run in another repository fails",
      typeof ranProblem(`${incomplete}\nRan for real: https://github.com/Supa-Media/tex/actions/runs/123`, { repo: "Supa-Media/context" }) === "string",
    ],
    ["this pull request's preview passes", ranProblem(`${incomplete}\nRan for real: https://pr42.preview.context.lc/dev-sign-in`, { pr: "42" }) === null],
    ["another pull request's preview fails", typeof ranProblem(`${incomplete}\nRan for real: https://pr41.preview.context.lc/`, { pr: "42" }) === "string"],
    ["words with no link fail", typeof ranProblem(`${incomplete}\nRan for real: yes, it worked on staging`) === "string"],
    [
      "main only with a reason passes for scripts and workflows",
      ranProblem(`${incomplete}\nRan for real: main only, the harness needs the preview deploy key`, { paths: ["scripts/a.mjs", ".github/workflows/b.yml"] }) === null,
    ],
    [
      "main only fails for product code",
      typeof ranProblem(`${incomplete}\nRan for real: main only, the harness needs the preview deploy key`, { paths: ["scripts/a.mjs", "apps/mcp/src/b.js"] }) === "string",
    ],
    [
      "main only with a reason passes for the bot runner",
      ranProblem(`${incomplete}\nRan for real: main only, the bot runner runs only in production`, { paths: ["infra/bot-runner/src/a.js"] }) === null,
    ],
    ["main only with no reason fails", typeof ranProblem(`${incomplete}\nRan for real: main only`, { paths: ["scripts/a.mjs"] }) === "string"],
    ["main only with no files read fails", typeof ranProblem(`${incomplete}\nRan for real: main only, the harness needs the preview deploy key`) === "string"],
    ["a run on this branch passes", runProblem({ head_branch: "b", path: ".github/workflows/x.yml" }, { headRef: "b", ownWorkflow: ".github/workflows/fast-guards.yml" }) === null],
    ["a run on another branch fails", typeof runProblem({ head_branch: "main", path: "x" }, { headRef: "b" }) === "string"],
    ["this guard's own run fails", typeof runProblem({ head_branch: "b", path: ".github/workflows/fast-guards.yml" }, { headRef: "b", ownWorkflow: ".github/workflows/fast-guards.yml" }) === "string"],
    ["a run not found fails", typeof runProblem(null) === "string"],
    ["a refusal annotation is read", wasRefused(["Process completed", "This follow-up shows no run of its fix before the merge: x"])],
    ["an incomplete-case refusal is read", wasRefused(["This pull request is an incomplete follow-up with nothing that runs the case it missed: x"])],
    ["other failures are not refusals", !wasRefused(["Process completed with exit code 1.", "This pull request's description has no \"Follows:\" line."])],
    ["none after a refusal fails", typeof dodgeProblem("Follows: none", true) === "string"],
    ["none after a refusal with a reason passes", dodgeProblem("Follows: none\nNot a follow-up because: the need came from a new decision, not a miss", true) === null],
    ["a bare reason does not count", typeof dodgeProblem("Follows: none\nNot a follow-up because: new", true) === "string"],
    ["none with no refusal passes", dodgeProblem("Follows: none", false) === null],
    ["a follow-up line after a refusal is the other guards' job", dodgeProblem("Follows: #3 (incomplete)", true) === null],
    ["part of labels it part-of", labelFor("Follows: none\nProject: SUPA-1\nPart of: #9") === "follow-up:part-of"],
    ["a refusal reason wins over part of", labelFor("Follows: none\nNot a follow-up because: the need came from a new decision\nPart of: #9") === "follow-up:other"],
    ["part of on a follow-up keeps the kind", labelFor("Follows: #9 (incomplete)\nPart of: #9") === "follow-up:incomplete"],
    ["no part of line passes", partProblem("Follows: none", null) === null],
    ["part of the same project passes", partProblem("Follows: none\nProject: SUPA-1\nPart of: #9", "Project: SUPA-1, SUPA-2") === null],
    ["part of another project fails", typeof partProblem("Follows: none\nProject: SUPA-1\nPart of: #9", "Project: SUPA-2") === "string"],
    ["part of with no project id fails", typeof partProblem("Follows: none\nProject: none (a repo-wide guard)\nPart of: #9", "Project: none (a repo-wide guard)") === "string"],
    ["part of an unreadable parent fails", typeof partProblem("Follows: none\nProject: SUPA-1\nPart of: #9", null) === "string"],
    ["part of with a follow-up line fails", typeof partProblem("Follows: #9 (incomplete)\nProject: SUPA-1\nPart of: #9", "Project: SUPA-1") === "string"],
    ["part of naming itself fails", typeof partProblem("Follows: none\nProject: SUPA-1\nPart of: #9", "Project: SUPA-1", { pr: "9" }) === "string"],
    ["part of naming no pull request fails", typeof partProblem("Follows: none\nProject: SUPA-1\nPart of: the series", "Project: SUPA-1") === "string"],
    ["the reason labels it other, so it counts", labelFor("Follows: none\nNot a follow-up because: the need came from a new decision") === "follow-up:other"],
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
    const dodge =
      read.kind === "none" && process.env.GITHUB_ACTIONS === "true" && process.env.HEAD_REF
        ? dodgeProblem(
            TEX_PR_BODY,
            wasRefused(refusalMessages({ repo: process.env.GITHUB_REPOSITORY ?? "", workflow: (process.env.GITHUB_WORKFLOW_REF ?? "").replace(/@.*$/, ""), branch: process.env.HEAD_REF })),
          )
        : null;
    if (dodge) {
      console.error(`::error::This pull request says it follows nothing after its follow-up line was refused: ${dodge}.`);
      console.error(
        [
          "A refusal is answered by the run or test it asked for, not by calling the change new.",
          `If it really follows nothing, add one line: "${NOT_LINE} <why>". It is labelled follow-up:other, so it still counts.`,
          "Why: docs/decisions/observability/follow-up-rate.md (context#348 dodged and rooted 9 follow-ups).",
        ].join("\n"),
      );
      process.exit(1);
    }
    const part = readPartOf(TEX_PR_BODY);
    const partIssue = part?.prs
      ? partProblem(TEX_PR_BODY, process.env.GITHUB_ACTIONS === "true" ? readPullBody({ repo: process.env.GITHUB_REPOSITORY ?? "", number: part.prs[0] }) : "", { pr: process.env.PR ?? "" })
      : partProblem(TEX_PR_BODY, null);
    if (partIssue && (process.env.GITHUB_ACTIONS === "true" || !part?.prs)) {
      console.error(`::error::This pull request's "${PART_LINE}" line does not count: ${partIssue}.`);
      console.error(
        [
          `"${PART_LINE} #N" marks the next planned piece of a project, not a follow-up. It needs "${LINE} none", and a`,
          `"Project:" id that #N's description also names. If this fixes something #N missed, say "${LINE} #N (kind)" instead.`,
          "Why: docs/decisions/observability/follow-up-rate.md (part of a project, Steve Jobs 2026-12-08).",
        ].join("\n"),
      );
      process.exit(1);
    }
    const ran = ranProblem(TEX_PR_BODY, { repo: process.env.GITHUB_REPOSITORY ?? "", pr: process.env.PR ?? "", paths: BASE_SHA ? changesSince(BASE_SHA).map(({ path }) => path) : null });
    if (ranPendingLocally(TEX_PR_BODY, ran, { ci: process.env.GITHUB_ACTIONS === "true" })) {
      // The link can only exist after the first push; CLAUDE.md allows pushing the draft with only this pending.
      console.log(`pr-follows: notice: ${ran}. Push the draft, run the fix, then add the "${RAN_LINE}" link; CI requires it.`);
      console.log(`pr-follows: ${read.kind === "none" ? "follows none" : `follows ${read.prs.map((n) => `#${n}`).join(", ")} (${read.kind})`} (run pending).`);
      process.exit(0);
    }
    const link = ran ? null : ranLink(TEX_PR_BODY);
    const runIssue =
      link?.repo && process.env.GITHUB_ACTIONS === "true"
        ? runProblem(readRun(link), { headRef: process.env.HEAD_REF ?? "", ownWorkflow: (process.env.GITHUB_WORKFLOW_REF ?? "").replace(/^[^/]+\/[^/]+\/|@.*$/g, "") })
        : null;
    if (ran || runIssue) {
      console.error(`::error::This follow-up shows no run of its fix before the merge: ${ran ?? runIssue}.`);
      console.error(
        [
          "A follow-up shows its fix running for real, so the next missed case is found here and not after the merge.",
          `Add one description line: "${RAN_LINE} <link>", where the link is a run of this repository's Actions on this`,
          "branch (a workflow_dispatch with ref, a staging or preview deploy) or this pull request's preview",
          "(https://pr<N>.preview.context.lc). Then push: a description edit alone does not re-run this guard.",
          'A revert needs none: say "Reverts #N" on a line of its own.',
          "Why: docs/decisions/observability/follow-up-rate.md (most follow-ups were found by the first real run).",
        ].join("\n"),
      );
      process.exit(1);
    }
    console.log(`pr-follows: ${read.kind === "none" ? "follows none" : `follows ${read.prs.map((n) => `#${n}`).join(", ")} (${read.kind})`}.`);
  }
}
