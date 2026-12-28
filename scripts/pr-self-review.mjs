#!/usr/bin/env node
/**
 * A pull request that changes code says its builder's self-review passed, and on which commit (Seyi, 2026-12-27: the
 * self-review replaces the other bot's code approval; docs/decisions/repository-and-review.md, "Builders review their
 * own code"; `@supa` SUPA-494). The rules and how to run it are in `resources/engineering/code-guide.md` in @supa.
 *
 *   Self-review: pass at 1a2b3c4, 2 rounds
 *   Self-review: pass at 1a2b3c4, 4 rounds (CTO, <link to the CTO's words>)    past three rounds the CTO decides
 *
 * A change to a file that decides who can see a note, or who may act for a person (`isAccess`), also needs a bot that
 * did not write it (Seyi, 2026-12-27). It has 30 minutes from the ask, and then the CTO decides:
 *
 *   Access review: pass at 1a2b3c4, Bug Basher (<link to what it said>)
 *
 * Each line is about one commit. The check puts that commit on the main this head is built on, as git would, and fails
 * when the result is not the head. So an update from main keeps the pass, and so does a rebase, unless a conflict had
 * to be settled by hand or main has reverted a change to the same file since; any other difference is a change nobody
 * reviewed. For the access line only access files count.
 *
 * Needs neither line: a change to notes and pictures only (`isReviewed`); a "Reverts #N" that is exactly the undoing of #N;
 * and, for three days after this file reaches main, a pull request opened before it did.
 *
 * It checks the lines, not the reviews: it can't tell whether the reviewers were fresh, who the bot was or what they said.
 *
 *   PR=<n> GH_TOKEN=... GITHUB_REPOSITORY=<owner/repo> node scripts/pr-self-review.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeGroupPr } from "./merge-group.mjs";
import { isRevertSubject } from "./revert-red-main.mjs";

const ITSELF = "scripts/pr-self-review.mjs";
const LIST = "scripts/pr-access-paths.json";
/** How long a pull request opened before the rule may still merge without the line. */
const GRACE_MS = 3 * 24 * 60 * 60 * 1000;
export const MAX_ROUNDS = 3;

const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
const NOTE = /^docs\/.*\.md$|(^|\/)(README|CONTRIBUTING|CHANGELOG)\.md$/;

/** Whether a change to this file is reviewed. Other Markdown, and anything under `.claude/`, is instructions something runs. */
export const isReviewed = (path) => /(^|\/)\.claude\//.test(path) || (!NOTE.test(path) && !PICTURE.test(path));

/**
 * The main files that decide who can see or write a note, or who may act with a person's access, and this script and its
 * list. The CTO owns it. A folder ends in "/".
 */
export const ACCESS_PATHS = JSON.parse(readFileSync(new URL("./pr-access-paths.json", import.meta.url), "utf8"));

/** Whether a change to this file needs a second bot. */
export const isAccess = (path, paths = ACCESS_PATHS) => isReviewed(path) && paths.some((listed) => (listed.endsWith("/") ? path.startsWith(listed) : path === listed));

