// The self-review line (scripts/pr-self-review.mjs), run as the merge check runs it: the real script, with a `gh` on
// PATH that answers from a scratch git repository the way GitHub's compare, tree and pull request calls do.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { changedSince, exempt, isReviewed, MAX_FILES, readSelfReview, START } from "./pr-self-review.mjs";

const SCRIPT = fileURLToPath(new URL("./pr-self-review.mjs", import.meta.url));
const room = mkdtempSync(join(tmpdir(), "self-review-"));
after(() => rmSync(room, { recursive: true, force: true }));

const FAKE_GH = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const git = (...args) => execFileSync("git", ["-C", process.env.FAKE_REPO, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const path = process.argv[3];
const answer = (value) => process.stdout.write(JSON.stringify(value));
const fail = (code) => { process.stderr.write("gh: failed (HTTP " + code + ")\\n"); process.exit(1); };
let read;
if (process.env.FAKE_DOWN && path.includes(process.env.FAKE_DOWN)) fail(502);
if (/\\/pulls\\/7$/.test(path)) answer(JSON.parse(readFileSync(process.env.FAKE_PULL, "utf8")));
else if ((read = /\\/git\\/trees\\/(\\w+)/.exec(path))) {
  answer({ truncated: Boolean(process.env.FAKE_CUT), tree: git("ls-tree", "-r", read[1]).trim().split("\\n").map((row) => ({ path: row.split("\\t")[1], sha: row.split(/\\s/)[2] })) });
} else if ((read = /\\/compare\\/(.+)\\.\\.\\.(\\w+)$/.exec(path))) {
  const range = decodeURIComponent(read[1]) + "..." + read[2];
  let raw;
  try { raw = git("diff", "--raw", "--abbrev=40", "--no-renames", range); } catch { fail(404); }
  const patches = new Map(git("diff", "--no-renames", range).split(/^(?=diff --git )/m).filter(Boolean)
    .map((text) => [text.split(" ")[2].slice(2), text.split(/^(?=@@)/m).slice(1).join("")]));
  answer({ files: raw.trim().split("\\n").filter(Boolean).map((row) => {
    const [, , was, is, kind, filename] = row.split(/\\s+/);
    const status = { A: "added", D: "removed", M: "modified" }[kind];
    return { filename, status, sha: kind === "D" ? was : is, patch: patches.get(filename) };
  }) });
} else fail(500);
`;
const bin = join(room, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "gh"), FAKE_GH);
chmodSync(join(bin, "gh"), 0o755);

const BASE = Array.from({ length: 30 }, (_, i) => `line ${i}`);
let made = 0;
function repo() {
  const dir = join(room, `repo-${(made += 1)}`);
  mkdirSync(dir);
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const commit = (files) => {
    for (const [name, lines] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      if (lines === null) rmSync(join(dir, name));
      else writeFileSync(join(dir, name), `${lines.join("\n")}\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "c");
    return git("rev-parse", "HEAD");
  };
  git("init", "-qb", "main");
  commit({ "apps/x.js": BASE, "apps/z.js": BASE });
  git("checkout", "-qb", "work");
  return { dir, git, commit };
}
const plus = (at, line = "mine", from = BASE) => [...from.slice(0, at), line, ...from.slice(at)];

function check({ dir, git }, body, { env = {}, ...pull } = {}) {
  const file = join(dir, "..", `pull-${made}.json`);
  const opened = new Date(Date.parse(START) + 60_000).toISOString();
  writeFileSync(file, JSON.stringify({ body, head: { sha: git("rev-parse", "HEAD") }, base: { ref: "main" }, labels: [], user: { login: "someone" }, created_at: opened, ...pull }));
  const run = spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: { PATH: `${bin}${delimiter}${process.env.PATH}`, PR: "7", GH_TOKEN: "t", GITHUB_REPOSITORY: "o/r", FAKE_REPO: dir, FAKE_PULL: file, ...env },
  });
  return { ok: run.status === 0, said: run.stdout + run.stderr };
}
const at = (sha, rest = "1 round") => `Follows: none\n\nSelf-review: pass at ${sha.slice(0, 8)}, ${rest}`;

