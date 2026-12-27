#!/usr/bin/env node
/**
 * A pull request that changes code says its builder's self-review passed, and on which commit (Seyi, 2026-12-27: the
 * self-review replaces the other bot's code approval; docs/decisions/repository-and-review.md, "Builders review their
 * own code"; `@supa` SUPA-494). The rules and how to run it are in `resources/engineering/code-guide.md` in @supa.
 *
 *   Self-review: pass at 1a2b3c4, 2 rounds
 *   Self-review: pass at 1a2b3c4, 4 rounds (CTO, <link to the CTO's words>)    past three rounds the CTO decides
 *
 * The line is about one commit. The check compares what that commit changes with what the head changes, each against
 * the branch it merges into, and fails when they differ: a line added, taken out, reworded or moved. An update from
 * that branch keeps the pass unless it changed lines right beside the pull request's own, or a file too big for GitHub
 * to show. When a lower layer of a stack has landed, its files no longer count.
 *
 * Needs no line: a change to notes and pictures only (`isReviewed`), a `hotfix` label (something is broken now; the
 * review follows within a day), dependabot, and, for three days, a pull request opened before START.
 *
 * It checks the line, not the review: it can't tell whether the reviewers were fresh or what they said.
 *
 *   PR=<n> GH_TOKEN=... GITHUB_REPOSITORY=<owner/repo> node scripts/pr-self-review.mjs
 */
import { execFileSync } from "node:child_process";

import { mergeGroupPr } from "./merge-group.mjs";

export const START = "2026-12-27T15:00:00Z";
/** How long a pull request opened before START may still merge on the approval it already has. */
const GRACE_MS = 3 * 24 * 60 * 60 * 1000;
export const MAX_ROUNDS = 3;
/** GitHub lists no more than this many files for a comparison, so a full list may be a cut one. */
export const MAX_FILES = 300;

const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
const NOTE = /^docs\/.*\.md$|(^|\/)(README|CONTRIBUTING|CHANGELOG)\.md$/;

/** Whether a change to this file is reviewed. Markdown outside docs is often instructions that something runs. */
export const isReviewed = (path) => !NOTE.test(path) && !PICTURE.test(path);

const reviewed = (files) => files.filter((file) => isReviewed(file.filename) || (file.previous_filename && isReviewed(file.previous_filename)));

/** `{ sha, rounds }`, or `{ problem }`. */
export function readSelfReview(body) {
  const said = String(body ?? "")
    .split(/\r?\n/)
    .map((text) => text.trim().replace(/^[-*]\s+/, "").replace(/[*`]/g, ""))
    .filter((text) => /^self-review:/i.test(text));
  // A description may also start a paragraph about its review with these words.
  const line = said.find((text) => /^self-review:\s*pass at\b/i.test(text)) ?? said[0];
  if (line === undefined) return { problem: 'the description has no "Self-review:" line' };
  const read = /^self-review:\s*pass at ([0-9a-f]{7,40}),\s*(\d+) rounds?\b(.*)$/i.exec(line);
  if (!read) return { problem: `"${line.slice(0, 80)}" is not "Self-review: pass at <commit>, <n> rounds"` };
  const rounds = Number(read[2]);
  if (rounds < 1) return { problem: "a self-review takes at least one round" };
  if (rounds > MAX_ROUNDS && !/\bCTO\b.*https:\/\/\S+/i.test(read[3])) {
    return { problem: `${rounds} rounds is over the limit of ${MAX_ROUNDS}: split the change, or add "(CTO, <link>)" with the CTO's decision` };
  }
  return { sha: read[1].toLowerCase(), rounds };
}

/** Why this pull request needs no line, or "". */
export function exempt({ labels, author, createdAt, files }, now = Date.now()) {
  if (createdAt < START && now < Date.parse(START) + GRACE_MS) return "opened before the rule began";
  if (author === "dependabot[bot]") return "opened by dependabot";
  if (labels.some((label) => label.toLowerCase() === "hotfix")) return "label hotfix";
  if (files.length < MAX_FILES && reviewed(files).length === 0) return "it changes only notes or pictures";
  return "";
}

/** One file's change in words that stay the same when the file only moves down: its patch without the line numbers. */
function changeTo({ status, previous_filename: from = "", patch, sha }) {
  const lines = typeof patch === "string" ? patch.replace(/^@@ .*$/gm, "@@") : `blob ${sha}`;
  return JSON.stringify([status, from, lines]);
}

/**
 * The files whose change differs between the reviewed commit and the head. `blobAtHead(path)` → the file's blob id at
 * the head, or undefined: a file only the reviewed commit changes has already landed when the head holds the same bytes.
 */
export function changedSince(then, now, blobAtHead) {
  const before = new Map(reviewed(then).map((file) => [file.filename, file]));
  const after = new Map(reviewed(now).map((file) => [file.filename, file]));
  const names = [...new Set([...before.keys(), ...after.keys()])];
  return names.filter((name) => {
    const was = before.get(name);
    const is = after.get(name);
    if (was && is) return changeTo(was) !== changeTo(is);
    if (is) return true;
    return blobAtHead(name) !== (was.status === "removed" ? undefined : was.sha);
  });
}

const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));

