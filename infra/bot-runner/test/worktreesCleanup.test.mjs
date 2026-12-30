import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHelperWorktrees, runGit } from "../src/worktrees.mjs";
import { outcomeOf } from "../src/texHelperScripts.js";

async function checkout(t, run = runGit, overrides = {}) {
  const base = mkdtempSync(join(tmpdir(), "cleanup-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const path = join(base, "repo");
  const git = (...args) => execFileSync("git", ["-C", path, ...args], { encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", path]);
  git("config", "user.email", "helper@example.invalid");
  git("config", "user.name", "Helper");
  git("commit", "-qm", "first", "--allow-empty");
  const space = await createHelperWorktrees({ base, group: 1, tasks: [{ step: "code" }], env: {}, run, ...overrides });
  if (!Object.keys(overrides).length) assert.equal(space.error, undefined);
  return { space, git };
}

test("cleanup preserves a locked registration and checkout until unlocked", async (t) => {
  const { space, git } = await checkout(t);
  git("worktree", "lock", space.cwd);
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "locked" });
  assert.ok(existsSync(space.cwd));
  git("worktree", "unlock", space.cwd);
  assert.equal(await space.cleanup(), true);
  assert.equal(space.cleanup.failure, null, "a later successful cleanup clears the refusal");
  assert.doesNotMatch(git("worktree", "list"), /wt-1/);
});

test("cleanup reports branch-changed when the helper switched branches", async (t) => {
  const { space, git } = await checkout(t);
  git("-C", space.cwd, "checkout", "-q", "-b", "bug-basher/other");
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "branch-changed" });
  assert.ok(existsSync(space.cwd));
});

test("cleanup reports detached when the helper detached HEAD", async (t) => {
  const { space, git } = await checkout(t);
  git("-C", space.cwd, "checkout", "-q", "--detach");
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "detached" });
});

test("cleanup reports head-lock when another writer holds HEAD.lock, and retries after release", async (t) => {
  const { space, git } = await checkout(t);
  const admin = git("-C", space.cwd, "rev-parse", "--absolute-git-dir");
  const lock = join(admin, "HEAD.lock");
  writeFileSync(lock, "other writer", { flag: "wx" });
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "head-lock" });
  rmSync(lock);
  assert.equal(await space.cleanup(), true);
  assert.doesNotMatch(git("worktree", "list"), /wt-1/);
});

test("cleanup reports chmod when the permission walk refuses the checkout", async (t) => {
  let fail = false;
  const { space, git } = await checkout(t, runGit, { makeCleanupWritable: async () => !fail });
  fail = true;
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "chmod" });
  assert.ok(existsSync(space.cwd));
  fail = false;
  assert.equal(await space.cleanup(), true);
  assert.doesNotMatch(git("worktree", "list"), /wt-1/);
});

test("cleanup reports remove-failed when git worktree remove fails, and retries", async (t) => {
  let fail = false;
  const { space, git } = await checkout(t, async (args, opts) => {
    if (fail && args[0] === "worktree" && args[1] === "remove") return { ok: false, stdout: "", stderr: "fuse" };
    return runGit(args, opts);
  });
  fail = true;
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "remove-failed" });
  assert.ok(existsSync(space.cwd));
  fail = false;
  assert.equal(await space.cleanup(), true);
  assert.doesNotMatch(git("worktree", "list"), /wt-1/);
});

test("cleanup names a failed worktree list, missing registration, wrong ref format and admin mismatch", async (t) => {
  const listed = await checkout(t, async (args, opts) => {
    if (args[0] === "worktree" && args[1] === "list") return { ok: false, stdout: "", stderr: "boom" };
    return runGit(args, opts);
  });
  assert.equal(await listed.space.cleanup(), false);
  assert.deepEqual(listed.space.cleanup.failure, { repoIndex: 0, check: "worktree-list" });

  const unregistered = await checkout(t, async (args, opts) => {
    if (args[0] === "worktree" && args[1] === "list") return { ok: true, stdout: "", stderr: "" };
    return runGit(args, opts);
  });
  assert.equal(await unregistered.space.cleanup(), false);
  assert.deepEqual(unregistered.space.cleanup.failure, { repoIndex: 0, check: "unregistered" });

  const format = await checkout(t, async (args, opts) => {
    if (args[0] === "rev-parse" && args[1] === "--show-ref-format") return { ok: true, stdout: "reftable\n", stderr: "" };
    return runGit(args, opts);
  });
  assert.equal(await format.space.cleanup(), false);
  assert.deepEqual(format.space.cleanup.failure, { repoIndex: 0, check: "ref-format" });

  let mismatch = false;
  const admin = await checkout(t, async (args, opts) => {
    if (mismatch && args[0] === "rev-parse" && args[1] === "--absolute-git-dir") return { ok: true, stdout: "/elsewhere\n", stderr: "" };
    return runGit(args, opts);
  });
  mismatch = true;
  assert.equal(await admin.space.cleanup(), false);
  assert.deepEqual(admin.space.cleanup.failure, { repoIndex: 0, check: "admin-mismatch" });
});

