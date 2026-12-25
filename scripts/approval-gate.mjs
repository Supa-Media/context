#!/usr/bin/env node
/**
 * Merge check holds a large pull request until its approvals name the exact commit
 * (Torvalds and Bug Basher, 2026-12-25; docs/decisions/repository-and-review.md, "Large changes wait for their
 * approvals"). Three Size L changes had merged with none that morning (context#2014, #1537, #2020).
 *
 * The first line of a comment or a review on the pull request, as plain text:
 *
 *   Approved: <40-character commit> by <name>
 *   Urgent: <40-character commit> by <name>, because <reason>    one approver is enough
 *
 * and, anywhere in one:
 *
 *   Blocked: <commit> by <name>                      holds it until that name approves
 *
 * L needs two names. M and S need none here: M's approval is on its brief. A name counts when
 * `.github/approvers.json` lists it and it wrote none of the pull request's commits. The size is the largest of: what the files say (`pr-size.mjs`), what the description says,
 * and what it ever said. A missing line is held. An exact undo of a commit main took in the last 24 hours
 * passes, unless that commit was itself a revert.
 *
 * WHAT THIS CANNOT PROVE: who wrote a line. The bots post from shared GitHub accounts, so a bot can type another's
 * name. It stops accidents and leaves a record. Everything it can't read fails.
 *
 *   PR_NUMBER= node scripts/approval-gate.mjs --check          # near the end of merge-check.yml
 *   node scripts/approval-gate.mjs --passed-before             # merge-check.yml, run again on the same commit
 *   node scripts/approval-gate.mjs --allows <number> <sha>     # the auto-merge sweep
 *   PR_NUMBER= node scripts/approval-gate.mjs --recheck        # approval-recheck.yml
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { mergeGroupPulls } from "./check-hold-label.mjs";
import { changed, noteOf } from "./check-pr-unchanged.mjs";
import { isRevertSubject } from "./revert-red-main.mjs";
import { laneOf, readSize, trippedItems } from "./pr-size.mjs";

const RANK = { S: 0, M: 1, L: 2 };
const NEEDS = { S: 0, M: 0, L: 2 };
const UNDO_HOURS = 24;
export const GATE_STEP = "Approvals name this commit";
export const TESTS_STEP = "pnpm check";
export const CHECK_NAME = "Merge check";
const MAX_ATTEMPTS = 20;

/** Names are the same whatever sits between their words: "Tex Worker", "tex-worker". */
const letters = (name) => String(name ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const sameName = (a, b) => letters(a) !== "" && letters(a) === letters(b);
const bigger = (a, b) => (RANK[a] >= RANK[b] ? a : b);

/**
 * What one comment says: `{ says, notes }`. `says` holds at most one approval or urgent line, then any objections.
 *
 * Markdown is never interpreted, because every guess about it was a way to get this wrong. So the two are read in
 * opposite ways, each failing towards "held":
 *
 * - An approval is the comment's first line, as plain text, with a blank line or nothing after it. Nothing comes
 *   before it that could make it an example, a quote or code. A comment that approves for two names approves nothing.
 * - An objection is found anywhere in the raw text, however it is decorated. Only a line quoted with ">" is left out.
 *   One whose name can't be read holds until that comment is edited or deleted.
 */
export function readComment(body, approvers) {
  const says = [];
  const notes = [];
  const text = String(body ?? "").replace(/\r\n?|[\u2028\u2029]/g, "\n");
  const lines = text.split("\n");
  const names = approvers.map((name) => name.split(/\s+/).join("[^\\p{L}\\p{N}\\n]*")).join("|");
  const whole = `(?<![\\p{L}\\p{N}])(${names})(?![\\p{L}\\p{N}])`;
  const known = (found) => approvers.find((name) => sameName(name, found));

  const [first, next = ""] = text.replace(/^(?:[ \t]*\n)+/, "").split("\n");
  const match = /^(approved|urgent): ([0-9a-f]{40}) by ([a-z][a-z0-9 -]*?)(?:, because (\S.*?))?\.?[ \t]*$/i.exec(first);
  const kind = match?.[1].toLowerCase();
  const plain = match && next.trim() === "" && (kind === "urgent") === Boolean(match[4]);
  const yes = lines.filter((line) => /(?<![\p{L}\p{N}])(?:approved|urgent)[^\p{L}\p{N}:：]*[:：]/iu.test(line));
  const spokenFor = new Set(yes.flatMap((line) => [...line.matchAll(new RegExp(whole, "giu"))].map((found) => known(found[1]))));
  if (plain && spokenFor.size < 2) says.push({ kind, sha: match[2].toLowerCase(), name: match[3], why: match[4] ?? "" });
  else if (yes.some((line) => /[0-9a-f]{40}/i.test(line))) {
    notes.push(
      plain
        ? "A comment with approval lines for two names doesn't count. Each approver posts their own."
        : "An approval line doesn't count: it must be the first line of its comment, as plain text, with nothing or a blank line after it.",
    );
  }

  for (const line of lines) {
    // Whatever decorates the start: list and task marks, emphasis, tags, emoji (":no_entry:" too), entities.
    let start = line;
    for (let before = null; before !== start; ) {
      before = start;
      start = start.replace(/^(?:<\/?[a-z][^<>]*>|:[a-z0-9_+-]+:|&#?[a-z0-9]+;|\[x\]|\d+[.)]\s|\d\uFE0F?\u20E3|[^\p{L}\p{N}[:&<\d]+)/iu, "");
      if (before === start && /^[[:&<]/.test(start)) start = start.slice(1);
    }
    const opens = /^blocked(?:[^\p{L}\p{N}:：]*[:：]|\s+at[^\p{L}\p{N}]+[0-9a-f]{7,40})/iu.test(start);
    const by = `[^\\p{L}\\p{N}]by[^\\p{L}\\p{N}]+(${names})(?![\\p{L}\\p{N}])`;
    // In the middle of a line ("Verdict: Blocked: …") it is one when it also says who by, or which commit.
    const inside = opens ? null : new RegExp(`(?<![\\p{L}\\p{N}])blocked[^\\p{L}\\p{N}:：]*[:：].*?(?:${by}|(?<![0-9a-z])[0-9a-f]{7,40}(?![0-9a-z]))`, "iu").exec(line);
    if (!opens && !inside) continue;
    if (/^\s*>/.test(line)) {
      notes.push('A quoted "Blocked:" line doesn\'t count. To object, post it outside a quote.');
      continue;
    }
    const from = inside ? line.slice(inside.index) : start;
    const sha = /(?<![0-9a-z])[0-9a-f]{7,40}(?![0-9a-z])/i.exec(from)?.[0].toLowerCase() ?? "";
    const name = known((new RegExp(by, "iu").exec(from) ?? new RegExp(whole, "iu").exec(from))?.[1]);
    if (name) says.push({ kind: "blocked", sha, name });
    else if (/^blocked[^\p{L}\p{N}]+[0-9a-f]{7,40}\s+by\s+[\p{L}\p{N}]/iu.test(from)) notes.push('A "Blocked:" line names nobody in .github/approvers.json, so it doesn\'t count.');
    else says.push({ kind: "unread" });
  }
  return { says, notes };
}

/** One file's patch as hunks: where each starts, and its lines before and after. */
function hunks(patch) {
  const found = [];
  let last = [];
  for (const line of String(patch).split("\n")) {
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (at) found.push({ was: { at: at[1], lines: [] }, now: { at: at[2], lines: [] } });
    else if (found.length === 0) return [];
    else {
      const { was, now } = found.at(-1);
      // "\ No newline at end of file" belongs to the line above it.
      if (!line.startsWith("\\")) last = line.startsWith("-") ? [was] : line.startsWith("+") ? [now] : [was, now];
      for (const side of last) side.lines.push(line.startsWith("\\") ? line : line.slice(1));
    }
  }
  return found;
}

/**
 * Whether `files` puts back exactly what `undone` changed: the same files, each with the
 * same lines in the same places, the other way round. If main has since moved those lines, it is not exact.
 */
export function isExactUndo(files, undone) {
  if (files.length === 0 || files.length !== undone.length) return false;
  const swap = { added: "removed", removed: "added", modified: "modified" };
  const byPath = new Map(undone.map((file) => [file.filename, file]));
  return files.every((file) => {
    const was = byPath.get(file.filename);
    if (!was || !swap[was.status] || file.status !== swap[was.status]) return false;
    if (typeof file.patch !== "string" || typeof was.patch !== "string") return false; // binary or too big to show
    const now = hunks(file.patch);
    const then = hunks(was.patch).map((hunk) => ({ was: hunk.now, now: hunk.was }));
    return now.length > 0 && JSON.stringify(now) === JSON.stringify(then);
  });
}

/** The size this change is held to: `{ size, why }`, or `{ problem }` when no size can be read. */
export function sizeOf({ body, earlier, files }) {
  const said = readSize(body);
  const items = trippedItems(
    files.flatMap((file) => {
      const text = String(file.patch ?? "").split("\n").filter((line) => /^[+-]/.test(line)).join("\n");
      const now = { path: file.filename, lines: file.changes ?? 0, text };
      return file.previous_filename ? [now, { path: file.previous_filename, lines: 0, text: "" }] : [now];
    }),
  );
  const real = laneOf(items);
  if (!said) return { problem: `the description has no readable "Size:" line. The files make this ${real}: add "Size: ${real}".` };
  if (said.movedBy) return { size: said.size, why: `the description says ${said.movedBy} moved it to ${said.size}; the files say ${real}` };
  const before = earlier.map((text) => readSize(text)?.size).filter(Boolean).reduce(bigger, "S");
  const size = [real, before].reduce(bigger, said.size);
  if (size === said.size) return { size, why: "as the description says" };
  if (size === real) return { size, why: `the description says ${said.size}, but the files make it ${real}` };
  return { size, why: `the description says ${said.size} now but said ${before} before; only Seyi or Sayo can lower it, with a link to their words` };
}

/**
 * Whether a yes to `sha` takes back the same name's objection to `objected`: when it names the current commit, the
 * one objected to, or a later one. A yes to an older commit says nothing about the newer one.
 */
function clears(sha, objected, { head, commits }) {
  if (sha === head) return true;
  if (!objected) return false;
  if (sha.startsWith(objected)) return true;
  const at = commits.findIndex((oid) => oid.startsWith(objected));
  return at !== -1 && commits.indexOf(sha) > at;
}

/**
 * The verdict, `{ ok, lines }`. `pull` is what `readPull` gathers; `rules` is `.github/approvers.json`.
 */
export function verdictOf(pull, rules) {
  const { head } = pull;
  if (!/^[0-9a-f]{40}$/.test(head ?? "")) throw new Error("the pull request's head commit could not be read");
  if (rules.people.some(({ id }) => id === pull.author.id)) return { ok: true, lines: [`${pull.author.login} is a person, not a bot, so the sizes don't apply.`] };

  const lines = [];
  const listed = (name) => rules.approvers.find((known) => sameName(known, name));
  const standing = new Map(); // name → the last thing they said that still counts
  const notes = [...pull.notes].sort((a, b) => a.at.localeCompare(b.at));
  let unread = 0;
  for (const note of notes) {
    // Anyone may comment on a public repository. By id and type, because a login can be taken by someone else.
    if (!rules.accounts.some(({ id, type }) => id === note.author?.databaseId && type === note.author?.__typename)) continue;
    const { says, notes: remarks } = readComment(note.body, rules.approvers);
    lines.push(...remarks);
    for (const said of says) {
      if (said.kind === "unread") {
        unread += 1;
        continue;
      }
      const name = listed(said.name);
      if (!name) {
        lines.push(`"${said.name}" is not in .github/approvers.json, so that line doesn't count.`);
        continue;
      }
      if (said.kind === "blocked") {
        standing.set(name, said);
        continue;
      }
      if (note.edited) {
        lines.push(`${name}'s line is in an edited comment. Post it again as a new one.`);
        continue;
      }
      if (note.state === "DISMISSED" || note.state === "CHANGES_REQUESTED") {
        lines.push(`${name}'s line is in a review that was dismissed or asks for changes, so it doesn't count.`);
        continue;
      }
      const objection = standing.get(name);
      if (objection?.kind === "blocked" && clears(said.sha, objection.sha, pull)) standing.delete(name);
      if (said.sha !== head) {
        lines.push(`${name}'s line names ${said.sha.slice(0, 8)}, an older commit.`);
        continue;
      }
      if (pull.builders.some((builder) => sameName(builder, name))) {
        lines.push(`${name} wrote part of this change, so that line doesn't count.`);
        continue;
      }
      standing.set(name, said);
    }
  }

  const all = [...standing.entries()];
  const blocks = all.filter(([, said]) => said.kind === "blocked");
  if (unread > 0) {
    lines.push('Held: a comment has a "Blocked:" line that can\'t be read. Edit it to "Blocked: <commit> by <name>", or delete that comment if it isn\'t an objection.');
    if (blocks.length === 0) return { ok: false, lines };
  }
  if (blocks.length > 0) {
    for (const [name] of blocks) lines.push(`${name} has blocked it. Only ${name} can clear that, with "Approved: ${head} by ${name}".`);
    return { ok: false, lines };
  }

  if (pull.undoes) return { ok: true, lines: [...lines, `Passes with no approval: it exactly undoes ${pull.undoes}, merged in the last ${UNDO_HOURS} hours.`] };

  const { size, why, problem } = sizeOf(pull);
  if (problem) return { ok: false, lines: [...lines, `Held: ${problem}`] };
  lines.push(`Size ${size}: ${why}.`);
  if (size === "M") lines.push("No approval is needed on the commit: M's approval is on its brief.");
  if (NEEDS[size] === 0) return { ok: true, lines };
  const known = [...rules.approvers, ...rules.bots];
  if (!pull.builders.some((builder) => known.some((name) => sameName(name, builder)))) {
    lines.push("Builder not named: no commit here names a bot, so this can't tell if an approver built it.");
  }

  const names = all.map(([name]) => name);
  const urgent = all.find(([, said]) => said.kind === "urgent");
  if (urgent) {
    lines.push(`URGENT, passed by ${urgent[0]} alone: ${urgent[1].why}. The other approval is still owed after the merge.`);
    return { ok: true, lines };
  }
  const missing = NEEDS[size] - names.length;
  if (missing <= 0) return { ok: true, lines: [...lines, `Approved at ${head} by ${names.join(" and ")}.`] };
  lines.push(
    `Held: it needs ${missing} more approval${missing === 1 ? "" : "s"}${names.length ? ` (has ${names.join(", ")})` : ""}. An approver who didn't build it posts this as the first line of a new comment, as plain text: "Approved: ${head} by <${rules.approvers.join(" | ")}>"`,
  );
  return { ok: false, lines };
}

// ── Reading GitHub ──────────────────────────────────────────────────────────────────────────────────────────────

const gh = (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 128 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const rest = (run, path) => JSON.parse(run(["api", path]));
const pages = (run, path) => JSON.parse(run(["api", "--paginate", "--slurp", path])).flat();

const AUTHOR = "author { __typename ... on Bot { databaseId } ... on User { databaseId } }";
const CONNECTIONS = {
  comments: `nodes { body createdAt lastEditedAt ${AUTHOR} }`,
  reviews: `nodes { body state createdAt: submittedAt lastEditedAt ${AUTHOR} }`,
  commits: "nodes { commit { oid authors(first: 20) { nodes { name } } } }",
  userContentEdits: "nodes { diff }",
};

function connection(run, owner, name, number, field) {
  const found = [];
  let after = null;
  do {
    const query = `query($owner: String!, $name: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${field}(first: 100, after: $after) { pageInfo { hasNextPage endCursor } ${CONNECTIONS[field]} } } } }`;
    const args = ["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${number}`];
    if (after) args.push("-f", `after=${after}`);
    const answer = JSON.parse(run(args));
    // `userContentEdits` is null for a description nobody edited; anything else missing is a failed read.
    const page = answer.data?.repository?.pullRequest?.[field];
    if (page === null && field === "userContentEdits") return [];
    if (!Array.isArray(page?.nodes) || answer.errors) throw new Error(`the pull request's ${field} could not be read`);
    found.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return found;
}

/** What a description or commit message says it reverts: `{ sha, repo, number }`, each undefined when not said. */
function revertOf(text) {
  const [, repo, number] = /^\s*(?:[-*]\s+)?reverts\s+([\w.-]+\/[\w.-]+)?#([1-9]\d*)\b/im.exec(text ?? "") ?? [];
  return { sha: /\breverts commit ([0-9a-f]{40})\b/i.exec(text ?? "")?.[1], repo, number };
}

/** The merge a named pull request became. One in another repository, or that isn't there, is nothing to undo here. */
function mergeOf(run, repo, named) {
  if (!named.number || (named.repo && named.repo.toLowerCase() !== repo.toLowerCase())) return null;
  try {
    return rest(run, `repos/${repo}/pulls/${named.number}`).merge_commit_sha;
  } catch (error) {
    if (/HTTP 404/.test(`${error.message}${error.stderr ?? ""}`)) return null;
    throw error;
  }
}

/** Whether a merge was itself a revert, by its message or its pull request. Undoing one puts a taken-out change back. */
function wasRevert(run, repo, sha, message) {
  const says = (title, text) => isRevertSubject(title) || Object.values(revertOf(text)).some(Boolean);
  if (says(message, message)) return true;
  return rest(run, `repos/${repo}/commits/${sha}/pulls`).some((pull) => says(pull.title, pull.body));
}

/** The commit this pull request exactly undoes, if main took it in the last day and it was no revert; else null. */
function undoneCommit(run, repo, body, files, now) {
  const named = revertOf(body);
  const sha = named.sha ?? mergeOf(run, repo, named);
  if (!sha) return null;
  const commit = rest(run, `repos/${repo}/commits/${sha}`);
  const age = now - Date.parse(commit.commit?.committer?.date ?? "");
  if (!(age >= 0 && age < UNDO_HOURS * 3_600_000)) return null;
  if (!Array.isArray(commit.files) || commit.files.length >= 300 || !isExactUndo(files, commit.files)) return null;
  if (wasRevert(run, repo, sha, commit.commit.message)) return null;
  const { status } = rest(run, `repos/${repo}/compare/${sha}...main?per_page=1`);
  return status === "ahead" || status === "identical" ? sha : null;
}

export function readPull(repo, number, { run = gh, now = Date.now() } = {}) {
  if (!/^[1-9]\d*$/.test(String(number)) || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) throw new Error("no pull request to read");
  const [owner, name] = repo.split("/");
  const pull = rest(run, `repos/${repo}/pulls/${number}`);
  const files = pages(run, `repos/${repo}/pulls/${number}/files?per_page=100`);
  if (files.length !== pull.changed_files) throw new Error(`GitHub listed ${files.length} of ${pull.changed_files} changed files`);
  const read = (field) => connection(run, owner, name, number, field);
  // A review nobody has submitted yet has no time, and says nothing.
  const notes = [...read("comments"), ...read("reviews")].filter((note) => note.createdAt).map((note) => ({
    body: note.body,
    at: note.createdAt,
    edited: Boolean(note.lastEditedAt),
    state: note.state ?? "",
    author: note.author,
  }));
  const commits = read("commits");
  return {
    head: pull.head.sha,
    state: pull.state,
    author: { login: pull.user.login, id: pull.user.id },
    body: pull.body ?? "",
    earlier: read("userContentEdits").map((edit) => edit.diff ?? ""),
    commits: commits.map((node) => node.commit.oid),
    builders: commits.flatMap((node) => node.commit.authors.nodes.map((author) => author.name ?? "")),
    files,
    notes,
    undoes: undoneCommit(run, repo, pull.body, files, now),
  };
}

export const readRules = () => JSON.parse(readFileSync(new URL("../.github/approvers.json", import.meta.url), "utf8"));

// ── The three callers ───────────────────────────────────────────────────────────────────────────────────────────

/** Merge check's own step: every pull request this run would land. `head` is the commit the run is about. */
export function check(env, { run = gh, now, rules = readRules() } = {}) {
  const repo = env.GITHUB_REPOSITORY;
  const queued = env.EVENT_NAME === "merge_group";
  const numbers = queued ? mergeGroupPulls({ repo, ref: env.MERGE_GROUP_REF, headSha: env.MERGE_GROUP_HEAD_SHA, ghRun: run }) : [env.PR_NUMBER];
  const lines = [];
  let ok = true;
  for (const number of numbers) {
    const pull = readPull(repo, number, { run, now });
    if (!queued && pull.head !== env.PR_HEAD) {
      ok = false;
      lines.push(`#${number}: a newer commit has its own Merge check, so this one no longer decides.`);
      continue;
    }
    const verdict = verdictOf(pull, rules);
    ok &&= verdict.ok;
    lines.push(...verdict.lines.map((line) => `#${number}: ${line}`));
  }
  return { ok, lines };
}

/**
 * Whether an earlier try of this same run already passed `pnpm check`, so a re-run for an approval need not repeat it.
 * A re-run has the same trial merge. The title, description and labels must still be the ones the run started with.
 */
export function passedBefore(env, { run = gh, event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) } = {}) {
  if (!(Number(env.GITHUB_RUN_ATTEMPT) > 1) || !event.pull_request) return false;
  const repo = env.GITHUB_REPOSITORY;
  const live = rest(run, `repos/${repo}/pulls/${event.pull_request.number}`);
  if (live.head.sha !== event.pull_request.head.sha || changed(noteOf(event.pull_request), noteOf(live)).length > 0) return false;
  const { jobs } = rest(run, `repos/${repo}/actions/runs/${env.GITHUB_RUN_ID}/jobs?filter=all&per_page=100`);
  return jobs.some(
    (job) => job.name === CHECK_NAME && job.run_attempt < Number(env.GITHUB_RUN_ATTEMPT) && job.steps?.find((step) => step.name === TESTS_STEP)?.conclusion === "success",
  );
}

/**
 * What to do about a pull request whose Merge check has finished: `rerun` it when its answer is no longer right, or
 * `leave` it.
 */
export function recheckStep({ verdict, latest, job }) {
  if (!latest) return { do: "leave", why: "no Merge check has run on this commit" };
  const passed = latest.conclusion === "success";
  if (passed === verdict.ok) return { do: "leave", why: "Merge check already says so" };
  const gate = job.steps?.find((step) => step.name === GATE_STEP);
  if (!gate) return { do: "leave", why: "that Merge check is from before approvals were read; push, or edit the description, to start a new one" };
  if (!passed && gate.conclusion !== "failure") return { do: "leave", why: "it failed for another reason" };
  if ((job.run_attempt ?? 1) >= MAX_ATTEMPTS) return { do: "leave", why: `it has run ${MAX_ATTEMPTS} times; push, or edit the description, to start a new one` };
  return { do: "rerun", why: verdict.ok ? "its approvals are in" : "it no longer has its approvals" };
}

export async function recheck(env, { run = gh, now, rules = readRules(), pause = (ms) => new Promise((done) => setTimeout(done, ms)), tries = 60 } = {}) {
  const repo = env.GITHUB_REPOSITORY;
  const number = env.PR_NUMBER;
  // While it waits it asks only for the head and its check: the token has 1,000 requests an hour for everything.
  for (let i = 0; i < tries; i += 1) {
    const { state, head } = rest(run, `repos/${repo}/pulls/${number}`);
    if (state !== "open") return `#${number} is ${state}; nothing to do.`;
    const runs = rest(run, `repos/${repo}/commits/${head.sha}/check-runs?check_name=${encodeURIComponent(CHECK_NAME)}&filter=all&per_page=100`).check_runs;
    const latest = runs.filter((each) => each.name === CHECK_NAME && each.app?.slug === "github-actions").sort((a, b) => b.id - a.id)[0];
    if (latest && latest.status !== "completed") {
      await pause(30_000);
      continue;
    }
    const pull = readPull(repo, number, { run, now });
    if (pull.head !== head.sha) continue;
    const job = latest ? rest(run, `repos/${repo}/actions/jobs/${latest.id}`) : null;
    const step = recheckStep({ verdict: verdictOf(pull, rules), latest, job });
    if (step.do === "leave") return `#${number}: left alone, ${step.why}.`;
    run(["api", "-X", "POST", `repos/${repo}/actions/jobs/${latest.id}/rerun`]);
    return `#${number}: running Merge check again, because ${step.why}.`;
  }
  throw new Error(`#${number}: its Merge check did not finish in time. Start this workflow again by hand with the number.`);
}

async function main([mode, number, sha]) {
  const env = process.env;
  if (mode === "--recheck") return console.log(await recheck(env));
  if (mode === "--passed-before") {
    // Anything unread means "run it all again", never "it passed".
    let passed = false;
    try {
      passed = passedBefore(env);
    } catch (error) {
      console.log(`Could not read the earlier tries: ${error.message.split("\n")[0]}`);
    }
    console.log(passed ? "An earlier try of this run passed pnpm check on this commit and these words." : "pnpm check runs.");
    return appendFileSync(env.GITHUB_OUTPUT, `passed=${passed}\n`);
  }
  let verdict;
  if (mode === "--allows") {
    const pull = readPull(env.GITHUB_REPOSITORY, number);
    verdict = pull.head === sha ? verdictOf(pull, readRules()) : { ok: false, lines: ["a newer commit was pushed"] };
  } else if (mode === "--check") verdict = check(env);
  else throw new Error("usage: approval-gate.mjs --check | --passed-before | --recheck | --allows <number> <sha>");
  for (const [i, line] of verdict.lines.entries()) console.log(!verdict.ok && i === verdict.lines.length - 1 ? `::error::${line}` : line);
  if (env.GITHUB_STEP_SUMMARY && mode === "--check") appendFileSync(env.GITHUB_STEP_SUMMARY, `${verdict.lines.map((line) => `- ${line.replace(/</g, "&lt;")}`).join("\n")}\n`);
  process.exitCode = verdict.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`::error::approval-gate: ${error.message.split("\n")[0]}`);
    process.exitCode = 1;
  });
}