test("a pass at the head merges; no line, and a pass on another change, stop it", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(10) });
  assert.match(check(work, at(first)).said, /in order/);
  assert.ok(check(work, at(first)).ok);
  const none = check(work, "Follows: none");
  assert.equal(none.ok, false);
  assert.match(none.said, /no "Self-review:" line/);
  work.commit({ "apps/x.js": plus(10, "something else") });
  const later = check(work, at(first));
  assert.equal(later.ok, false);
  assert.match(later.said, /not the one reviewed.*apps\/x\.js/);
});

test("in a merge group the pull request is the one its branch names", () => {
  const work = repo();
  work.commit({ "apps/x.js": plus(10) });
  const group = { PR: "", MERGE_GROUP_REF: `refs/heads/gh-readonly-queue/main/pr-7-${"a".repeat(40)}` };
  assert.equal(check(work, "", { env: group }).ok, false);
  assert.match(check(work, "", { env: { PR: "" } }).said, /no pull request/);
});

test("a line moved past other code after the review is a change", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(10, "await mustSee()") });
  work.commit({ "apps/x.js": plus(11, "await mustSee()") });
  assert.equal(check(work, at(first)).ok, false);
});

test("a file added or put back after the review is a change", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(10), "apps/x.test.js": ["test"] });
  work.commit({ "apps/x.test.js": null });
  assert.match(check(work, at(first)).said, /x\.test\.js/);
  work.commit({ "apps/x.test.js": ["test"], "apps/y.js": ["new"] });
  assert.match(check(work, at(first)).said, /apps\/y\.js/);
});

test("an update from main keeps the pass, in the same file too; a note edited later does as well", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(20) });
  work.git("checkout", "-q", "main");
  work.commit({ "apps/x.js": plus(2, "theirs"), "apps/z.js": plus(5, "theirs") });
  work.git("checkout", "-q", "work");
  work.git("merge", "-q", "--no-edit", "main");
  work.commit({ "docs/a.md": ["note"] });
  assert.ok(check(work, at(first)).ok, check(work, at(first)).said);
});

test("the upper layer of a stack keeps its pass once the lower one has landed", () => {
  const work = repo();
  work.commit({ "apps/low.js": ["low"], "apps/z.js": null });
  work.git("checkout", "-qb", "upper");
  const first = work.commit({ "apps/up.js": ["up"] });
  // The lower layer is squash-merged, and the upper one is put on main.
  work.git("checkout", "-q", "main");
  work.git("merge", "-q", "--squash", "work");
  work.git("commit", "-qm", "low");
  work.git("checkout", "-qb", "rebased");
  work.git("cherry-pick", first);
  assert.ok(check(work, at(first)).ok, check(work, at(first)).said);
  work.commit({ "apps/up.js": ["up", "more"] });
  assert.match(check(work, at(first)).said, /up\.js\)/);
});

test("a commit GitHub doesn't have, and an answer it doesn't give, never pass", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(10) });
  work.commit({ "docs/a.md": ["note"] });
  assert.match(check(work, at("f".repeat(40))).said, /is not in this repository/);
  const down = check(work, at(first), { env: { FAKE_DOWN: `...${first.slice(0, 8)}` } });
  assert.equal(down.ok, false);
  assert.doesNotMatch(down.said, /is not in this repository/);
  assert.equal(check(work, at(first), { env: { FAKE_DOWN: "/pulls/" } }).ok, false);
  assert.equal(check(work, at(first), { head: { sha: "e".repeat(40) } }).ok, false);
  assert.equal(check(work, at(first), { env: { GH_TOKEN: "" } }).ok, false);
});

test("a list of the head's files that GitHub cut never passes", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(10), "apps/z.js": null });
  work.git("checkout", "-q", "main");
  work.commit({ "apps/z.js": null });
  work.git("checkout", "-q", "work");
  work.git("merge", "-q", "--no-edit", "main");
  assert.ok(check(work, at(first)).ok);
  assert.equal(check(work, at(first), { env: { FAKE_CUT: "1" } }).ok, false);
});

