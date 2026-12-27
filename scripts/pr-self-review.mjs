#!/usr/bin/env node
/**
 * A pull request that changes code says its builder's self-review passed, and on which commit (Seyi, 2026-12-27: the
 * self-review replaces the other bot's code approval; docs/decisions/repository-and-review.md, "Builders review their
 * own code"; `@supa` SUPA-494). The rules and how to run it are in `resources/engineering/code-guide.md` in @supa.
 *
 *   Self-review: pass at 1a2b3c4, 2 rounds
 *   Self-review: pass at 1a2b3c4, 4 rounds (CTO, <link to the CTO's words>)    past three rounds the CTO decides
 *
 * The line is about one commit. A later commit that changes the pull request's own lines needs another look; an update
 * from main that leaves them alone doesn't. Both commits are read from GitHub as the change they make to main, so
 * neither has to be in this checkout.
 *
 * Needs no line: a change to notes and pictures only (the agent instructions count as code), a revert, a `hotfix`
 * label, dependabot, and a pull request opened before START. This checks the line, not the review: it can't tell
 * whether the reviewers were fresh.
 *
 *   PR=<n> GH_TOKEN=... GITHUB_REPOSITORY=<owner/repo> node scripts/pr-self-review.mjs
 *   node scripts/pr-self-review.mjs --self-test
 */
import { execFileSync } from "node:child_process";

import { mergeGroupPr } from "./merge-group.mjs";

export const START = "2026-12-27T15:00:00Z";
export const MAX_ROUNDS = 3;
/** GitHub lists no more than this many files for a comparison, so a full list may be a cut one. */
export const MAX_FILES = 300;

const INSTRUCTIONS = /(^|\/)(CLAUDE|AGENTS)\.md$|(^|\/)\.claude\//;
const WORDS = /\.(md|png|jpe?g|gif|webp|svg|txt)$/i;

/** Whether a change to this file has to be reviewed. */
export const isReviewed = (path) => INSTRUCTIONS.test(path) || !WORDS.test(path);

const reviewed = (files) => files.filter((file) => isReviewed(file.filename) || (file.previous_filename && isReviewed(file.previous_filename)));