test("cleanup reports identity when the checkout or its admin directory is gone", async (t) => {
  const missingAdmin = await checkout(t);
  const admin = missingAdmin.git("-C", missingAdmin.space.cwd, "rev-parse", "--absolute-git-dir");
  rmSync(admin, { recursive: true, force: true });
  assert.equal(await missingAdmin.space.cleanup(), false);
  assert.deepEqual(missingAdmin.space.cleanup.failure, { repoIndex: 0, check: "identity" });

  const moved = await checkout(t);
  renameSync(moved.space.cwd, moved.space.cwd + "-moved");
  assert.equal(await moved.space.cleanup(), false);
  assert.deepEqual(moved.space.cleanup.failure, { repoIndex: 0, check: "identity" });
});

test("cleanup reports root-not-empty for a stray file or extra worktree in the group root", async (t) => {
  const stray = await checkout(t);
  writeFileSync(join(stray.space.root, "scratch.txt"), "keep for inspection");
  assert.equal(await stray.space.cleanup(), false);
  assert.deepEqual(stray.space.cleanup.failure, { check: "root-not-empty" });
  assert.equal(existsSync(join(stray.space.root, "scratch.txt")), true);

  const extra = await checkout(t);
  extra.git("-C", extra.space.cwd, "worktree", "add", "-q", "--detach", join(extra.space.root, "extra"));
  assert.equal(await extra.space.cleanup(), false);
  assert.deepEqual(extra.space.cleanup.failure, { check: "root-not-empty" });
  assert.ok(existsSync(join(extra.space.root, "extra")));
});

test("cleanup reports root-identity when the group root is replaced during removal", async (t) => {
  let swap = false;
  let root;
  const { space } = await checkout(t, async (args, opts) => {
    const result = await runGit(args, opts);
    if (swap && result.ok && args[0] === "worktree" && args[1] === "remove") {
      renameSync(root, root + "-moved");
      mkdirSync(root);
    }
    return result;
  });
  root = space.root;
  swap = true;
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { check: "root-identity" });
});

test("cleanup keeps an advanced branch even when its tip changes just before deletion", async (t) => {
  let advanced;
  const { space, git } = await checkout(t, (args, opts) => {
    if (args[0] === "branch" && args[1] === "-D" || args[0] === "update-ref" && args.includes("-d")) {
      advanced = git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "concurrent work");
      git("update-ref", ref, advanced);
    }
    return runGit(args, opts);
  });
  const ref = git("-C", space.cwd, "symbolic-ref", "HEAD");
  assert.equal(await space.cleanup(), true);
  assert.ok(advanced);
  assert.equal(git("rev-parse", "--verify", ref), advanced);
});

test("Tex never retries completed work on cleanup failure even with a quota mention", () => {
  for (const report of ["done", "updated quota"]) {
    const answer = outcomeOf({ status: "failed", reason: "worktree", detail: "worktree-cleanup", report });
    assert.equal(answer.retry, false);
    assert.equal(answer.answer, report);
  }
});

for (const phase of ["root", "admin", "shared", "checkout", "measurement"]) {
  test("setup rolls back a failed " + phase + " check", async (t) => {
    let calls = 0;
    const { space, git } = await checkout(t, runGit, {
      makeWritable: async () => ++calls !== ["", "root", "admin", "checkout"].indexOf(phase),
      makeSharedWritable: async () => phase !== "shared",
      du: async () => phase === "measurement" ? null : 1,
    });
    assert.equal(space.error, phase === "measurement" ? "worktree-unmeasured" : "worktree-setup");
    assert.doesNotMatch(git("worktree", "list"), /wt-1/);
  });
}

