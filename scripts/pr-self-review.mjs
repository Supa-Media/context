#!/usr/bin/env node
/**
 * A pull request that changes code says its builder's self-review passed, and on which commit (Seyi, 2026-12-27: the
 * self-review replaces the other bot's code approval; docs/decisions/repository-and-review.md, "Builders review their
 * own code"; `@supa` SUPA-494). The rules and how to run it are in `resources/engineering/code-guide.md` in @supa.
 *
 *   Self-review: pass at 1a2b3c4, 2 rounds
 *   Self-review: pass at 1a2b3c4, 4 rounds (CTO, <link to the CTO's words>)    past three rounds the CTO decides
 *
 * The line is about one commit. The check puts that commit on the main this head is built on, as git would, and fails
 * when the result is not the head. So an update from main keeps the pass, and so does a rebase, unless a conflict had
 * to be settled by hand; any other difference is a change nobody reviewed.
 *
 * Needs no line: a change to notes and pictures only (`isReviewed`); a "Reverts #N" that is exactly the undoing of #N;
 * and, for three days after this file reaches main, a pull request opened before it did.
 *
 * It checks the line, not the review: it can't tell whether the reviewers were fresh or what they said.
 *
 *   PR=<n> GH_TOKEN=... GITHUB_REPOSITORY=<owner/repo> node scripts/pr-self-review.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeGroupPr } from "./merge-group.mjs";

const ITSELF = "scripts/pr-self-review.mjs";
/** How long a pull request opened before the rule may still merge without the line. */
const GRACE_MS = 3 * 24 * 60 * 60 * 1000;
export const MAX_ROUNDS = 3;

const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
const NOTE = /^docs\/.*\.md$|(^|\/)(README|CONTRIBUTING|CHANGELOG)\.md$/;

/** Whether a change to this file is reviewed. Other Markdown is often instructions that something runs. */
export const isReviewed = (path) => !NOTE.test(path) && !PICTURE.test(path);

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

/** Whether a pull request opened at `createdAt` is still excused. `landedAt` is undefined before the rule reaches main. */
export function inGrace(createdAt, landedAt, now = Date.now()) {
  if (landedAt === undefined) return true;
  return Date.parse(createdAt) < Date.parse(landedAt) && now < Date.parse(landedAt) + GRACE_MS;
}

const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));

/** The full id of a commit GitHub knows, or null. It answers 422 for one it doesn't. */
function fullSha(repo, sha) {
  try {
    return gh(`repos/${repo}/commits/${sha}`).sha;
  } catch (error) {
    if (/HTTP (404|422)/.test(String(error.stderr))) return null;
    throw error;
  }
}

/** The repository's history in a folder of its own: commits now, files only when a merge needs them. */
function historyIn(dir, url, commits) {
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).trim();
  git("init", "-q", "--bare");
  git("remote", "add", "origin", url);
  git("config", "remote.origin.promisor", "true");
  git("config", "remote.origin.partialclonefilter", "tree:0");
  git("fetch", "-q", "--no-tags", "--filter=tree:0", "origin", ...commits);
  const reviewed = (paths) => paths.filter((path) => path && isReviewed(path));
  const unlike = (one, other) => reviewed(git("diff", "--no-renames", "--name-only", "-z", one, other).split("\0"));
  /**
   * The reviewed files that `head` holds differently from git's own merge of `ours` into `onto`, by the merge rules in
   * `onto`'s .gitattributes. A file in conflict always counts: git may leave one side of it there with no marks.
   */
  const strays = (ours, onto, head, ...options) => {
    let said;
    try {
      said = git(`--attr-source=${onto}`, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", ...options, ours, onto);
    } catch (error) {
      if (error.status !== 1) throw error;
      said = error.stdout;
    }
    const [tree, ...conflicts] = said.split("\0");
    return [...new Set([...reviewed(conflicts), ...unlike(tree, head)])];
  };
  return { git, strays, unlike };
}

const revertsIn = (body) => [...String(body ?? "").matchAll(/^\s*(?:[-*]\s+)?Reverts\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/gim)].map(([, number]) => number);

/**
 * Whether the description says "Reverts #N" and the head is exactly #N taken back out of the main it is built on. Not
 * when #N was a revert itself: undoing that puts back what somebody took out.
 */
function isExactRevert({ strays }, repo, body, onto, head) {
  const named = revertsIn(body);
  if (named.length !== 1) return false;
  const { merged_at: at, merge_commit_sha: undone, body: its } = gh(`repos/${repo}/pulls/${named[0]}`);
  return Boolean(at) && revertsIn(its).length === 0 && strays(`${undone}^`, onto, head, `--merge-base=${undone}`).length === 0;
}

/** `{ why }` when the pull request needs no line or has the right one, or `{ problem }`. */
function verdict(repo, live, dir) {
  const url = `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${repo}`;
  const head = live.head.sha;
  const read = readSelfReview(live.body);
  const at = read.problem ? null : fullSha(repo, read.sha);
  const history = historyIn(dir, url, [`+refs/heads/${live.base.ref}:refs/heads/base`, head, ...(at ? [at] : [])]);
  const onto = history.git("merge-base", "base", head);
  if (history.unlike(onto, head).length === 0) return { why: "it changes only notes or pictures" };
  if (read.problem) {
    const landed = gh(`repos/${repo}/commits?path=${ITSELF}&sha=main&per_page=100`).at(-1)?.commit.committer.date;
    if (inGrace(live.created_at, landed)) return { why: "opened before the rule" };
    if (isExactRevert(history, repo, live.body, onto, head)) return { why: "an exact revert" };
    return read;
  }
  if (at === null) return { problem: `the reviewed commit ${read.sha} is not in this repository` };
  const names = history.strays(at, onto, head);
  if (names.length === 0) return { why: `reviewed at ${read.sha}` };
  return { problem: `the change is not the one reviewed at ${read.sha} (${names.slice(0, 3).join(", ")}${names.length > 3 ? ", ..." : ""})` };
}

function main() {
  const { PR, MERGE_GROUP_REF, GH_TOKEN, GITHUB_REPOSITORY: repo } = process.env;
  const number = PR || mergeGroupPr(MERGE_GROUP_REF);
  if (!number) return console.log("pr-self-review: no pull request to read; nothing to check.");
  if (!GH_TOKEN || !repo) throw new Error("GH_TOKEN and GITHUB_REPOSITORY are needed to read a pull request");
  const dir = mkdtempSync(join(tmpdir(), "pr-self-review-"));
  let said;
  try {
    // A read that fails throws, so the check fails: "couldn't tell" is never a pass.
    said = verdict(repo, gh(`repos/${repo}/pulls/${number}`), dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!said.problem) return console.log(`pr-self-review: in order (${said.why}).`);
  console.error(`::error::${said.problem}.`);
  console.error(
    [
      "Start three fresh subagents as reviewers with the code guide (resources/engineering/code-guide.md in @supa), fix what",
      'they find, and repeat until neither finds a broken rule. Then add "Self-review: pass at <commit>, <n> rounds".',
      "A description edit re-runs this guard. Why: docs/decisions/repository-and-review.md, Builders review their own code.",
    ].join("\n"),
  );
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