test("the line: its shapes, and three rounds at most unless the CTO decides", () => {
  assert.deepEqual(readSelfReview("- **Self-review:** pass at `1A2b3c4`, 1 round"), { sha: "1a2b3c4", rounds: 1 });
  assert.equal(readSelfReview("Self-review: I looked twice.\n\nSelf-review: pass at 1a2b3c4, 2 rounds").rounds, 2);
  for (const bad of ["", "Self-review: looks good", "Self-review: fail at 1a2b3c4, 2 rounds", "Self-review: pass at 1a2b3c4", "Self-review: pass at 1a2b3c4, 0 rounds"]) {
    assert.ok(readSelfReview(bad).problem, bad);
  }
  assert.equal(readSelfReview("Self-review: pass at 1a2b3c4, 3 rounds").rounds, 3);
  assert.match(readSelfReview("Self-review: pass at 1a2b3c4, 4 rounds (CTO said so)").problem, /limit/);
  assert.equal(readSelfReview("Self-review: pass at 1a2b3c4, 4 rounds (CTO, https://context.lc/x)").rounds, 4);
});

test("only notes and pictures go unreviewed, not Markdown that something runs", () => {
  for (const path of ["docs/staging.md", "README.md", "apps/mcp/README.md", "apps/mobile/assets/a.png"]) assert.equal(isReviewed(path), false, path);
  for (const path of ["CLAUDE.md", "AGENTS.md", ".claude/skills/x/SKILL.md", "plugins/context/skills/login/SKILL.md", "docs/design/mock.html", "requirements.txt", "a.svg"]) {
    assert.equal(isReviewed(path), true, path);
  }
});

test("who needs no line", () => {
  const code = [{ filename: "apps/x.js" }];
  const start = Date.parse(START);
  const pull = (rest) => ({ labels: [], author: "someone", createdAt: new Date(start).toISOString().replace(".000", ""), files: code, ...rest });
  assert.equal(exempt(pull(), start), "");
  assert.equal(exempt(pull({ labels: ["trivial"] }), start), "");
  assert.match(exempt(pull({ labels: ["Hotfix"] }), start), /hotfix/);
  assert.match(exempt(pull({ author: "dependabot[bot]" }), start), /dependabot/);
  assert.equal(exempt(pull({ author: "dependabot-helper" }), start), "");
  assert.match(exempt(pull({ files: [{ filename: "docs/a.md" }] }), start), /notes/);
  assert.equal(exempt(pull({ files: [{ filename: "docs/a.md", previous_filename: "apps/a.js" }] }), start), "");
  assert.equal(exempt(pull({ files: Array(MAX_FILES).fill({ filename: "docs/a.md" }) }), start), "");
  const early = new Date(start - 1000).toISOString();
  assert.match(exempt(pull({ createdAt: early }), start + 1000), /before the rule/);
  assert.equal(exempt(pull({ createdAt: early }), start + 4 * 24 * 60 * 60 * 1000), "");
});

test("a change with no patch is compared by its bytes, and by its status and old name", () => {
  const file = (rest) => [{ filename: "a.json", status: "modified", sha: "1", ...rest }];
  const none = () => assert.fail("asked for the head's files");
  assert.deepEqual(changedSince(file(), file(), none), []);
  assert.deepEqual(changedSince(file(), file({ sha: "2" }), none), ["a.json"]);
  assert.deepEqual(changedSince(file(), file({ status: "added" }), none), ["a.json"]);
  assert.deepEqual(changedSince(file(), file({ previous_filename: "b.json" }), none), ["a.json"]);
});

test("a change with more files than GitHub lists is reviewed at its head", () => {
  const work = repo();
  const many = Object.fromEntries(Array.from({ length: MAX_FILES }, (_, i) => [`apps/many/${i}.js`, ["x"]]));
  const first = work.commit(many);
  assert.ok(check(work, at(first)).ok);
  work.commit({ "docs/a.md": ["note"] });
  assert.match(check(work, at(first)).said, /this big/);
  const small = repo();
  const one = small.commit({ "apps/x.js": plus(10) });
  small.commit(many);
  assert.match(check(small, at(one)).said, /this big/);
  const shrunk = repo();
  const big = shrunk.commit(many);
  shrunk.commit(Object.fromEntries(Object.keys(many).slice(1).map((name) => [name, null])));
  assert.match(check(shrunk, at(big)).said, /this big/);
});
