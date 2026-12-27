// The self-review line (scripts/pr-self-review.mjs), run as the merge check runs it: the real script against a git
// repository it fetches from, with a `gh` on PATH that answers for the pull requests and commits in it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { ACCESS_PATHS, inGrace, isAccess, isReviewed, readAccessReview, readSelfReview } from "./pr-self-review.mjs";

const SCRIPT = fileURLToPath(new URL("./pr-self-review.mjs", import.meta.url));
const room = mkdtempSync(join(tmpdir(), "self-review-"));
after(() => rmSync(room, { recursive: true, force: true }));

const FAKE_GH = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = process.argv[3];
const answer = (value) => process.stdout.write(JSON.stringify(value));
const fail = (code) => { process.stderr.write("gh: failed (HTTP " + code + ")\\n"); process.exit(1); };
const world = JSON.parse(readFileSync(process.env.FAKE_WORLD, "utf8"));
let read;
if (world.down && path.includes(world.down)) fail(502);
if ((read = /\\/pulls\\/(\\d+)$/.exec(path))) world.pulls[read[1]] ? answer(world.pulls[read[1]]) : fail(404);
else if (path.includes("/commits?path=scripts/pr-self-review.mjs&sha=main")) answer(world.landed ? [{ commit: { committer: { date: "2099-01-01T00:00:00Z" } } }, { commit: { committer: { date: world.landed } } }] : []);
else if ((read = /\\/commits\\/(\\w+)$/.exec(path))) {
  try { answer({ sha: execFileSync("git", ["-C", world.repo, "rev-parse", "--verify", read[1] + "^{commit}"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() }); }
  catch { fail(422); }
} else fail(500);
`;
const bin = join(room, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "gh"), FAKE_GH);
chmodSync(join(bin, "gh"), 0o755);

const BASE = Array.from({ length: 30 }, (_, i) => `line ${i}`);
const LANDED = "2026-12-27T15:00:00Z";
const plus = (at, line = "mine", from = BASE) => [...from.slice(0, at), line, ...from.slice(at)];
let made = 0;

/** A repository with `main` and the pull request's branch, `work`, checked out. */
function repo() {
  const name = `o/r${(made += 1)}`;
  const dir = join(room, name);
  mkdirSync(dir, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const commit = (files) => {
    for (const [path, lines] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      if (lines === null) rmSync(join(dir, path));
      else writeFileSync(join(dir, path), `${lines.join("\n")}\n`);
    }
    git("add", "-A");
    git("commit", "-qm", "c");
    return git("rev-parse", "HEAD");
  };
  git("init", "-qb", "main");
  git("config", "uploadpack.allowFilter", "true");
  git("config", "uploadpack.allowAnySHA1InWant", "true");
  commit({ "apps/x.js": BASE, "apps/z.js": BASE });
  git("checkout", "-qb", "work");
  const onMain = (files) => {
    git("checkout", "-q", "main");
    const sha = commit(files);
    git("checkout", "-q", "work");
    return sha;
  };
  return { name, dir, git, commit, onMain, update: () => git("merge", "-q", "--no-edit", "main") };
}

function check({ name, dir, git }, body, { env = {}, pull = {}, pulls = {}, ...world } = {}) {
  const live = { body, head: { sha: git("rev-parse", "HEAD") }, base: { ref: "main" }, created_at: "2026-12-27T15:00:01Z", ...pull };
  const file = join(room, "world.json");
  const temp = join(room, "tmp");
  mkdirSync(temp, { recursive: true });
  writeFileSync(file, JSON.stringify({ repo: dir, landed: LANDED, pulls: { 7: live, ...pulls }, ...world }));
  const run = spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: { PATH: `${bin}${delimiter}${process.env.PATH}`, TMPDIR: temp, PR: "7", GH_TOKEN: "t", GITHUB_REPOSITORY: name, GITHUB_SERVER_URL: `file://${room}`, FAKE_WORLD: file, GIT_ALLOW_PROTOCOL: "file", ...env },
  });
  assert.deepEqual(readdirSync(temp), [], "the script left its folder behind");
  return { ok: run.status === 0, said: run.stdout + run.stderr };
}
const at = (sha, rest = "1 round") => `Follows: none\n\nSelf-review: pass at ${sha.slice(0, 8)}, ${rest}`;
const passes = (...args) => {
  const { ok, said } = check(...args);
  assert.ok(ok, said);
  return said;
};
const refuses = (pattern, ...args) => {
  const { ok, said } = check(...args);
  assert.equal(ok, false, said);
  assert.match(said, pattern);
};