/** The files a commit changes against the branch the pull request merges into, or null when GitHub has no such commit. */
function comparison(repo, base, sha) {
  try {
    return gh(`repos/${repo}/compare/${encodeURIComponent(base)}...${sha}`).files;
  } catch (error) {
    if (/HTTP 404/.test(String(error.stderr))) return null;
    throw error;
  }
}

/** Every file at a commit: path → blob id. */
function blobsAt(repo, sha) {
  const { tree, truncated } = gh(`repos/${repo}/git/trees/${sha}?recursive=1`);
  if (truncated) throw new Error("GitHub cut the list of files at the head");
  return new Map(tree.map(({ path, sha: blob }) => [path, blob]));
}

/** What is wrong with a pull request that needs the line, or "". */
function problemWith(repo, live, files) {
  const head = live.head.sha;
  const read = readSelfReview(live.body);
  if (read.problem) return read.problem;
  if (head.startsWith(read.sha)) return "";
  const then = comparison(repo, live.base.ref, read.sha);
  if (then === null) return `the reviewed commit ${read.sha} is not in this repository`;
  if (then.length >= MAX_FILES || files.length >= MAX_FILES) return `the review was at ${read.sha}, not the head; a change this big is reviewed at its head`;
  let blobs;
  const names = changedSince(then, files, (path) => (blobs ??= blobsAt(repo, head)).get(path));
  if (names.length === 0) return "";
  return `the change is not the one reviewed at ${read.sha} (${names.slice(0, 3).join(", ")}${names.length > 3 ? ", ..." : ""})`;
}

function main() {
  const { PR, MERGE_GROUP_REF, GH_TOKEN, GITHUB_REPOSITORY: repo } = process.env;
  const number = PR || mergeGroupPr(MERGE_GROUP_REF);
  if (!number) return console.log("pr-self-review: no pull request to read; nothing to check.");
  if (!GH_TOKEN || !repo) throw new Error("GH_TOKEN and GITHUB_REPOSITORY are needed to read a pull request");
  // A read that fails throws, so the check fails: "couldn't tell" is never a pass.
  const live = gh(`repos/${repo}/pulls/${number}`);
  const files = comparison(repo, live.base.ref, live.head.sha);
  if (files === null) throw new Error("GitHub does not know the pull request's own head");
  const why = exempt({ labels: live.labels.map(({ name }) => name), author: live.user?.login, createdAt: live.created_at, files });
  if (why) return console.log(`pr-self-review: needs no line (${why}).`);
  const problem = problemWith(repo, live, files);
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

if (import.meta.url === `file://${process.argv[1]}`) main();
