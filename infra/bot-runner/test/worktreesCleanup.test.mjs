import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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
  assert.ok(existsSync(space.cwd));
  git("worktree", "unlock", space.cwd);
  assert.equal(await space.cleanup(), true);
  assert.doesNotMatch(git("worktree", "list"), /wt-1/);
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