test("a pass at the head merges; no line, and a pass on another change, stop it", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(10) });
  assert.match(passes(work, at(first)), /reviewed at/);
  refuses(/no "Self-review:" line/, work, "Follows: none");
  work.commit({ "apps/x.js": plus(10, "something else") });
  refuses(/not the one reviewed.*apps\/x\.js/, work, at(first));
});

test("in a merge group the pull request is the one its branch names", () => {
  const work = repo();
  work.commit({ "apps/x.js": plus(10) });
  refuses(/no "Self-review:"/, work, "", { env: { PR: "", MERGE_GROUP_REF: `refs/heads/gh-readonly-queue/main/pr-7-${"a".repeat(40)}` } });
  assert.match(passes(work, "", { env: { PR: "" } }), /no pull request/);
});

test("a check moved to a twin of its function after the review is a change", () => {
  const twins = (first, second) => ["function readPrivate() {", "a", "b", "c", ...first, "d", "e", "f", "}", "function readPublic() {", "a", "b", "c", ...second, "d", "e", "f", "}"];
  const work = repo();
  work.onMain({ "apps/x.js": twins([], []) });
  work.update();
  const first = work.commit({ "apps/x.js": twins(["mustSee();"], []) });
  work.commit({ "apps/x.js": twins([], ["mustSee();"]) });
  refuses(/x\.js/, work, at(first));
});

test("a file added, taken out or made runnable after the review is a change", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(10), "apps/x.test.js": ["test"] });
  work.commit({ "apps/x.test.js": null });
  refuses(/x\.test\.js/, work, at(first));
  work.commit({ "apps/x.test.js": ["test"], "apps/y.js": ["new"] });
  refuses(/apps\/y\.js/, work, at(first));
  work.commit({ "apps/y.js": null });
  passes(work, at(first));
  chmodSync(join(work.dir, "apps/x.js"), 0o755);
  work.commit({});
  refuses(/x\.js/, work, at(first));
});

test("an update from main keeps the pass, right beside the change too, and so does a later note", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(20) });
  work.onMain({ "apps/x.js": plus(17, "theirs"), "apps/z.js": plus(5, "theirs") });
  work.update();
  work.commit({ "docs/a.md": ["note"] });
  passes(work, at(first));
  // Main moves on without this pull request.
  work.onMain({ "apps/z.js": ["all new"] });
  passes(work, at(first));
});

test("a conflict settled by hand needs another look", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(20) });
  work.onMain({ "apps/x.js": plus(20, "theirs") });
  assert.throws(() => work.update());
  work.commit({ "apps/x.js": plus(20, "theirs", plus(20)) });
  refuses(/not the one reviewed.*x\.js/, work, at(first));
});

test("a file one side deleted and the other changed needs another look, whichever is kept", () => {
  const deleted = repo();
  const first = deleted.commit({ "apps/x.js": null, "apps/y.js": ["new"] });
  deleted.onMain({ "apps/x.js": plus(20, "theirs") });
  assert.throws(() => deleted.update());
  deleted.commit({ "apps/x.js": plus(20, "theirs") });
  refuses(/not the one reviewed.*x\.js/, deleted, at(first));
  const kept = repo();
  const other = kept.commit({ "apps/x.js": plus(20) });
  kept.onMain({ "apps/x.js": null });
  assert.throws(() => kept.update());
  kept.commit({ "apps/x.js": plus(20) });
  refuses(/not the one reviewed.*x\.js/, kept, at(other));
});

