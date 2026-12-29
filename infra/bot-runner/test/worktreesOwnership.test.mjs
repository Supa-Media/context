// Cross-run and same-group behavior using ordinary Git registrations in a disposable workspace.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHelperWorktrees, runGit } from "../src/worktrees.mjs";

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), "owned-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const git = (repo, ...args) => execFileSync("git", ["-C", join(base, repo), ...args], { encoding: "utf8" });
  for (const repo of ["A", "B"]) {
    execFileSync("git", ["init", "-q", join(base, repo)]);
    git(repo, "-c", "user.email=fixture@example.invalid", "-c", "user.name=Fixture", "commit", "--allow-empty", "-qm", "base");
  }
  const create = (REPOS = "org/A", run = runGit) => createHelperWorktrees({
    base, group: 1, tasks: [{ step: "code" }], env: { REPOS }, run,
  });
  return { create, git, root: join(base, ".helper-worktrees", "wt-1") };
}

test("narrowing A+B to A never adopts the interrupted group or discards locked B", async (t) => {
  const { create, git, root } = fixture(t);
  const first = await create("org/A\norg/B");
  const path = join(root, "B"), draft = join(path, "pending.txt");
  git("B", "worktree", "lock", path);
  writeFileSync(draft, "unfinished local work");
  assert.equal(await first.cleanup(), false);
  assert.deepEqual(first.cleanup.failure, { repoIndex: 1, check: "locked" });
  const registration = git("B", "worktree", "list", "--porcelain");
  assert.match(registration, /locked/);
  assert.equal((await create()).error, "worktree-stale");
  assert.equal(readFileSync(draft, "utf8"), "unfinished local work");
  assert.equal(git("B", "worktree", "list", "--porcelain"), registration);
});

test("one concurrent creator owns the group and repeat cleanup never touches a later owner", async (t) => {
  const { create, git } = fixture(t);
  const spaces = await Promise.all([create(), create()]);
  assert.equal(spaces.filter((s) => s.error === "worktree-stale").length, 1);
  const owner = spaces.find((s) => s.root);
  assert.deepEqual(await Promise.all([owner.cleanup(), owner.cleanup()]), [true, true]);
  const next = await create();
  const draft = join(next.cwd, "pending.txt");
  writeFileSync(draft, "new owner's work");
  assert.equal(await owner.cleanup(), true);
  assert.equal(readFileSync(draft, "utf8"), "new owner's work");
  assert.match(git("A", "worktree", "list"), /wt-1/);
  assert.equal(await next.cleanup(), true);
});

test("failed add leaves unknown partial content intact and rolls back the first checkout", async (t) => {
  const { create, git, root } = fixture(t);
  const draft = join(root, "B", "draft");
  const result = await create("org/A\norg/B", async (args, opts) => {
    if (args[1] === "add" && opts.cwd.endsWith("/B")) {
      mkdirSync(join(root, "B"));
      writeFileSync(draft, "partial");
      return { ok: false };
    }
    return runGit(args, opts);
  });
  assert.equal(result.setupFailure, "worktree-setup");
  assert.equal(result.error, "worktree-cleanup");
  assert.deepEqual(result.cleanupFailure, { check: "root-not-empty" });
  assert.equal(readFileSync(draft, "utf8"), "partial");
  assert.doesNotMatch(git("A", "worktree", "list"), /wt-1/);
});

test("cleanup refuses a replacement directory and preserves extra group files", async (t) => {
  const { create, root } = fixture(t);
  const first = await create();
  renameSync(root, root + "-saved");
  mkdirSync(root);
  const draft = join(root, "draft");
  writeFileSync(draft, "unknown");
  assert.equal(await first.cleanup(), false);
  assert.deepEqual(first.cleanup.failure, { repoIndex: 0, check: "identity" });
  assert.equal(readFileSync(draft, "utf8"), "unknown");
  assert.ok(existsSync(root + "-saved"));
});

test("cleanup never recursively deletes unrecognized contents at the group root", async (t) => {
  const { create, root } = fixture(t);
  const first = await create();
  const draft = join(root, "draft");
  writeFileSync(draft, "untouched");
  assert.equal(await first.cleanup(), false);
  assert.deepEqual(first.cleanup.failure, { check: "root-not-empty" });
  assert.equal(readFileSync(draft, "utf8"), "untouched");
  assert.equal((await create()).error, "worktree-stale");
});

test("a detached commit stays registered for inspection and blocks reuse", async (t) => {
  const { create, git } = fixture(t);
  const space = await create();
  git("A", "-C", space.cwd, "switch", "-q", "--detach");
  git("A", "-C", space.cwd, "-c", "user.email=test@example.invalid", "-c", "user.name=Test", "commit", "--allow-empty", "-qm", "pending");
  const registration = git("A", "worktree", "list", "--porcelain");
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "detached" });
  assert.equal((await create()).error, "worktree-stale");
  assert.equal(git("A", "worktree", "list", "--porcelain"), registration);
  assert.equal(git("A", "-C", space.cwd, "log", "-1", "--format=%s").trim(), "pending");
});

test("a locked first checkout does not strand the next owned checkout", async (t) => {
  const { create, git, root } = fixture(t);
  const space = await create("org/A\norg/B");
  git("A", "worktree", "lock", join(root, "A"));
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "locked" });
  assert.match(git("A", "worktree", "list", "--porcelain"), /locked/);
  assert.equal(existsSync(join(root, "B")), false);
  assert.doesNotMatch(git("B", "worktree", "list"), /wt-1/);
  git("A", "worktree", "unlock", join(root, "A"));
  assert.equal(await space.cleanup(), true);
});

test("a commit detached after the registration snapshot stays reachable", async (t) => {
  const { create, git, root } = fixture(t);
  const target = join(root, "A");
  let commit;
  const space = await create("org/A", async (args, opts) => {
    const result = await runGit(args, opts);
    if (!commit && args[0] === "worktree" && args[1] === "list") {
      git("A", "-C", target, "switch", "-q", "--detach");
      git("A", "-C", target, "-c", "user.email=test@example.invalid", "-c", "user.name=Test", "commit", "--allow-empty", "-qm", "later");
      commit = git("A", "-C", target, "rev-parse", "HEAD").trim();
      writeFileSync(join(target, "pending"), "unfinished");
    }
    return result;
  });
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "detached" });
  assert.ok(commit);
  assert.ok(git("A", "rev-list", "--all").includes(commit));
  assert.equal(readFileSync(join(target, "pending"), "utf8"), "unfinished");
});

test("Git cannot detach in the gap between final validation and removal", async (t) => {
  const { create, root } = fixture(t);
  let switched;
  const space = await create("org/A", async (args, opts) => {
    if (args[0] === "worktree" && args[1] === "remove") {
      switched = await runGit(["switch", "--detach"], { cwd: join(root, "A") });
    }
    return runGit(args, opts);
  });
  assert.equal(await space.cleanup(), true);
  assert.equal(switched?.ok, false);
  assert.match(switched.stderr, /lock/);
});

test("cleanup preserves another writer's HEAD lock and can retry after release", async (t) => {
  const { create, git } = fixture(t);
  const space = await create();
  const lock = join(git("A", "-C", space.cwd, "rev-parse", "--absolute-git-dir").trim(), "HEAD.lock");
  writeFileSync(lock, "other writer", { flag: "wx" });
  assert.equal(await space.cleanup(), false);
  assert.deepEqual(space.cleanup.failure, { repoIndex: 0, check: "head-lock" });
  assert.equal(readFileSync(lock, "utf8"), "other writer");
  rmSync(lock);
  assert.equal(await space.cleanup(), true);
});