/** The description's line that starts with `label`, or undefined. */
function lineOf(body, label) {
  const said = String(body ?? "")
    .split(/\r?\n/)
    .map((text) => text.trim().replace(/^[-*]\s+/, "").replace(/[*`]/g, ""))
    .filter((text) => text.toLowerCase().startsWith(`${label}:`));
  // The newest pass is the last one. A description may also start a paragraph about its review with these words.
  return said.findLast((text) => /^[\w -]+:\s*pass at\b/i.test(text)) ?? said[0];
}

/** `{ sha }`, or `{ problem }`. */
export function readAccessReview(body) {
  const line = lineOf(body, "access review");
  if (line === undefined) return { problem: 'the description has no "Access review:" line' };
  const read = /^access review:\s*pass at ([0-9a-f]{7,40}),\s*[^\s(].*\(.*https:\/\/\S+/i.exec(line);
  return read ? { sha: read[1].toLowerCase() } : { problem: `"${line.slice(0, 80)}" is not "Access review: pass at <commit>, <bot> (<link>)"` };
}

/** `{ sha, rounds }`, or `{ problem }`. */
export function readSelfReview(body) {
  const line = lineOf(body, "self-review");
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
    const full = gh(`repos/${repo}/commits/${sha}`).sha;
    // GitHub also answers for a branch, which moves, that is named like a commit.
    return full.startsWith(sha) ? full : null;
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
  /** Git's own merge of `ours` and `theirs`, by the merge rules in `onto`'s .gitattributes: its files, and those in conflict. */
  const merge = (ours, theirs, onto, ...options) => {
    let said;
    try {
      said = git(`--attr-source=${onto}`, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", ...options, ours, theirs);
    } catch (error) {
      if (error.status !== 1) throw error;
      said = error.stdout;
    }
    const [tree, ...conflicts] = said.split("\0");
    return { tree, conflicts: reviewed(conflicts) };
  };
  /**
   * The reviewed files that `head` holds differently from that merge. A file in conflict always counts: git may leave
   * one side of it there with no marks.
   */
  const strays = (ours, theirs, head, onto) => {
    const { tree, conflicts } = merge(ours, theirs, onto);
    return [...new Set([...conflicts, ...unlike(tree, head)])];
  };
  /** How often each line stands in a file, and the file's mode. Null when it isn't there. */
  const linesIn = (tree, path) => {
    const mode = git("ls-tree", tree, "--", path).split(" ")[0];
    if (!mode) return null;
    const counts = new Map();
    for (const line of git("show", `${tree}:${path}`).split("\n")) counts.set(line, (counts.get(line) ?? 0) + 1);
    return { mode, lines: [...counts.keys()], count: (line) => counts.get(line) ?? 0 };
  };
  /**
   * Whether `head` is `onto` with the commit `undone` taken back out. A list merged by union is judged by its lines, in
   * any order: git may keep lines of `undone`'s when another was added beside them, and `head` may leave all those out.
   */
  const undoes = (undone, onto, head) => {
    const { tree, conflicts } = merge(`${undone}^`, onto, onto, `--merge-base=${undone}`);
    return conflicts.length === 0 && unlike(tree, head).every((path) => {
      if (!git("check-attr", `--source=${onto}`, "merge", "--", path).endsWith(": merge: union")) return false;
      const files = [tree, head, onto, `${undone}^`, undone].map((at) => linesIn(at, path));
      if (files.includes(null) || files[1].mode !== files[0].mode) return false;
      const [merged, its, now, before, after] = files.map(({ count }) => count);
      const undoing = (line) => Math.max(0, now(line) - after(line) + before(line));
      const all = files.flatMap(({ lines }) => lines);
      return [merged, undoing].some((right) => all.every((line) => its(line) === right(line)));
    });
  };
  /** Whether `commit` is in the history of `onto`. */
  const holds = (onto, commit) => git("rev-list", "-1", commit, `^${onto}`) === "";
  /** The files in commits on the base that are named "Revert ..." and are newer than `ours`. Another name isn't seen. */
  const undoneSince = (ours) => {
    const newer = git("log", "--format=%H %s", `${ours}..base`).split("\n").map((line) => [line.slice(0, 40), line.slice(41)]);
    const reverts = newer.filter(([, subject]) => isRevertSubject(subject));
    return reverts.flatMap(([sha]) => reviewed(git("diff-tree", "-r", "--no-commit-id", "--name-only", "-z", sha).split("\0")));
  };
  /** The access list as `onto` has it: a change can add to the list for itself, but not take a file off. */
  const listAt = (onto) => (git("ls-tree", "--name-only", onto, "--", LIST) === "" ? [] : JSON.parse(git("show", `${onto}:${LIST}`)));
  return { git, strays, undoes, unlike, holds, undoneSince, listAt };
}

const revertsIn = (body) => [...String(body ?? "").matchAll(/^\s*(?:[-*]\s+)?Reverts\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/gim)].map(([, number]) => number);

/**
 * Whether the description says "Reverts #N" and the head is exactly #N taken back out of the main it is built on. Not
 * when #N was a revert itself: undoing that puts back what somebody took out.
 */
function isExactRevert({ undoes, holds }, repo, body, onto, head) {
  const named = revertsIn(body);
  if (named.length !== 1) return false;
  const { merged_at: at, merge_commit_sha: undone, body: its, title: title } = gh(`repos/${repo}/pulls/${named[0]}`);
  if (!at || revertsIn(its).length > 0 || /^revert\b/i.test(title ?? "") || !holds(onto, undone)) return false;
  return undoes(undone, onto, head);
}

/** `{ why }` when the pull request needs no line or has the right one, or `{ problem }`. */
function verdict(repo, live, dir) {
  const url = `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${repo}`;
  const head = live.head.sha;
  const read = readSelfReview(live.body);
  const second = readAccessReview(live.body);
  const at = read.problem ? null : fullSha(repo, read.sha);
  const secondAt = second.problem ? null : fullSha(repo, second.sha);
  const history = historyIn(dir, url, [`+refs/heads/${live.base.ref}:refs/heads/base`, head, ...[at, secondAt].filter(Boolean)]);
  const onto = history.git("merge-base", "base", head);
  const changed = history.unlike(onto, head);
  if (changed.length === 0) return { why: "it changes only notes or pictures" };
  const listed = [...ACCESS_PATHS, ...history.listAt(onto)];
  const decides = (path) => isAccess(path, listed);
  const access = changed.filter(decides);
  // Git would carry a change that main took back out since its review straight in again.
  for (const [sha, mine] of [[at, changed], [secondAt, access]]) {
    const back = sha && mine.length > 0 ? history.undoneSince(sha).filter((path) => mine.includes(path)) : [];
    if (back.length > 0) return { problem: `main reverted a change to ${some([...new Set(back)])} after the review at ${sha.slice(0, 8)}: update this branch from main, then review it again` };
  }
  const stale =
    (!read.problem && staleness(history, read.sha, at, onto, head)) ||
    (access.length > 0 && !second.problem && staleness(history, second.sha, secondAt, onto, head, decides));
  if (stale) return { problem: stale };
  const missing = read.problem ?? (access.length > 0 && second.problem ? `${second.problem}, and ${some(access)} decides who can see or do what` : undefined);
  if (missing === undefined) return { why: `reviewed at ${read.sha}${access.length > 0 ? `, and by a second bot at ${second.sha}` : ""}` };
  const landed = gh(`repos/${repo}/commits?path=${ITSELF}&sha=main&per_page=100`).at(-1)?.commit.committer.date;
  if (inGrace(live.created_at, landed)) return { why: "opened before the rule" };
  if (isExactRevert(history, repo, live.body, onto, head)) return { why: "an exact revert" };
  return { problem: missing };
}

const some = (names) => `${names.slice(0, 3).join(", ")}${names.length > 3 ? ", ..." : ""}`;

/** What is wrong with a pass at `sha` (`at` in full, null when unknown) for this head, or undefined. `counts` picks files. */
function staleness({ strays }, sha, at, onto, head, counts = () => true) {
  if (at === null) return `the reviewed commit ${sha} is not in this repository`;
  // Lines that both sides added to a union-merged list come in one order from a merge and in the other from a rebase.
  const [merged, rebased] = [strays(at, onto, head, onto), strays(onto, at, head, onto)];
  const names = merged.filter((path) => rebased.includes(path) && counts(path));
  return names.length > 0 ? `the change is not the one reviewed at ${sha} (${some(names)})` : undefined;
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
      "Start fresh subagents as reviewers with the code guide (resources/engineering/code-guide.md in @supa), fix what",
      'they find, and repeat until none finds a serious one. Then add "Self-review: pass at <commit>, <n> rounds".',
      'A missing "Access review:" line: ask another engineering bot. After 30 minutes with no answer, ask the CTO.',
      "A file named above that isn't this change's own: main, or a layer under this one, has changed. Update this branch",
      "from main. If a layer under it is still open, update that layer first.",
      "A description edit re-runs this guard. Why: docs/decisions/repository-and-review.md, Builders review their own code.",
    ].join("\n"),
  );
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