test("a list that .gitattributes merges by union keeps the pass", () => {
  const work = repo();
  work.onMain({ ".gitattributes": ["unit.list merge=union"], "unit.list": ["a", "b"] });
  work.update();
  const first = work.commit({ "unit.list": ["a", "b", "mine"] });
  work.onMain({ "unit.list": ["a", "b", "theirs"] });
  work.update();
  passes(work, at(first));
  work.git("reset", "-q", "--hard", first);
  work.git("rebase", "-q", "main");
  passes(work, at(first));
  work.commit({ "unit.list": ["a", "b", "mine"] });
  refuses(/unit\.list/, work, at(first));
  // Main's rules count, not those the reviewed commit still had.
  const dropped = repo();
  dropped.onMain({ ".gitattributes": ["*.list merge=union"], "unit.list": ["a", "b"] });
  dropped.update();
  const other = dropped.commit({ "unit.list": ["a", "b", "mine"] });
  dropped.onMain({ ".gitattributes": ["# none"], "unit.list": ["a", "b", "theirs"] });
  dropped.update();
  refuses(/unit\.list/, dropped, at(other));
  dropped.commit({ "unit.list": ["a", "b", "theirs", "mine"] });
  refuses(/unit\.list/, dropped, at(other));
});

test("the upper layer of a stack keeps its pass once the lower one has landed", () => {
  const work = repo();
  const low = work.commit({ "apps/low.js": ["low"], "apps/z.js": null });
  const first = work.commit({ "apps/up.js": ["up"] });
  work.git("branch", "lower/one", low);
  passes(work, at(first), { pull: { base: { ref: "lower/one" } } });
  // The lower layer is squash-merged, and the upper one is put on main.
  work.git("checkout", "-q", "main");
  work.git("merge", "-q", "--squash", low);
  work.git("commit", "-qm", "low");
  work.git("checkout", "-qb", "rebased");
  work.git("cherry-pick", first);
  passes(work, at(first));
  work.commit({ "apps/up.js": ["up", "more"] });
  refuses(/\(apps\/up\.js\)/, work, at(first));
});

test("a layer of a stack is judged against the layer below it", () => {
  const work = repo();
  work.git("branch", "lower/one", work.commit({ "apps/low.js": ["low"] }));
  work.commit({ "docs/a.md": ["note"] });
  assert.match(passes(work, "", { pull: { base: { ref: "lower/one" } } }), /notes or pictures/);
  refuses(/no "Self-review:"/, work, "");
});

test("a commit GitHub doesn't have, and an answer it doesn't give, never pass", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(10) });
  work.commit({ "docs/a.md": ["note"] });
  passes(work, at(first));
  refuses(/is not in this repository/, work, at("f".repeat(40)));
  work.git("branch", "deadbee");
  refuses(/is not in this repository/, work, at("deadbee"));
  refuses(/HTTP 502/, work, at(first), { down: "/commits/" });
  refuses(/HTTP 502/, work, "", { down: "/commits?" });
  refuses(/HTTP 502/, work, at(first), { down: "/pulls/" });
  refuses(/Command failed: git/, work, at(first), { pull: { head: { sha: "e".repeat(40) } } });
  refuses(/Command failed: git/, work, at(first), { env: { GITHUB_SERVER_URL: `file://${room}/nowhere` } });
  refuses(/GH_TOKEN/, work, at(first), { env: { GH_TOKEN: "" } });
});

test("the exact undoing of a merge needs no line; anything more, or a claim of one, does", () => {
  const work = repo();
  const undone = work.onMain({ "apps/x.js": plus(10, "broken"), "apps/new.js": ["new"] });
  work.onMain({ "apps/z.js": plus(5, "after it") });
  work.update();
  const pulls = { 5: { merged_at: "2026-12-27T14:00:00Z", merge_commit_sha: undone }, 6: { merged_at: null, merge_commit_sha: undone } };
  work.commit({ "apps/x.js": BASE, "apps/new.js": null });
  assert.match(passes(work, "- Reverts o/r#5\n\nFollows: #5 (incomplete)", { pulls }), /exact revert/);
  refuses(/no "Self-review:"/, work, "Undoes #5", { pulls });
  refuses(/no "Self-review:"/, work, "Reverts #6", { pulls });
  refuses(/no "Self-review:"/, work, "Reverts #5\nReverts #6", { pulls });
  refuses(/no "Self-review:"/, work, "Reverts #5", { pulls: { 5: { ...pulls[5], body: "Reverts #4" } } });
  refuses(/no "Self-review:"/, work, "Reverts #5", { pulls: { 5: { ...pulls[5], title: 'Revert "A thing"' } } });
  work.commit({ "apps/x.js": plus(3, "and one more thing") });
  refuses(/no "Self-review:"/, work, "Reverts #5's limit and adds a thing", { pulls });
});