test("events distinguish a retained group root from a retained checkout and a stale retry", async t => {
  const events = [];
  t.mock.method(console, "log", line => events.push(JSON.parse(line)));
  const { space, git } = await checkout(t);
  writeFileSync(join(space.root, "private-scratch"), "keep");
  assert.equal(await space.cleanup(), false);
  const again = await createHelperWorktrees({base: join(space.root, "../.."), group: 1, tasks: [{step:"code"}], env:{}});
  assert.equal(again.error, "worktree-stale");
  assert.doesNotMatch(git("worktree", "list"), /wt-1/);
  assert.equal(existsSync(space.root), true);
  assert.deepEqual(events.map(e => e.event), ["worktree_ready", "worktree_cleanup_failed", "worktree_setup_failed"]);
  assert.equal(events[1].check, "root-not-empty");
  assert.equal(events[1].removed, 1);
  assert.equal(events[2].detail, "worktree-stale");
  assert.doesNotMatch(JSON.stringify(events), /private-scratch|cleanup-\w+\//);
});

test("a branch switch reports the retained checkout without logging the branch or repository name", async t => {
  const events = [];
  t.mock.method(console, "log", line => events.push(JSON.parse(line)));
  const { space, git } = await checkout(t);
  git("-C", space.cwd, "switch", "-qc", "private-branch");
  assert.equal(await space.cleanup(), false);
  assert.match(git("worktree", "list"), /wt-1/);
  const failures = events.filter(e => e.event === "worktree_cleanup_failed");
  assert.equal(failures.length, 1);
  assert.equal(failures[0].check, "branch-changed");
  assert.equal(failures[0].removed, 0);
  assert.equal(failures[0].checkouts, 1);
  assert.equal(failures[0].attempt, 1);
  assert.equal(failures[0].repoIndex, 0);
  assert.doesNotMatch(JSON.stringify(events), /private-branch|"repo"/);
});

test("publishing a named PR and checking another revision leave the assigned checkout removable", async t => {
  const { space, git: main } = await checkout(t);
  const base = mkdtempSync(join(tmpdir(), "publish-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const git = (cwd, ...args) => main("-C", cwd, ...args);
  const remote = join(base, "remote.git");
  git(base, "init", "--bare", "-q", remote);
  main("remote", "add", "origin", remote);
  const original = main("rev-parse", "HEAD");
  const assigned = git(space.cwd, "symbolic-ref", "HEAD");
  git(space.cwd, "commit", "-qm", "change", "--allow-empty");
  const tip = git(space.cwd, "rev-parse", "HEAD");
  git(space.cwd, "push", "origin", "HEAD:refs/heads/team/change");
  // The requested PR tip is not on any local branch or tag.
  const review = join(base, "review");
  main("clone", "-q", ".", review);
  git(review, "-c", "user.name=QA", "-c", "user.email=qa@example.invalid", "commit", "-qm", "revision", "--allow-empty");
  main("remote", "add", "review", review);
  git(space.cwd, "fetch", "-q", "--depth=1", "--no-tags", "--refmap=", "review", "HEAD");
  const revision = git(space.cwd, "rev-parse", "--verify", "--end-of-options", "FETCH_HEAD^{commit}").trim();
  assert.notEqual(revision, original);
  const qa = mkdtempSync(join(base, "qa-"));
  git(space.cwd, "clone", "--no-local", "-q", ".", qa);
  git(qa, "fetch", "-q", "--update-shallow", "--no-tags", "origin", revision);
  git(qa, "checkout", "-q", "--detach", revision);
  assert.equal(git(qa, "rev-parse", "HEAD").trim(), revision);
  rmSync(qa, { recursive: true });
  assert.equal(git(space.cwd, "symbolic-ref", "HEAD"), assigned);
  assert.equal(await space.cleanup(), true);
  assert.equal(existsSync(space.root), false);
  assert.doesNotMatch(main("worktree", "list"), /wt-1/);
  assert.equal(git(remote, "rev-parse", "refs/heads/team/change"), tip);
  assert.equal(main("rev-parse", "HEAD"), original);
});
