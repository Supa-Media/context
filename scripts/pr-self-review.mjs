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
 * to be settled by hand; any other difference is a change nobody reviewed. For the access line only access files count.
 *
 * Needs neither line: a change to notes and pictures only (`isReviewed`); a "Reverts #N" that is exactly the undoing of #N;
 * and, for three days after this file reaches main, a pull request opened before it did.
 *
 * It checks the lines, not the reviews: it can't tell whether the reviewers were fresh, who the bot was or what they said.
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

/**
 * The main files that decide who can see or write a note, or who may act with a person's access. The CTO owns the list
 * (it began as groups R1 and R2 of `bots/seyi/torvalds/risky-list.md` in @supa). A folder ends in "/". This script is on
 * it, so nobody takes a file off and changes that file with no second bot.
 */
const under = (folder, names) => names.split(" ").map((name) => `${folder}/${name}`);
export const ACCESS_PATHS = [
  ITSELF,
  ...under("apps/mcp/src", "http/mailRunDoor.js http/texDoorSessions.js privacy/ session.js sessionPayload.js tools/seatRun.js"),
  ...under("apps/mcp/src/workspaceStore", "access.js accessDrop.js accessMove.js accessRows.js accessSockets.js accessTopics.js accessWatch.js accessWrite.js"),
  ...under("apps/mcp/src/workspaceStore", "grantView.js members.js noteVisibility.js orgChart.js orgLive.js orgTables.js searchAuthorize.js serveAccess.js shareTokens.js"),
  ...under("apps/convex/functions/lib", "accessHandOff/ authorizations/ gatewayAuth.ts gatewayRoutes/flagConnections.ts grants/ privacy.ts shares/ workspaceAuth.ts"),
  ...under("apps/convex/functions/lib", "featureFlagPeople.ts flagConnections.ts grantedNames.ts outsideGrants.ts staffAccounts.ts"),
];
const TEST = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[a-z]+$/;

/** Whether a change to this file needs a second bot. */
export const isAccess = (path) => isReviewed(path) && !TEST.test(path) && ACCESS_PATHS.some((listed) => (listed.endsWith("/") ? path.startsWith(listed) : path === listed));

/** The description's line that starts with `label`, or undefined. */
function lineOf(body, label) {
  const said = String(body ?? "")
    .split(/\r?\n/)
    .map((text) => text.trim().replace(/^[-*]\s+/, "").replace(/[*`]/g, ""))
    .filter((text) => text.toLowerCase().startsWith(`${label}:`));
  // A description may also start a paragraph about its review with these words.
  return said.find((text) => /^[\w -]+:\s*pass at\b/i.test(text)) ?? said[0];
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
  /** Whether `commit` is in the history of `onto`. */
  const holds = (onto, commit) => git("rev-list", "-1", commit, `^${onto}`) === "";
  /** The files taken back out of `onto`, by a commit whose subject starts with "Revert", since `ours` left it. */
  const undoneSince = (ours, onto) => {
    const reverts = git("log", "-i", "--format=%H", "--grep=^revert", `${ours}..${onto}`).split("\n").filter(Boolean);
    return reverts.flatMap((sha) => reviewed(git("diff-tree", "-r", "--no-commit-id", "--no-renames", "--name-only", "-z", sha).split("\0")));
  };
  return { git, strays, unlike, holds, undoneSince };
}

const revertsIn = (body) => [...String(body ?? "").matchAll(/^\s*(?:[-*]\s+)?Reverts\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/gim)].map(([, number]) => number);

/**
 * Whether the description says "Reverts #N" and the head is exactly #N taken back out of the main it is built on. Not
 * when #N was a revert itself: undoing that puts back what somebody took out.
 */
function isExactRevert({ strays, holds }, repo, body, onto, head) {
  const named = revertsIn(body);
  if (named.length !== 1) return false;
  const { merged_at: at, merge_commit_sha: undone, body: its, title: title } = gh(`repos/${repo}/pulls/${named[0]}`);
  if (!at || revertsIn(its).length > 0 || /^revert\b/i.test(title ?? "") || !holds(onto, undone)) return false;
  return strays(`${undone}^`, onto, head, `--merge-base=${undone}`).length === 0;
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
  const access = changed.filter(isAccess);
  // Git would carry a change that main took back out since the review straight in again.
  const back = at ? history.undoneSince(at, onto).filter((path) => changed.includes(path)) : [];
  if (back.length > 0) return { problem: `main took a change to ${some([...new Set(back)])} back out after the review at ${read.sha}, so it needs a new one` };
  const stale =
    (!read.problem && staleness(history, read.sha, at, onto, head)) ||
    (access.length > 0 && !second.problem && staleness(history, second.sha, secondAt, onto, head, isAccess));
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
  const names = strays(at, onto, head).filter(counts);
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
      'they find, and repeat until none finds a broken rule. Then add "Self-review: pass at <commit>, <n> rounds".',
      'A missing "Access review:" line: ask another engineering bot. After 30 minutes with no answer, ask the CTO.',
      "A file named here that isn't this change's own: a lower layer landed, so update the branch from main.",
      "A description edit re-runs this guard. Why: docs/decisions/repository-and-review.md, Builders review their own code.",
    ].join("\n"),
  );
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