test("an exact revert may also drop its own line that a union merge left behind, and nothing else", () => {
  const work = repo();
  work.onMain({ ".gitattributes": ["*.list merge=union"], "unit.list": ["a", "b"] });
  const undone = work.onMain({ "unit.list": ["a", "b", "broken"], "apps/broken.js": ["broken"], "apps/x.js": plus(10, "broken") });
  work.onMain({ "unit.list": ["a", "b", "broken", "after"] });
  work.update();
  const pulls = { 5: { merged_at: "2026-12-27T14:00:00Z", merge_commit_sha: undone } };
  const code = { "apps/broken.js": null, "apps/x.js": BASE };
  work.commit({ ...code, "unit.list": ["a", "b", "broken", "after"] });
  assert.match(passes(work, "Reverts #5", { pulls }), /exact revert/);
  work.commit({ "unit.list": ["a", "b", "after"] });
  assert.match(passes(work, "Reverts #5", { pulls }), /exact revert/);
  const lists = [["a", "b"], ["a", "after"], ["a", "b", "after", "more"], ["a", "b", "changed", "after"], null];
  for (const list of lists) {
    work.commit({ "unit.list": list });
    refuses(/no "Self-review:"/, work, "Reverts #5", { pulls });
  }
  work.commit({ "unit.list": ["a", "b", "after"] });
  chmodSync(join(work.dir, "unit.list"), 0o755);
  work.commit({});
  refuses(/no "Self-review:"/, work, "Reverts #5", { pulls });
  // A file with no union rule has to be git's own undoing to the line.
  chmodSync(join(work.dir, "unit.list"), 0o644);
  work.commit({ "apps/x.js": BASE.slice(0, -1) });
  refuses(/no "Self-review:"/, work, "Reverts #5", { pulls });
  work.commit({ "apps/x.js": [...BASE].reverse() });
  refuses(/no "Self-review:"/, work, "Reverts #5", { pulls });
  // Nor may it take out a line like #5's that somebody else added since, or settle a conflict its own way.
  const [like, gone] = [repo(), repo()];
  const [its, itself] = [like, gone].map((one) => one.onMain({ "apps/x.js": plus(5, "guard();") }));
  like.onMain({ "apps/x.js": plus(25, "guard();", plus(5, "guard();")) });
  like.update();
  like.commit({ "apps/x.js": BASE });
  refuses(/no "Self-review:"/, like, "Reverts #5", { pulls: { 5: { ...pulls[5], merge_commit_sha: its } } });
  gone.onMain({ "apps/x.js": null });
  gone.update();
  gone.commit({ "apps/x.js": BASE });
  refuses(/no "Self-review:"/, gone, "Reverts #5", { pulls: { 5: { ...pulls[5], merge_commit_sha: itself } } });
  // Each row is the list before #5, after it, and on main now; then the undoings that pass and those that don't.
  const rows = [
    // Of two equal lines, one is #5's, wherever they stand.
    ["ab", "abs", "absms", ["abms", "absm"], ["abm"]],
    ["abcdef", "asbcdef", "asbcdefs", ["abcdefs"], ["abcdef"]],
    // A line that #5 only moved was there before it.
    ["kabc", "abck", "abckz", ["kabcz"], ["abcz"]],
    // One that #5 took out comes back, on either side of a line added since.
    ["abx", "ab", "abz", ["abzx", "abxz"], ["abx"]],
    ["abo", "abn", "abnz", ["abnzo", "abzo"], ["abz"]],
    // All of its lines or none.
    ["ab", "abno", "abnz", ["abz"], ["abzz"]],
    ["ab", "abno", "abnoz", ["abz"], ["abnz", "aboz"]],
  ];
  for (const [before, after, now, right, wrong] of rows) {
    const one = repo();
    one.onMain({ ".gitattributes": ["*.list merge=union"], "unit.list": [...before] });
    const merged = one.onMain({ "unit.list": [...after] });
    one.onMain({ "unit.list": [...now] });
    one.update();
    const world = { pulls: { 5: { ...pulls[5], merge_commit_sha: merged } } };
    for (const list of right) {
      one.commit({ "unit.list": [...list] });
      assert.match(passes(one, "Reverts #5", world), /exact revert/);
    }
    for (const list of wrong) {
      one.commit({ "unit.list": [...list] });
      refuses(/no "Self-review:"/, one, "Reverts #5", world);
    }
  }
  // Git's own revert passes, though it puts the lines in the other order.
  const own = repo();
  own.onMain({ ".gitattributes": ["*.list merge=union"], "unit.list": ["a", "b", "x"] });
  const cut = own.onMain({ "unit.list": ["a", "b"] });
  own.onMain({ "unit.list": ["a", "b", "after"] });
  own.update();
  own.git("revert", "--no-edit", cut);
  assert.match(passes(own, "Reverts #5", { pulls: { 5: { ...pulls[5], merge_commit_sha: cut } } }), /exact revert/);
});

