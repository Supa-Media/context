/**
 * The approval gate (`scripts/approval-gate.mjs`), one test for each way a medium or large change could merge without
 * its approvals or get stuck with them. Reads go through a stub `gh`, so the reading is tested as well as the rule.
 *
 *   node --test scripts/approval-gate.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { LANE_MOVERS } from "./pr-size.mjs";
import { GATE_STEP, TESTS_STEP, check, isExactUndo, passedBefore, readComment, readPull, readRules, recheck, recheckStep } from "./approval-gate.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const MERGED = "c".repeat(40);
const NOW = Date.parse("2026-12-25T13:00:00Z");
const rules = { approvers: ["Torvalds", "Workhorse", "Bug Basher", "Tex Worker"], accounts: [{ login: "context-bots[bot]", type: "Bot", id: 368330049 }, { login: "lilseyi", type: "User", id: 40449263 }], people: [{ login: "jewunetie", id: 44649267 }], bots: ["Anvil", "Closer", "Forge", "Grok Bot", "Linus", "Steve Jobs", "Urkel"] };

const file = (filename, patch = "@@ -1 +1 @@\n-old\n+new", more = {}) => ({ filename, status: "modified", changes: 2, patch, ...more });
const SMALL = [file("apps/mcp/src/search/rank.js"), file("apps/mcp/test/rank.test.mjs")];
const MEDIUM = [file("apps/mcp/src/search/rank.js")]; // no test
const LARGE = [file(".github/workflows/ci.yml")];

const BOTS = { __typename: "Bot", databaseId: 368330049 };
let clock = 0;
const note = (body, more = {}) => ({ body, createdAt: new Date(NOW - 3_600_000 + (clock += 1000)).toISOString(), lastEditedAt: null, author: BOTS, ...more });
const yes = (name, sha = HEAD, more) => note(`Approved: ${sha} by ${name}\n\nLooks right.\n`, more);

/** A stub `gh` over one pull request. `calls` keeps every request made. */
function github({ body = "Size: L (2)", files = LARGE, comments = [], reviews = [], edits = null, builders = ["Forge"], author = { login: "context-bots[bot]", id: 368330049 }, shas = [OLD, HEAD], head = HEAD, state = "open", labels = [], over = () => undefined } = {}) {
  const calls = [];
  const pull = { number: 7, state, body, title: "T", labels, changed_files: files.length, head: { sha: head }, user: author };
  const answer = (args) => {
    const path = args.find((arg) => arg.startsWith("repos/")) ?? "graphql";
    const special = over(path, args);
    if (special !== undefined) return special;
    if (path === "graphql") {
      const field = /\{ (comments|reviews|commits|userContentEdits)\(first/.exec(args.join(" "))[1];
      const after = Number(args.find((arg) => arg.startsWith("after="))?.slice(6) ?? 0);
      const all = { comments, reviews, userContentEdits: edits?.map((diff) => ({ diff })) ?? null, commits: [...shas.map((sha) => [builders[0], sha]), ...builders.slice(1).map((name) => [name, shas.at(-1)])].map(([name, oid]) => ({ commit: { oid, authors: { nodes: [{ name }] } } })) }[field];
      // Two to a page, so a reader that stops at the first page misses something.
      const page = all && { nodes: all.slice(after, after + 2), pageInfo: { hasNextPage: after + 2 < all.length, endCursor: String(after + 2) } };
      return { data: { repository: { pullRequest: { [field]: page } } } };
    }
    if (path.endsWith("/pulls/7")) return pull;
    if (path.includes("/pulls/7/files")) return [files];
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  const run = (args) => {
    calls.push(args.join(" "));
    return JSON.stringify(answer(args));
  };
  return { run, calls, pull };
}

const env = { GITHUB_REPOSITORY: "o/r", EVENT_NAME: "pull_request", PR_NUMBER: "7", PR_HEAD: HEAD };
const judge = (options, more = {}) => check({ ...env, ...more }, { run: github(options).run, now: NOW, rules });
const passes = (options, words = /./) => {
  const { ok, lines } = judge(options);
  assert.equal(ok, true, lines.join("\n"));
  assert.match(lines.join("\n"), words);
};
const holds = (options, words = /./) => {
  const { ok, lines } = judge(options);
  assert.equal(ok, false, lines.join("\n"));
  assert.match(lines.join("\n"), words);
};

test("L waits for two different approvers, S for none", () => {
  holds({}, /needs 2 more approvals/);
  holds({ comments: [yes("Torvalds")] }, /needs 1 more approval \(has Torvalds\)/);
  holds({ comments: [yes("Torvalds"), yes("torvalds")] }, /needs 1 more/);
  passes({ comments: [yes("Torvalds"), yes("Workhorse")] }, /Approved at a{40} by Torvalds and Workhorse/);
  passes({ body: "Size: S", files: SMALL }, /Size S/);
});

test("M needs no approval on the commit, and the check says where its approval is", () => {
  passes({ body: "Size: M (8)", files: MEDIUM }, /M's approval is on its brief/);
  holds({ body: "Size: M (8)", files: MEDIUM, comments: [note(`Blocked: ${HEAD} by Workhorse`)] }, /Workhorse has blocked it/);
  holds({ body: "Size: M (7)", files: LARGE }, /says M, but the files make it L[\s\S]*needs 2 more/);
});

test("the check says so when the commits name no bot", () => {
  holds({ builders: ["Claude", "lilseyi"] }, /Builder not named/);
  for (const name of ["Forge", "Workhorse"]) assert.doesNotMatch(judge({ builders: ["Claude", name] }).lines.join("\n"), /Builder not named/);
});

test("a review counts like a comment, and every page is read", () => {
  passes({ comments: [note("a"), note("b"), yes("Tex Worker")], reviews: [note("c"), note("d"), yes("Workhorse")] });
});

test("a new commit needs new approvals", () => {
  holds({ comments: [yes("Torvalds", OLD), yes("Workhorse")] }, /Torvalds's line names bbbbbbbb, an older commit/);
});

test("a run about an older commit never passes for the newer one", () => {
  const { ok } = judge({ comments: [yes("Torvalds"), yes("Workhorse")] }, { PR_HEAD: OLD });
  assert.equal(ok, false);
});

test("only a listed name counts, and never one that wrote a commit here", () => {
  holds({ comments: [yes("Torvalds"), yes("Forge")] }, /"Forge" is not in/);
  holds({ comments: [yes("Torvalds"), yes("Workhorse")], builders: ["Forge", "Forge", "Workhorse"] }, /Workhorse wrote part of this change/);
});

test("only the two accounts can approve, by id and type: anyone may comment, and a login can be taken", () => {
  passes({ comments: [yes("Torvalds"), yes("Workhorse", HEAD, { author: { __typename: "User", databaseId: 40449263 } })] });
  for (const author of [{ __typename: "User", databaseId: 7, login: "context-bots" }, { __typename: "User", databaseId: 368330049 }, { __typename: "Bot", databaseId: 7 }, null]) {
    holds({ comments: [yes("Torvalds"), yes("Workhorse", HEAD, { author })] }, /needs 1 more/);
  }
});

test("a dismissed review, or one that asks for changes, approves nothing", () => {
  passes({ comments: [yes("Torvalds")], reviews: [yes("Workhorse", HEAD, { state: "COMMENTED" })] });
  for (const state of ["DISMISSED", "CHANGES_REQUESTED"]) holds({ comments: [yes("Torvalds")], reviews: [yes("Workhorse", HEAD, { state })] }, /dismissed or asks for changes/);
  holds({ comments: [yes("Torvalds"), yes("Workhorse")], reviews: [note(`Blocked: ${HEAD} by Tex Worker`, { state: "DISMISSED" })] }, /Tex Worker has blocked it/);
});

test("an edited comment approves nothing", () => {
  holds({ comments: [yes("Torvalds"), yes("Workhorse", HEAD, { lastEditedAt: "2026-12-25T12:59:00Z" })] }, /edited comment/);
});

const A = `Approved: ${HEAD} by Torvalds`;
const B = `Approved: ${HEAD} by Workhorse`;
const U = `Urgent: ${HEAD} by Torvalds, because sign-in is down`;
const kinds = (body) => readComment(body, rules.approvers).says.map(({ kind }) => kind);

test("an approval is the first line of its comment, as plain text", () => {
  for (const body of [A, `${A}.`, `${A}\r\n\r\nI read it all.`, `\n${A}\n \nWhy:\n- x`]) assert.deepEqual(kinds(body), ["approved"], body);
  assert.deepEqual(kinds(U), ["urgent"]);
  for (const line of [A, U]) {
    for (const body of [
      `\`${line}\``, `**${line}**`, `- ${line}`, `1. ${line}`, `- [x] ${line}`, `    ${line}`, ` ${line}`, `\t${line}`, `> ${line}`, `# ${line}`,
      `> quoted\n${line}`, `Still needed:\n- ${line}`, `If you approve, post this:\n\n${line}`, `Looks right.\n\n${line}`,
      `<pre>\n${line}\n</pre>`, `<blockquote>\n\n${line}\n\n</blockquote>`, `<!--\n${line}\n-->`,
      `\`\`\`\n${line}\n\`\`\``, `\`\`\`\`\n\`\`\`\n${line}\n\`\`\`\n\`\`\`\``, `${line}\nonce QA passes`, `${line}\n===`,
    ]) {
      assert.deepEqual(kinds(body), [], body);
      holds({ comments: [yes("Tex Worker"), note(body)] }, /must be the first line of its comment/);
    }
  }
  for (const body of [`Approved: ${HEAD.slice(0, 12)} by Torvalds`, `Approved at ${HEAD} by Torvalds`, `Approved: ${HEAD}`, `Not approved: ${HEAD} by Torvalds`, `${A}, once QA passes`, `${A}, because it works`, `Urgent: ${HEAD} by Torvalds`]) {
    assert.deepEqual(kinds(body), [], body);
  }
});

test("one comment speaks for one name", () => {
  for (const body of [`${A}\n\n${B}`, `${A}\n\n- \`${B}\``, `${A}\n\n> ${B}`, `${U}\n\nThen Approved: ${HEAD} by tex-worker`]) {
    assert.deepEqual(kinds(body), [], body);
    holds({ comments: [note(body)] }, /for two names doesn't count/);
  }
  assert.deepEqual(kinds(`${A}\n\nWorkhorse is reading it too.`), ["approved"]);
});

test("a builder's own comment that asks for approvals approves nothing", () => {
  for (const body of [`If you approve, post this:\n\n\`${A}\`\n\n\`${B}\``, `Still needed:\n- ${A}\n- ${B}`, `Post one of:\n\n    ${A}\n    ${B}`, `<pre>\n${A}\n${B}\n</pre>`, `> Which lines?\n${A}\n${B}`]) {
    holds({ comments: [note(body)] }, /needs 2 more/);
  }
});

test("GitHub is asked for what the rules read: account ids and types, review states and commit ids", () => {
  const { run, calls } = github({ comments: [] });
  readPull("o/r", 7, { run, now: NOW });
  const query = (field) => calls.map(String).find((call) => call.includes("graphql") && call.includes(`{ ${field}(first`));
  for (const field of ["comments", "reviews"]) assert.match(query(field), /author \{ __typename \.\.\. on Bot \{ databaseId \} \.\.\. on User \{ databaseId \} \}/);
  assert.match(query("reviews"), /nodes \{ body state /);
  assert.match(query("commits"), /commit \{ oid /);
});

test("a missing or unreadable size is held, even with approvals", () => {
  const comments = [yes("Torvalds"), yes("Workhorse")];
  holds({ body: "Follows: none", files: SMALL, comments }, /no readable "Size:" line/);
  holds({ body: "Size: 310 kB", files: SMALL, comments }, /no readable "Size:" line/);
  holds({ body: null, files: SMALL, comments }, /no readable "Size:" line/);
});

test("a size lower than the files say is held to the files", () => {
  holds({ body: "Size: S" }, /says S, but the files make it L/);
  passes({ body: "Size: S", files: MEDIUM }, /says S, but the files make it M/);
  holds({ body: "Size: S", files: [file("docs/x.md", undefined, { status: "renamed", previous_filename: ".github/workflows/ci.yml" })] }, /make it L/);
});

test("a size lowered later is still held to the first one, unless an owner's words are linked", () => {
  const owner = LANE_MOVERS.at(-1);
  const edits = ["Size: S", "Size: S\nmore", "Size: L (6)"];
  holds({ body: "Size: S", files: SMALL, edits }, /says S now but said L before/);
  passes({ body: `Size: S (${owner}, https://context.lc/x)`, files: SMALL, edits }, new RegExp(`${owner} moved it to S; the files say S`));
  holds({ body: "Size: S (Torvalds, https://context.lc/x)", files: SMALL, edits }, /said L before/);
});

test("an objection holds it, whatever the approvals, until the same name approves", () => {
  const both = [yes("Torvalds"), yes("Workhorse")];
  const no = note(`Blocked: ${HEAD.slice(0, 8)} by Bug Basher, the test is missing`);
  holds({ comments: [...both, no] }, /Bug Basher has blocked it/);
  holds({ comments: [...both, no, yes("Tex Worker")] }, /Bug Basher has blocked it/);
  passes({ comments: [...both, no, yes("Bug Basher")] });
  holds({ body: "Size: S", files: SMALL, comments: [no] }, /has blocked it/);
  // Cleared at an older commit, it stays cleared; the newer commit only needs its own approvals.
  passes({ comments: [note(`Blocked: ${OLD} by Bug Basher`), yes("Bug Basher", OLD), yes("Torvalds"), yes("Workhorse")] });
  // An objection to an older commit still holds the newer one.
  holds({ comments: [note(`Blocked: ${OLD} by Bug Basher`), yes("Torvalds"), yes("Workhorse")] }, /has blocked it/);
});

test("an objection holds however it is written, wherever it is", () => {
  const both = [yes("Torvalds"), yes("Workhorse")];
  const plain = `Blocked: ${HEAD} by Bug Basher`;
  for (const rest of ["", ", the test is missing", " because it breaks", " - it breaks", ": it breaks", " (it breaks)", ". It breaks", "; it breaks", "!", " — it breaks", " and Torvalds"]) {
    holds({ comments: [...both, note(plain + rest)] }, /Bug Basher has blocked it/);
  }
  for (const body of [
    "Blocked: by Bug Basher", "**Blocked:** Bug Basher, no tests", "- blocked : `abc` by bug  basher", "## Blocked: by Bug Basher", "1. Blocked: this commit by Bug Basher",
    `__Blocked:__ ${HEAD} by Bug Basher`, `_${plain}_`, `- [ ] ${plain}`, `- [x] ${plain}`, `🛑 ${plain}`, `⚠️ ${plain}`, `:no_entry: ${plain}`, `1️⃣ ${plain}`, `<b>${plain}</b>`, `&nbsp;${plain}`, `| ${plain} |`,
    `Blocked: ${HEAD} by bug-basher`, `Blocked: ${HEAD} by bug_basher`, `Blocked: ${HEAD} by @BugBasher`, `Blocked: ${HEAD} by __Bug Basher__`, `**Blocked at \`${HEAD}\`** by Bug Basher`, `Blocked： ${HEAD} by Bug Basher`,
    `See <!-- here\n\n${plain}`, `<!--\n${plain}\n-->`, `<!-- ${plain} -->`, `\`\`\`\ncode\n\n${plain}`, `\`\`\`\n${plain}\n\`\`\``, `\`\`\`x\`\`\` is wrong\n\n${plain}`, `    ${plain}`, `<pre>\n${plain}\n</pre>`,
    `> quoted\n${plain}`, `Verdict: ${plain}`, `No. \`${plain}\``, `Fixed one thing.\r${plain}`,
  ]) {
    holds({ comments: [...both, note(body)] }, /Bug Basher has blocked it/);
  }
  holds({ comments: [...both, note(`Blocked: ${HEAD} by tex-worker`)] }, /Tex Worker has blocked it/);
  // A yes above an objection in the same comment doesn't outweigh it.
  holds({ comments: [...both, note(`Approved: ${HEAD} by Bug Basher\n\n${plain}`)] }, /Bug Basher has blocked it/);
});

test("an objection that can't be read holds until its comment is changed", () => {
  const both = [yes("Torvalds"), yes("Workhorse")];
  for (const body of ["Blocked: the test is missing", `Blocked: ${HEAD}`, `Blocked at ${HEAD}: see mail`, `Verdict: Blocked: ${HEAD}`, `Blocked: ${HEAD}\nby Bug Basher`,
    ...["<b>", ":no_entry: ", "&nbsp;", "- [x] ", "🛑 ", "__", "1. ", "Fixed one thing.\r", "<!--\n", "```\n"].map((before) => `${before}Blocked: the test is missing`)]) {
    holds({ comments: [...both, note(body)] }, /can't be read/);
    holds({ body: "Size: S", files: SMALL, comments: [note(body)] }, /can't be read/);
  }
  passes({ comments: [...both, note("This was blocked by the queue. Not blocked now: it moved.")] });
  passes({ comments: [...both, note("Blocked: the test is missing", { author: { __typename: "User", databaseId: 7 } })] });
});

test("a Blocked line that doesn't count is printed", () => {
  const both = [yes("Torvalds"), yes("Workhorse")];
  passes({ comments: [...both, note(`Blocked: ${HEAD} by Forge`)] }, /names nobody in/);
  passes({ comments: [...both, note(`Blocked: ${HEAD} by Torvaldson`)] }, /names nobody in/);
  passes({ comments: [...both, note(`> Blocked: ${HEAD} by Bug Basher\n\nFixed.`)] }, /A quoted "Blocked:" line/);
});

test("a yes to an older commit doesn't clear an objection to a newer one", () => {
  const [one, two] = ["1".repeat(40), "2".repeat(40)];
  const shas = [one, two, HEAD];
  const both = [yes("Torvalds"), yes("Workhorse")];
  const no = (sha) => note(`Blocked: ${sha} by Bug Basher`);
  holds({ shas, comments: [...both, no(two), yes("Bug Basher", one)] }, /Bug Basher has blocked it/);
  passes({ shas, comments: [...both, no(two), yes("Bug Basher", two)] });
  passes({ shas, comments: [...both, no(two), yes("Bug Basher")] });
  passes({ shas, comments: [...both, no(one.slice(0, 8)), yes("Bug Basher", two)] });
  holds({ shas, comments: [...both, no("3".repeat(40)), yes("Bug Basher", two)] }, /has blocked it/);
  holds({ shas, comments: [...both, note("Blocked: by Bug Basher"), yes("Bug Basher", two)] }, /has blocked it/);
  holds({ shas, comments: [...both, no(two), yes("Bug Basher", two, { lastEditedAt: "2026-12-25T12:59:00Z" })] }, /has blocked it/);
});

test("naming a merge in another repository, or one that isn't there, still lets approvals through", () => {
  const comments = [yes("Torvalds"), yes("Workhorse")];
  const missing = (path) => {
    if (!path.endsWith("/pulls/12")) return undefined;
    throw Object.assign(new Error("Command failed: gh api"), { stderr: "gh: Not Found (HTTP 404)" });
  };
  passes({ body: "Reverts o/r#12\nSize: L", over: missing, comments });
  holds({ body: "Reverts #12\nSize: L", over: missing }, /needs 2/);
  const { run, calls } = github({ body: "Reverts other/repo#12\nSize: L", comments });
  assert.equal(check(env, { run, now: NOW, rules }).ok, true);
  assert.equal(calls.some((call) => call.includes("/pulls/12")), false);
  assert.throws(() => judge({ body: "Reverts #12\nSize: L", comments, over: (path) => { if (path.endsWith("/pulls/12")) throw new Error("HTTP 502"); } }), /502/);
});

test("an urgent fix passes with one approver who didn't build it, and says so", () => {
  const urgent = (name, sha = HEAD) => note(`Urgent: ${sha} by ${name}, because sign-in is down`);
  passes({ comments: [urgent("Torvalds")] }, /URGENT, passed by Torvalds alone: sign-in is down.*still owed/);
  holds({ comments: [urgent("Torvalds", OLD)] });
  holds({ comments: [urgent("Torvalds")], builders: ["Torvalds"] }, /wrote part/);
});

const flip = (each) => ({ ...each, status: { added: "removed", removed: "added", modified: "modified" }[each.status], patch: each.patch.replace(/^[+-]/gm, (sign) => (sign === "+" ? "-" : "+")).replace(/^@@ -(\S+) \+(\S+) @@/gm, "@@ -$2 +$1 @@") });

test("an exact undo of a commit main took in the last day needs no approval", () => {
  const merged = [file(".github/workflows/ci.yml", "@@ -1,2 +1,3 @@\n keep\n-one\n+two\n+three"), file("scripts/x.mjs", "@@ -0,0 +1 @@\n+x", { status: "added" })];
  const undo = ({ files = merged.map(flip), hours = 2, status = "ahead", body = "Reverts #5\nSize: L", message = "Fix x (#5)", pulls = [{ title: "Fix x", body: "Size: L" }] } = {}) => ({
    body,
    files,
    over: (path) => {
      if (path.endsWith("/pulls/5")) return { merge_commit_sha: MERGED };
      if (path.endsWith(`/commits/${MERGED}/pulls`)) return pulls;
      if (path.endsWith(`/commits/${MERGED}`)) return { files: merged, commit: { message, committer: { date: new Date(NOW - hours * 3_600_000).toISOString() } } };
      if (path.includes("/compare/")) return { status };
      return undefined;
    },
  });
  passes(undo(), /exactly undoes c{40}/);
  passes(undo({ body: `This reverts commit ${MERGED}.` }), /exactly undoes/);
  holds(undo({ hours: 25 }), /needs 2/);
  holds(undo({ status: "diverged" }), /needs 2/);
  holds(undo({ body: "Size: L" }), /needs 2/);
  holds(undo({ files: [...merged.map(flip), file("apps/mcp/src/oauth.js")] }), /needs 2/);
  holds(undo({ files: merged.map(flip).slice(0, 1) }), /needs 2/);
  holds(undo({ files: [{ ...flip(merged[0]), patch: "@@ -1,3 +1,3 @@\n keep\n+one\n+extra\n-two\n-three" }, flip(merged[1])] }), /needs 2/);
  assert.equal(isExactUndo([{ ...flip(merged[0]), patch: undefined }], [merged[0]]), false, "a file too big to show proves nothing");
  assert.equal(isExactUndo([], []), false);
  // Undoing a revert puts the broken change back, whichever way the revert is named.
  holds(undo({ message: 'Revert "Fix x" (#5)' }), /needs 2/);
  holds(undo({ message: "Take x out (#5)\n\nReverts #4" }), /needs 2/);
  holds(undo({ message: `Take x out (#5)\n\nThis reverts commit ${OLD}.` }), /needs 2/);
  holds(undo({ pulls: [{ title: "Take x out", body: "Reverts o/r#4" }] }), /needs 2/);
  holds(undo({ pulls: [{ title: 'Revert "Fix x"', body: "" }] }), /needs 2/);
  holds({ ...undo(), comments: [note(`Blocked: ${HEAD} by Torvalds`)] }, /has blocked it/);
});

test("anything GitHub doesn't answer fails, and never passes", () => {
  const comments = [yes("Torvalds"), yes("Workhorse")];
  assert.throws(() => judge({ comments, over: (path) => (path === "graphql" ? { errors: [{ message: "x" }], data: null } : undefined) }), /could not be read/);
  assert.throws(() => judge({ comments, over: (path) => (path.includes("/files") ? [[]] : undefined) }), /listed 0 of 1/);
  assert.throws(() => check({ ...env, PR_NUMBER: "" }, { run: github().run, rules }), /no pull request/);
});

test("a person's own pull request keeps its rules", () => {
  passes({ author: { login: "jewunetie", id: 44649267 }, body: "" }, /is a person/);
  holds({ author: { login: "jewunetie", id: 7 } }, /needs 2/);
});

test("a merge group is judged on every pull request it would land", () => {
  const base = "d".repeat(40);
  const queued = { EVENT_NAME: "merge_group", PR_NUMBER: "", PR_HEAD: "", MERGE_GROUP_REF: `refs/heads/gh-readonly-queue/main/pr-7-${base}`, MERGE_GROUP_HEAD_SHA: MERGED };
  const over = (path) => {
    if (path.includes(`/commits/${MERGED}/pulls`)) return [{ number: 7 }];
    if (path.includes(`/commits/${base}/pulls`)) return [];
    if (path.endsWith(`/commits/${MERGED}`)) return { parents: [{ sha: base }] };
    return undefined;
  };
  assert.equal(judge({ over }, queued).ok, false);
  assert.equal(judge({ over, comments: [yes("Torvalds"), yes("Workhorse")] }, queued).ok, true);
});

// ── An approval after the checks ran ──

test("lines put back in another place are not an exact undo", () => {
  const was = file("a.js", "@@ -10,3 +10,2 @@ function one()\n {\n-  check();\n }");
  assert.equal(isExactUndo([file("a.js", "@@ -10,2 +10,3 @@ function one()\n {\n+  check();\n }")], [was]), true);
  assert.equal(isExactUndo([file("a.js", "@@ -40,2 +40,3 @@ function two()\n {\n+  check();\n }")], [was]), false, "another function");
  assert.equal(isExactUndo([file("a.js", "@@ -10,2 +10,3 @@ function one()\n {\n }\n+  check();")], [was]), false, "after the brace");
  const end = file("a.js", "@@ -1 +1 @@\n-a\n+a\n\\ No newline at end of file");
  assert.equal(isExactUndo([file("a.js", "@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+a")], [end]), true);
  assert.equal(isExactUndo([file("a.js", "@@ -1 +1 @@\n-a\n+a")], [end]), false);
});

const step = (name, conclusion) => ({ name, conclusion });
const job = (gate, more = {}) => ({ id: 9, run_id: 3, run_attempt: 1, steps: [step(TESTS_STEP, "success"), step(GATE_STEP, gate)], ...more });
const finished = (conclusion) => ({ id: 9, status: "completed", conclusion });

test("Merge check runs again only when the approvals change its answer", () => {
  const now = (ok, conclusion, ran) => recheckStep({ verdict: { ok }, latest: finished(conclusion), job: ran }).do;
  assert.equal(now(true, "failure", job("failure")), "rerun", "an approval arrived");
  assert.equal(now(false, "success", job("success")), "rerun", "an approval was taken back");
  assert.equal(now(true, "success", job("success")), "leave");
  assert.equal(now(false, "failure", job("failure")), "leave");
  assert.equal(now(true, "failure", job("skipped", { steps: [step(TESTS_STEP, "failure"), step(GATE_STEP, "skipped")] })), "leave", "its tests failed");
  assert.equal(now(true, "failure", job("success")), "leave", "a later step failed");
  assert.equal(now(true, "failure", { steps: [step(TESTS_STEP, "success")] }), "leave", "a run from before the gate");
  assert.equal(now(true, "failure", job("failure", { run_attempt: 20 })), "leave", "it can't loop for ever");
  assert.equal(recheckStep({ verdict: { ok: true }, latest: undefined, job: null }).do, "leave");
});

test("the recheck waits for a running Merge check, then runs the newest one again", async () => {
  const run = (id, status, conclusion, slug = "github-actions") => ({ id, name: "Merge check", status, conclusion, app: { slug } });
  let asked = 0;
  const { run: gh, calls } = github({
    comments: [yes("Torvalds"), yes("Workhorse")],
    over: (path, args) => {
      if (args.includes("POST")) return {};
      if (path.includes("/check-runs")) return { check_runs: [run(4, "completed", "success"), (asked += 1) < 3 ? run(9, "in_progress", null) : run(9, "completed", "failure"), run(12, "completed", "success", "other")] };
      if (path.endsWith("/actions/jobs/9")) return job("failure");
      return undefined;
    },
  });
  let paused = 0;
  const said = await recheck(env, { run: gh, now: NOW, rules, pause: async () => (paused += 1) });
  assert.match(said, /running Merge check again, because its approvals are in/);
  assert.equal(paused, 2);
  assert.deepEqual(calls.filter((call) => call.includes("POST")), ["api -X POST repos/o/r/actions/jobs/9/rerun"]);
  const never = github({ over: (path) => (path.includes("/check-runs") ? { check_runs: [run(9, "queued", null)] } : undefined) });
  await assert.rejects(recheck(env, { run: never.run, now: NOW, rules, pause: async () => {}, tries: 3 }), /did not finish in time/);
});

test("a re-run repeats pnpm check unless an earlier try passed it on this commit and these words", () => {
  const event = { pull_request: { number: 7, title: "T", body: "Size: L (2)", labels: [], head: { sha: HEAD } } };
  const ask = ({ attempt = "2", jobs = [{ name: "Merge check", ...job("failure") }], ...options } = {}) =>
    passedBefore({ ...env, GITHUB_RUN_ID: "3", GITHUB_RUN_ATTEMPT: attempt }, { event, run: github({ ...options, over: (path) => (path.includes("/runs/3/jobs") ? { jobs } : undefined) }).run });
  assert.equal(ask(), true);
  assert.equal(ask({ attempt: "1" }), false);
  assert.equal(ask({ body: "Size: S" }), false, "the description changed");
  assert.equal(ask({ labels: [{ name: "hold:x:2026-12-26" }] }), false, "a hold label was added");
  assert.equal(ask({ head: OLD }), false, "another commit");
  assert.equal(ask({ jobs: [{ name: "Merge check", ...job("skipped", { steps: [step(TESTS_STEP, "failure")] }) }] }), false);
  assert.equal(ask({ jobs: [{ name: "Merge check", ...job("failure", { run_attempt: 2 }) }] }), false, "this try is not an earlier one");
  assert.equal(ask({ jobs: [{ name: "Other", ...job("failure") }] }), false);
});

// ── The files that call it ──

const workflow = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");

test("the recheck runs main's copy and holds no secret; the review signal holds nothing", () => {
  const text = workflow("approval-recheck.yml");
  assert.match(text, /issue_comment:\n {4}types: \[created, edited, deleted\]/);
  assert.match(text, /workflows: \["Approval signal"\]/);
  assert.match(text, /ref: main\n {10}persist-credentials: false/);
  assert.doesNotMatch(text, /secrets\./);
  assert.doesNotMatch(text, /^on:[\s\S]*pull_request(_review|_target)?:[\s\S]*^permissions:/m);
  const signal = workflow("approval-signal.yml");
  assert.match(signal, /^permissions: \{\}$/m);
  assert.doesNotMatch(signal, /secrets\.|checkout/);
});

test("only the two accounts start the recheck, by the ids in the approver list", () => {
  const ids = rules.accounts.map(({ id }) => String(id)).sort();
  const named = (text, who) => [...text.matchAll(new RegExp(`github\\.event\\.${who}\\.user\\.id == (\\d+)`, "g"))].map(([, id]) => id).sort();
  const text = workflow("approval-recheck.yml");
  assert.deepEqual(named(text, "comment"), ids);
  assert.match(text, /&& \(github\.event\.comment\.user\.id == \d+ \|\| github\.event\.comment\.user\.id == \d+\) && \(\n/);
  const signal = workflow("approval-signal.yml");
  assert.deepEqual(named(signal, "review"), ids);
  assert.match(signal, /^    if: github\.event\.review\.user\.id == \d+ \|\| github\.event\.review\.user\.id == \d+$/m);
});

test("a comment that says nothing about approvals can't cancel a waiting recheck", () => {
  const text = workflow("approval-recheck.yml");
  assert.doesNotMatch(text, /^concurrency:/m);
  assert.match(text, /^    concurrency:\n      group: approval-recheck-.*\n      cancel-in-progress: true$/m);
});

test("every way of writing a line that counts also wakes the recheck", () => {
  const words = [...workflow("approval-recheck.yml").matchAll(/contains\(github\.event\.(comment\.body|changes\.body\.from), '([^']+)'\)/g)];
  for (const from of ["comment.body", "changes.body.from"]) {
    const wakes = (body) => words.some(([, field, word]) => field === from && body.toLowerCase().includes(word));
    for (const body of [A, U, "**Blocked**: by Torvalds", "Blocked : by Torvalds", `Blocked at ${HEAD}`]) {
      assert.equal(kinds(body).length, 1, body);
      assert.equal(wakes(body), true, body);
    }
    assert.equal(wakes("Thanks, looks good."), false);
  }
});

test("the approver list names the engineering positions, and both of the bots' accounts", () => {
  assert.deepEqual(readRules(), rules);
});
