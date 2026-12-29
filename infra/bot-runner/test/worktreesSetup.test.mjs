// SUPA-501 PR1: per-helper worktrees are created by the runner, not by the prompt, and removed when the helper ends.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { WORKTREE_DIR, createHelperWorktrees, runGit } from "../src/worktrees.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });

function repoAt(base, name) {
  const dir = join(base, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "test@example.invalid");
  git(dir, "config", "user.name", "Test");
  writeFileSync(join(dir, "README.md"), `# ${name}\n`);
  git(dir, "add", "README.md");
  git(dir, "commit", "-qm", "first");
  return dir;
}

function sandbox(t) {
  const base = mkdtempSync(join(tmpdir(), "helper-worktrees-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const work = join(base, "work");
  mkdirSync(work);
  return { base, work };
}

test("non-code helpers and disabled worktrees get no checkout", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const mail = await createHelperWorktrees({ base: work, group: 1, tasks: [{ kind: "mail" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(mail.root, null);
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-1")), false);
  const off = await createHelperWorktrees({ base: work, group: 2, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "0" } });
  assert.equal(off.root, null);
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-2")), false);
});

test("a code helper with no repositories has no worktree and does not fail", async (t) => {
  const { work } = sandbox(t);
  const space = await createHelperWorktrees({ base: work, group: 3, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(space.root, null);
  assert.equal(space.error, undefined);
});

test("a configured repository that is not on disk fails setup instead of falling back to the shared checkout", async (t) => {
  const { work } = sandbox(t);
  const space = await createHelperWorktrees({
    base: work, group: 3, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work, REPOS: "Supa-Media/context" },
  });
  assert.equal(space.error, "worktree-setup");
  repoAt(work, "context");
  let attempted = false;
  const partial = await createHelperWorktrees({
    run: async () => { attempted = true; return { ok: false }; },
    base: work, group: 3, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work, REPOS: "Supa-Media/context\nSupa-Media/tex" },
  });
  assert.equal(attempted, false);
  assert.equal(partial.error, "worktree-setup", "a missing repository fails setup rather than accepting a partial set");
});

test("a worktree over the disk cap is swept and the helper gets a clean setup error", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "big");
  // One tracked ~1.2 MiB file (kept under 2 MiB so no special handling) pushes the checkout over a 1 MiB cap.
  writeFileSync(join(repo, "big.txt"), "x".repeat(1_200_000));
  git(repo, "add", "big.txt");
  git(repo, "commit", "-qm", "big");
  const space = await createHelperWorktrees({
    base: work, group: 4, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work, HELPER_WORKTREE_MAX_MIB: "1" },
  });
  assert.equal(space.error, "worktree-disk-limit");
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-4")), false);
  assert.doesNotMatch(git(repo, "worktree", "list"), /wt-4/);
});

test("a failed git worktree add cleans up what it made and returns a setup error", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const calls = [];
  const run = async (args) => {
    calls.push(args[0]);
    if (args[0] === "worktree" && args[1] === "add") return { ok: false, stdout: "", stderr: "boom" };
    return { ok: true, stdout: "", stderr: "" };
  };
  const space = await createHelperWorktrees({ base: work, group: 5, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, run });
  assert.equal(space.error, "worktree-setup");
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-5")), false);
  assert.ok(calls.includes("worktree"));
});

test("when a later repository fails to add, the earlier worktree and registrations are removed and the group can retry", async (t) => {
  const { work } = sandbox(t);
  const first = repoAt(work, "first");
  const second = repoAt(work, "second");
  let adds = 0;
  const run = async (args, opts) => {
    if (args[0] === "worktree" && args[1] === "add") {
      adds += 1;
      if (adds === 2) return { ok: false, stdout: "", stderr: "boom" };
    }
    return runGit(args, opts);
  };
  const space = await createHelperWorktrees({ base: work, group: 6, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, run });
  assert.equal(space.error, "worktree-setup");
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-6")), false);
  assert.doesNotMatch(git(first, "worktree", "list"), /wt-6/);
  assert.doesNotMatch(git(second, "worktree", "list"), /wt-6/);
  const retried = await createHelperWorktrees({ base: work, group: 6, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(retried.error, undefined);
  assert.deepEqual(retried.repos, ["first", "second"]);
  await retried.cleanup();
});

test("a group logs both refused repositories once, then logs a successful retry", async t => {
  const { work } = sandbox(t);
  const repos = ["first", "second"].map(name => repoAt(work, name));
  const events = [];
  t.mock.method(console, "log", line => events.push(JSON.parse(line)));
  const space = await createHelperWorktrees({ base: work, group: 7, tasks: [{ step: "code" }], env: {} });
  for (const repo of repos) git(repo, "worktree", "lock", join(space.root, basename(repo)));
  assert.equal(await space.cleanup(), false);
  const failure = events.filter(e => e.event === "worktree_cleanup_failed");
  assert.equal(failure.length, 1);
  assert.equal(failure[0].refused, 2);
  assert.equal(failure[0].removed, 0);
  assert.equal(failure[0].repoIndex, 0);
  assert.deepEqual(failure[0].additional, [{ check: "locked", repoIndex: 1 }]);
  for (const repo of repos) git(repo, "worktree", "unlock", join(space.root, basename(repo)));
  assert.equal(await space.cleanup(), true);
  assert.equal(events.at(-1).attempt, 2);
  assert.equal(events.at(-1).removed, 2);
  assert.equal(events.at(-1).refused, 0);
  assert.equal(existsSync(space.root), false);
  for (const repo of repos) assert.doesNotMatch(git(repo, "worktree", "list"), /wt-7/);
});