test("only notes and pictures go unreviewed, not Markdown that something runs", () => {
  const work = repo();
  work.commit({ "docs/a.md": ["note"] });
  assert.match(passes(work, ""), /notes or pictures/);
  work.commit({ "CLAUDE.md": ["rule"] });
  refuses(/no "Self-review:"/, work, "");
  const moved = repo();
  moved.onMain({ "apps/skill.md": BASE });
  moved.update();
  moved.commit({ "apps/skill.md": null, "docs/skill.md": BASE });
  refuses(/no "Self-review:"/, moved, "");
  for (const path of ["docs/staging.md", "README.md", "apps/mcp/README.md", "apps/mobile/assets/a.png"]) assert.equal(isReviewed(path), false, path);
  for (const path of ["AGENTS.md", ".claude/skills/x/SKILL.md", ".claude/commands/README.md", ".claude/a.png", "plugins/context/skills/login/SKILL.md", "docs/design/mock.html", "requirements.txt", "a.svg"]) {
    assert.equal(isReviewed(path), true, path);
  }
});

test("a pull request opened before the rule reached main has three days without the line", () => {
  const work = repo();
  work.commit({ "apps/x.js": plus(10) });
  const landed = new Date(Date.now() - 1000).toISOString();
  const early = { created_at: "2026-12-20T00:00:00Z" };
  assert.match(passes(work, "", { landed, pull: early }), /before the rule/);
  assert.match(passes(work, "", { landed: null }), /before the rule/);
  refuses(/no "Self-review:"/, work, "", { landed, pull: { created_at: "2099-01-01T00:00:00Z" } });
  const [start, day] = [Date.parse(LANDED), 24 * 60 * 60 * 1000];
  assert.equal(inGrace("2026-12-20T00:00:00Z", LANDED, start + 2.9 * day), true);
  assert.equal(inGrace("2026-12-20T00:00:00Z", LANDED, start + 3 * day), false);
});

test("the line: its shapes, and three rounds at most unless the CTO decides", () => {
  assert.deepEqual(readSelfReview("- **Self-review:** pass at `1A2b3c4`, 1 round"), { sha: "1a2b3c4", rounds: 1 });
  assert.equal(readSelfReview("Self-review: pass at 1a2b3c4, 1 round\nSelf-review: pass at 2b3c4d5, 2 rounds\nSelf-review: that was the last.").sha, "2b3c4d5");
  assert.equal(readSelfReview("Self-review: I looked twice.\n\nSelf-review: pass at 1a2b3c4, 2 rounds").rounds, 2);
  for (const bad of ["", "Self-review: looks good", "Self-review: fail at 1a2b3c4, 2 rounds", "Self-review: pass at 1a2b3c4", "Self-review: pass at 1a2b3c4, 0 rounds"]) {
    assert.ok(readSelfReview(bad).problem, bad);
  }
  assert.equal(readSelfReview("Self-review: pass at 1a2b3c4, 3 rounds").rounds, 3);
  for (const no of ["(CTO said so)", "(https://context.lc/x)"]) assert.match(readSelfReview(`Self-review: pass at 1a2b3c4, 4 rounds ${no}`).problem, /limit/);
  assert.equal(readSelfReview("Self-review: pass at 1a2b3c4, 4 rounds (CTO, https://context.lc/x)").rounds, 4);
});