/** `{ sha, rounds, cto }`, or `{ problem }`. */
export function readSelfReview(body) {
  const said = String(body ?? "")
    .split(/\r?\n/)
    .map((text) => text.trim().replace(/^[-*]\s+/, "").replace(/[*`]/g, ""))
    .filter((text) => /^self-review:/i.test(text));
  // A description may also start a paragraph about its review with these words.
  const line = said.find((text) => /^self-review:\s*pass at\b/i.test(text)) ?? said[0];
  if (line === undefined) return { problem: 'the description has no "Self-review:" line' };
  const read = /^self-review:\s*pass at ([0-9a-f]{7,40}),\s*(\d+) rounds?\b(.*)$/i.exec(line);
  if (!read) return { problem: `"${line}" is not "Self-review: pass at <commit>, <n> rounds"` };
  const rounds = Number(read[2]);
  if (rounds < 1) return { problem: "a self-review takes at least one round" };
  const cto = /\bCTO\b.*https:\/\/\S+/i.test(read[3]);
  if (rounds > MAX_ROUNDS && !cto) return { problem: `${rounds} rounds is over the limit of ${MAX_ROUNDS}: split the change, or add "(CTO, <link>)" with the CTO's decision` };
  return { sha: read[1].toLowerCase(), rounds, cto };
}

/** Why this pull request needs no line, or "". */
export function exempt({ body = "", labels = [], author = "", createdAt = "", files = [] }) {
  if (createdAt && createdAt < START) return "opened before the rule began";
  if (/^dependabot(\[bot\])?$/i.test(author)) return "opened by dependabot";
  if (labels.some((label) => label.toLowerCase() === "hotfix")) return "label hotfix";
  if (/^\s*Reverts\s+(\S+\/\S+)?#\d+/im.test(body)) return "a revert";
  if (files.length < MAX_FILES && reviewed(files).length === 0) return "it changes only notes or pictures";
  return "";
}

/** The change a list of files makes: each file's own added and removed lines, wherever main has moved them to. */
export function changeOf(files) {
  const of = ({ filename, previous_filename: from = "", status, patch, sha }) => {
    const lines = typeof patch === "string" ? patch.split("\n").filter((line) => /^[+-]/.test(line)).join("\n") : `blob ${sha}`;
    return JSON.stringify([filename, from, status, lines]);
  };
  return reviewed(files).map(of).sort();
}

/** What is wrong, or "" when it passes. `compare(sha)` → the files a commit changes against main. */
export function selfReviewProblem(pull, compare) {
  if (exempt(pull)) return "";
  const read = readSelfReview(pull.body);
  if (read.problem) return read.problem;
  if (pull.head.toLowerCase().startsWith(read.sha)) return "";
  const then = compare(read.sha);
  if (then === null) return `the reviewed commit ${read.sha} is not in this repository`;
  if (then.length >= MAX_FILES || pull.files.length >= MAX_FILES) return `the review was at ${read.sha} and the head is ${pull.head.slice(0, 8)}; a change this big has to be reviewed at its head`;
  const before = changeOf(then);
  const now = changeOf(pull.files);
  if (before.join("\n") === now.join("\n")) return "";
  const names = [...new Set([...before.filter((x) => !now.includes(x)), ...now.filter((x) => !before.includes(x))].map((x) => JSON.parse(x)[0]))];
  return `the code changed after the review at ${read.sha} (${names.slice(0, 3).join(", ")}${names.length > 3 ? ", ..." : ""})`;
}

const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));

function selfTest() {
  const file = (filename, patch = "@@ -1 +1 @@\n-a\n+b", rest = {}) => ({ filename, status: "modified", patch, sha: "s", ...rest });
  const code = [file("apps/mcp/src/x.js")];
  const head = "1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d";
  const pull = (rest = {}) => ({ body: "Self-review: pass at 1a2b3c4, 2 rounds", head, files: code, createdAt: "2027-01-05T00:00:00Z", author: "a", labels: [], ...rest });
  const never = () => {
    throw new Error("compared when it had no need to");
  };
  const at = (body, files, now = code) => selfReviewProblem(pull({ body, files: now }), () => files);
  const old = "Self-review: pass at 9999999, 1 round";
  const cases = [
    ["a pass at the head passes", selfReviewProblem(pull(), never) === ""],
    ["bold, bullet and code pass", selfReviewProblem(pull({ body: "- **Self-review:** pass at `1a2b3c4`, 1 round" }), never) === ""],
    ["a paragraph about the review doesn't hide the line", selfReviewProblem(pull({ body: "Self-review: I looked twice.\n\nSelf-review: pass at 1a2b3c4, 1 round" }), never) === ""],
    ["no line fails", selfReviewProblem(pull({ body: "Follows: none" }), never).includes("no \"Self-review:\"")],
    ["words with no commit fail", selfReviewProblem(pull({ body: "Self-review: looks good" }), never) !== ""],
    ["a failed review fails", selfReviewProblem(pull({ body: "Self-review: fail at 1a2b3c4, 2 rounds" }), never) !== ""],
    ["no rounds fails", selfReviewProblem(pull({ body: "Self-review: pass at 1a2b3c4, 0 rounds" }), never) !== ""],
    ["a fourth round fails", selfReviewProblem(pull({ body: "Self-review: pass at 1a2b3c4, 4 rounds" }), never).includes("limit")],
    ["the CTO can pass a fourth, with a link", selfReviewProblem(pull({ body: "Self-review: pass at 1a2b3c4, 4 rounds (CTO, https://context.lc/x)" }), never) === ""],
    ["the CTO's name alone can't", selfReviewProblem(pull({ body: "Self-review: pass at 1a2b3c4, 4 rounds (CTO said so)" }), never) !== ""],
    ["a new commit that changes the code fails", at(old, [file("apps/mcp/src/x.js", "@@ -1 +1 @@\n-a\n+c")]).includes("x.js")],
    ["a file added after the review fails", at(old, code, [...code, file("apps/mcp/src/y.js")]).includes("y.js")],
    ["a file taken out after the review fails", at(old, [...code, file("apps/mcp/src/y.js")]).includes("y.js")],
    ["an update from main passes", at(old, [file("apps/mcp/src/x.js", "@@ -90 +90 @@ fn\n z\n-a\n+b")]) === ""],
    ["a note edited after the review passes", at(old, code, [...code, file("docs/staging.md")]) === ""],
    ["a file too big to show is compared by its content", at(old, [file("a.json", undefined, { patch: undefined, sha: "1" })], [file("a.json", undefined, { patch: undefined, sha: "2" })]) !== ""],
    ["an unknown commit fails", at(old, null).includes("not in this repository")],
    ["a list GitHub may have cut fails", at(old, Array(MAX_FILES).fill(code[0])).includes("this big")],
    ["notes and pictures need no line", selfReviewProblem(pull({ body: "", files: [file("docs/staging.md"), file("docs/a.png")] }), never) === ""],
    ["the agent instructions need one", selfReviewProblem(pull({ body: "", files: [file("CLAUDE.md")] }), never) !== ""],
    ["code renamed to a note needs one", selfReviewProblem(pull({ body: "", files: [file("docs/a.md", "", { previous_filename: "apps/a.js", status: "renamed" })] }), never) !== ""],
    ["a cut list is never notes only", selfReviewProblem(pull({ body: "", files: Array(MAX_FILES).fill(file("docs/a.md")) }), never) !== ""],
    ["a revert needs no line", selfReviewProblem(pull({ body: "Reverts #12" }), never) === "" && selfReviewProblem(pull({ body: "Reverts Supa-Media/context#12" }), never) === ""],
    ["talking about a revert does", selfReviewProblem(pull({ body: "This reverts the idea in #12" }), never) !== ""],
    ["a hotfix needs no line", selfReviewProblem(pull({ body: "", labels: ["hotfix"] }), never) === ""],
    ["another label does", selfReviewProblem(pull({ body: "", labels: ["trivial"] }), never) !== ""],
    ["dependabot needs no line", selfReviewProblem(pull({ body: "", author: "dependabot[bot]" }), never) === ""],
    ["one opened before the rule needs no line", selfReviewProblem(pull({ body: "", createdAt: "2026-12-27T14:59:59Z" }), never) === ""],
  ];
  const failed = cases.filter(([, ok]) => !ok).map(([name]) => name);
  if (failed.length > 0) {
    console.error(`pr-self-review self-test failed: ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log(`pr-self-review: self-test passed (${cases.length} cases).`);
}

function main() {
  const { PR, MERGE_GROUP_REF, GH_TOKEN, GITHUB_REPOSITORY: repo } = process.env;
  const number = PR || mergeGroupPr(MERGE_GROUP_REF);
  if (!number || !GH_TOKEN || !repo) return console.log("pr-self-review: no pull request to read; nothing to check.");
  // Any read that fails throws, so the check fails: "couldn't tell" is never a pass.
  const live = gh(`repos/${repo}/pulls/${number}`);
  const compare = (sha) => {
    try {
      return gh(`repos/${repo}/compare/${encodeURIComponent(live.base.ref)}...${sha}`).files;
    } catch (error) {
      if (/HTTP 404/.test(String(error.stderr))) return null;
      throw error;
    }
  };
  const files = compare(live.head.sha);
  if (files === null) throw new Error("GitHub does not know the pull request's own head");
  const pull = {
    body: live.body ?? "",
    head: live.head.sha,
    createdAt: live.created_at,
    author: live.user?.login ?? "",
    labels: live.labels.map((label) => label.name),
    files,
  };
  const why = exempt(pull);
  if (why) return console.log(`pr-self-review: needs no line (${why}).`);
  const problem = selfReviewProblem(pull, compare);
  if (!problem) return console.log("pr-self-review: the self-review line is in order.");
  console.error(`::error::${problem}.`);
  console.error(
    [
      "Start two fresh subagents as reviewers with the code guide (resources/engineering/code-guide.md in @supa), fix what",
      'they find, and repeat until neither finds a broken rule. Then add "Self-review: pass at <commit>, <n> rounds".',
      "A description edit re-runs this guard. Why: docs/decisions/repository-and-review.md, Builders review their own code.",
    ].join("\n"),
  );
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--self-test")) selfTest();
  else main();
}