test("a change to an access file needs a second bot too, on that file as it is now", () => {
  const ACCESS = "apps/mcp/src/workspaceStore/access.js";
  const work = repo();
  work.onMain({ [ACCESS]: BASE });
  work.update();
  const first = work.commit({ [ACCESS]: plus(10) });
  const second = (sha) => `Access review: pass at ${sha.slice(0, 8)}, Bug Basher (https://example.invalid/r)`;
  refuses(/no "Access review:" line, and .*access\.js/, work, at(first));
  refuses(/no "Self-review:"/, work, second(first));
  assert.match(passes(work, `${at(first)}\n${second(first)}`), /by a second bot/);
  refuses(/is not in this repository/, work, `${at(first)}\n${second("f".repeat(40))}`);
  // A later change elsewhere needs the self-review again, not the second bot.
  const elsewhere = work.commit({ "apps/x.js": plus(10) });
  passes(work, `${at(elsewhere)}\n${second(first)}`);
  // An update from main keeps both.
  work.onMain({ [ACCESS]: plus(25, "theirs") });
  work.update();
  passes(work, `${at(elsewhere)}\n${second(first)}`);
  const last = work.commit({ [ACCESS]: plus(3, "more", plus(10, "mine", plus(25, "theirs"))) });
  refuses(/not the one reviewed.*access\.js/, work, `${at(last)}\n${second(first)}`);
  // One opened before the rule, or an exact revert, is excused from both lines, but never with a stale one.
  const early = { landed: new Date(Date.now() - 1000).toISOString(), pull: { created_at: "2026-12-20T00:00:00Z" } };
  assert.match(passes(work, at(last), early), /before the rule/);
  refuses(/not the one reviewed/, work, `${at(last)}\n${second(first)}`, early);
  refuses(/not the one reviewed/, work, at(first), early);
});

test("a stale pass on an access file taken out, or moved away, is seen", () => {
  const work = repo();
  work.onMain({ "apps/convex/functions/lib/grants/a.ts": BASE });
  work.update();
  const sha = work.commit({ "apps/convex/functions/lib/grants/a.ts": null, "apps/b.ts": BASE });
  refuses(/no "Access review:"/, work, at(sha));
});

test("which files are access files: the CTO's list, whatever they are called, but not a README, and every one exists", () => {
  for (const path of ["apps/mcp/src/workspaceStore/orgLive.js", "apps/convex/functions/lib/grants/x/y.ts", "apps/convex/functions/lib/flagConnections.ts", "apps/mcp/src/http/mailRunDoor.js", "apps/mcp/src/privacy/engine.js", "apps/mcp/src/privacy/test/rules.spec.js", "scripts/pr-self-review.mjs", "scripts/pr-access-paths.json"]) {
    assert.equal(isAccess(path), true, path);
  }
  for (const path of ["apps/mcp/src/workspaceStore/rows.js", "apps/mcp/test/access.test.mjs", "apps/convex/functions/lib/grants/README.md", "x/apps/mcp/src/http/mailRunDoor.js"]) {
    assert.equal(isAccess(path), false, path);
  }
  // A listed file that is renamed or split takes its place on the list with it.
  for (const path of ACCESS_PATHS) assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${path} is gone: put its new place in scripts/pr-access-paths.json`);
});

test("the access line names a commit, who looked and a link", () => {
  assert.deepEqual(readAccessReview("- **Access review:** pass at `1A2b3c4`, CTO after 30 minutes (https://example.invalid/r)"), { sha: "1a2b3c4" });
  for (const bad of ["", "Access review: fine", "Access review: pass at 1a2b3c4", "Access review: pass at 1a2b3c4, Bug Basher", "Access review: pass at 1a2b3c4, (https://example.invalid/r)"]) {
    assert.ok(readAccessReview(bad).problem, bad);
  }
});

test("a merge that main took back out doesn't return on its old pass", () => {
  // The upper layer of a stack still holds the lower one's code after main reverted it.
  const work = repo();
  const low = work.commit({ "apps/low.js": ["low"] });
  const up = work.commit({ "apps/up.js": ["up"] });
  work.git("checkout", "-q", "main");
  work.git("merge", "-q", "--squash", low);
  work.git("commit", "-qm", "Low (#5)");
  work.git("revert", "--no-edit", "HEAD");
  work.git("checkout", "-q", "work");
  refuses(/main reverted a change to apps\/low\.js/, work, at(up));
  work.update();
  refuses(/main reverted a change to apps\/low\.js/, work, at(up));
  passes(work, at(work.git("rev-parse", "HEAD")));
  // A revert of something this change doesn't touch is no matter.
  const other = repo();
  const first = other.commit({ "apps/x.js": plus(10) });
  other.onMain({ "apps/z.js": plus(3) });
  other.git("checkout", "-q", "main");
  other.git("revert", "--no-edit", "HEAD");
  other.git("checkout", "-q", "work");
  other.update();
  passes(other, at(first));
});

test("an access change that main reverted needs the second bot again too", () => {
  const ACCESS = "apps/mcp/src/workspaceStore/access.js";
  const work = repo();
  const first = work.commit({ [ACCESS]: ["mine"] });
  work.git("checkout", "-q", "main");
  work.git("merge", "-q", "--squash", first);
  work.git("commit", "-qm", "Mine (#5)");
  work.git("revert", "--no-edit", "HEAD");
  work.git("commit", "--allow-empty", "-qm", "Add a thing", "-m", "Reverting it is safe.");
  work.git("checkout", "-q", "work");
  work.update();
  const now = work.git("rev-parse", "HEAD");
  const second = (sha) => `Access review: pass at ${sha}, Bug Basher (https://example.invalid/r)`;
  refuses(/main reverted a change to .*access\.js/, work, `${at(now)}\n${second(first)}`);
  passes(work, `${at(now)}\n${second(now)}`);
  // For the second bot only a reverted access file counts.
  const other = repo();
  const early = other.commit({ [ACCESS]: ["mine"], "apps/x.js": plus(20) });
  other.onMain({ "apps/x.js": plus(2, "theirs") });
  other.git("checkout", "-q", "main");
  other.git("revert", "--no-edit", "HEAD");
  other.git("checkout", "-q", "work");
  other.update();
  passes(other, `${at(other.git("rev-parse", "HEAD"))}\n${second(early)}`);
});

test("a commit on main that only mentions a revert in its text is no matter", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(20) });
  work.git("checkout", "-q", "main");
  writeFileSync(join(work.dir, "apps/x.js"), `${plus(2, "theirs").join("\n")}\n`);
  work.git("commit", "-qam", "Ask again after a revert", "-m", "Reverting it is safe.");
  work.git("checkout", "-q", "work");
  work.update();
  passes(work, at(first));
});

test("an undoing of something that never reached this main is no exact revert", () => {
  const work = repo();
  work.git("checkout", "-qb", "side");
  work.commit({ "apps/evil.js": ["evil"] });
  const undone = work.commit({ "apps/evil.js": null });
  work.git("checkout", "-q", "work");
  work.commit({ "apps/evil.js": ["evil"] });
  refuses(/no "Self-review:"/, work, "Reverts #5", { pulls: { 5: { merged_at: "2026-12-27T14:00:00Z", merge_commit_sha: undone } } });
});

test("a leftover access line doesn't hold a change that touches no access file", () => {
  const work = repo();
  const first = work.commit({ "apps/x.js": plus(10) });
  passes(work, `${at(first)}\nAccess review: pass at ${"f".repeat(40)}, Bug Basher (https://example.invalid/r)`);
});

test("a pull request can't take a file off the access list for itself", () => {
  const work = repo();
  // A file only main's list has stands for one this branch's own copy dropped.
  work.onMain({ "scripts/pr-access-paths.json": ['["apps/off.js"]'], "apps/off.js": BASE });
  work.update();
  const first = work.commit({ "apps/off.js": plus(10) });
  refuses(/no "Access review:" line, and apps\/off\.js/, work, at(first));
});
