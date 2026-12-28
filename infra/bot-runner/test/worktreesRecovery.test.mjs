// SUPA-501 PR1 follow-up: stale worktree sweep, quarantine and branch cleanup (split from worktrees.test.mjs for the 700-line review threshold).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WORKTREE_DIR, MAX_QUARANTINED, createHelperWorktrees, sweepStaleWorktrees } from "../src/worktrees.mjs";
import botRunErrors from "../../../packages/shared/src/botRunErrors.cjs";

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

test("a worktree that cannot be removed is quarantined but cleanup still reports failure", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  let failRemove = false;
  const customFs = {
    existsSync, mkdirSync, readdirSync, renameSync, chmodSync, statSync,
    rmSync: (path, options) => {
      if (failRemove && path === join(work, WORKTREE_DIR, "wt-5")) throw new Error("busy");
      return rmSync(path, options);
    },
  };
  const space = await createHelperWorktrees({ base: work, group: 5, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, fs: customFs });
  assert.equal(space.error, undefined);
  failRemove = true;
  assert.equal(await space.cleanup(), false, "quarantine never turns a failed cleanup into success");
  assert.equal(await space.cleanup(), false, "a retried cleanup still reports the quarantined root");
  assert.equal(existsSync(space.root), false, "the undeletable root left the group path");
  const quarantined = readdirSync(join(work, WORKTREE_DIR)).filter((name) => name.startsWith("wt-x-5-"));
  assert.equal(quarantined.length, 1);
  failRemove = false;
  const again = await createHelperWorktrees({ base: work, group: 5, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, fs: customFs });
  assert.equal(again.error, undefined, "the same group can be created because the group path is free");
  await again.cleanup();
  const swept = await sweepStaleWorktrees({ base: work, fs: customFs });
  assert.equal(swept.removed, 1, "the quarantined root is retried and removed on the next sweep");
});

test("a root that cannot be removed or quarantined blocks reuse with worktree-stale", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  let failRemove = false;
  const customFs = {
    existsSync, mkdirSync, readdirSync, chmodSync, statSync,
    renameSync: (path, target) => { if (failRemove && path === join(work, WORKTREE_DIR, "wt-6")) throw new Error("busy"); return renameSync(path, target); },
    rmSync: (path, options) => {
      if (failRemove && path === join(work, WORKTREE_DIR, "wt-6")) throw new Error("busy");
      return rmSync(path, options);
    },
  };
  const space = await createHelperWorktrees({ base: work, group: 6, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, fs: customFs });
  assert.equal(space.error, undefined);
  failRemove = true;
  assert.equal(await space.cleanup(), false);
  assert.equal(existsSync(space.root), true, "the root stays at the group path");
  const blocked = await createHelperWorktrees({ base: work, group: 6, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, fs: customFs });
  assert.equal(blocked.error, "worktree-stale", "a root that cannot be moved fails visibly");
  failRemove = false;
  await space.cleanup();
});

test("leftover worktrees from a crash are swept, leaving other folders alone", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  const stale = await createHelperWorktrees({ base: work, group: 9, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(existsSync(stale.root), true);
  mkdirSync(join(work, "keep-me"));
  mkdirSync(join(work, WORKTREE_DIR, "keep-me-too"));
  const swept = await sweepStaleWorktrees({ base: work });
  assert.deepEqual({ removed: swept.removed, failed: swept.failed }, { removed: 1, failed: 0 });
  assert.equal(existsSync(stale.root), false);
  assert.equal(existsSync(join(work, "keep-me")), true);
  assert.equal(existsSync(join(work, WORKTREE_DIR, "keep-me-too")), true);
  assert.doesNotMatch(git(repo, "worktree", "list"), /wt-9/);
  assert.equal(git(repo, "branch", "--list", "helper-wt-9-*").trim(), "", "a merged no-commit helper branch is deleted too");
});

test("a sweep keeps an unmerged committed helper branch and quarantines an undeletable root", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  const committed = await createHelperWorktrees({ base: work, group: 15, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  writeFileSync(join(committed.cwd, "README.md"), "# unmerged\n");
  git(committed.cwd, "config", "user.email", "helper@example.invalid");
  git(committed.cwd, "config", "user.name", "Helper");
  git(committed.cwd, "add", "README.md");
  git(committed.cwd, "commit", "-qm", "unmerged helper work");
  let failRemove = false;
  let failRename = false;
  const customFs = {
    existsSync, mkdirSync, readdirSync, chmodSync, statSync,
    renameSync: (from, to) => {
      if (failRename && String(from).endsWith("/wt-9")) throw new Error("busy");
      return renameSync(from, to);
    },
    rmSync: (path, options) => {
      if (failRemove && [join(work, WORKTREE_DIR, "wt-8"), join(work, WORKTREE_DIR, "wt-9")].includes(path)) throw new Error("busy");
      return rmSync(path, options);
    },
  };
  const blocked = await createHelperWorktrees({ base: work, group: 8, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, fs: customFs });
  const failing = await createHelperWorktrees({ base: work, group: 9, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, fs: customFs });
  assert.equal(blocked.error, undefined);
  assert.equal(failing.error, undefined);
  failRemove = true;
  failRename = true;
  const swept = await sweepStaleWorktrees({ base: work, fs: customFs });
  assert.equal(swept.removed, 1, "the committed branch's root is removed");
  assert.equal(swept.quarantined, 1, "the undeletable root moves to wt-x-*");
  assert.equal(swept.failed, 1, "a root that can be neither removed nor quarantined is counted failed");
  assert.match(git(repo, "branch", "--list", "helper-wt-15-*"), /helper-wt-15-/);
  assert.match(git(repo, "log", "--all", "--format=%s"), /unmerged helper work/);
  assert.equal(existsSync(blocked.root), false);
  assert.equal(readdirSync(join(work, WORKTREE_DIR)).filter((name) => name.startsWith("wt-x-8-")).length, 1);
  assert.equal(existsSync(failing.root), true, "the root that cannot be quarantined stays at its group path");
  failRemove = false;
  failRename = false;
  const cleaned = await sweepStaleWorktrees({ base: work, fs: customFs });
  assert.equal(cleaned.removed, 2, "quarantined and failed roots are removed once deletable");
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-9")), false);
});

test("quarantine keeps at most the allowed number of roots and fails visibly past the cap", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  mkdirSync(join(work, WORKTREE_DIR), { recursive: true });
  for (let i = 0; i < MAX_QUARANTINED; i += 1) mkdirSync(join(work, WORKTREE_DIR, `wt-x-${i}-1`));
  mkdirSync(join(work, WORKTREE_DIR, "wt-7"));
  const customFs = {
    existsSync, mkdirSync, readdirSync, renameSync, chmodSync, statSync,
    rmSync: () => { throw new Error("busy"); },
  };
  const swept = await sweepStaleWorktrees({ base: work, fs: customFs });
  assert.equal(swept.quarantined, 0, "past the cap no new quarantine is made");
  assert.equal(swept.failed, MAX_QUARANTINED + 1, "each stuck root is counted failed");
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-7")), true, "the undeletable group root stays at its group path");
});

test("the pool records a failed worktree sweep in helper-stats and the run diagnostic", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const locked = join(work, WORKTREE_DIR, "wt-x-1-1", "locked");
  mkdirSync(locked, { recursive: true });
  writeFileSync(join(locked, "x"), "x");
  chmodSync(locked, 0o000);
  t.after(() => { try { chmodSync(locked, 0o700); } catch {} });
  const runDir = join(work, "run");
  mkdirSync(runDir);
  const script = join(runDir, "helper.cjs");
  writeFileSync(script, 'console.log(JSON.stringify({ type: "result", result: "done" }));');
  const lib = join(work, "lib");
  mkdirSync(lib);
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  for (const file of ["helperPool.mjs", "worktrees.mjs", "helperWorktrees.cjs", "managedHelperNote.mjs", "helperMessages.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadMore.mjs", "codexUsage.mjs", "threadSteps.mjs", "waits.mjs", "threadWaits.mjs", "threadMessages.mjs", "peopleNote.mjs", "personFirst.mjs", "steers.mjs", "coordinatorLedger.mjs", "keepBusy.mjs", "blockers.mjs", "workHints.mjs", "budget.mjs"]) writeFileSync(join(lib, file), readFileSync(join(src, file)));
  writeFileSync(join(lib, "context-work.mjs"), readFileSync(join(src, "work.mjs")));
  const keys = ["HOME", "HELPER_WORKTREE_BASE", "HELPER_WORKTREES", "HELPER_WORKTREE_MAX_MIB", "AGENTS", "POOL_DEADLINE_MS", "HELPER_IDLE_TIMEOUT_SECONDS", "REPOS", "COORDINATOR", "COORDINATOR_HOME", "HELPER_HARNESS", "THREAD_RESUME", "THREAD_MORE"];
  const kept = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }), COORDINATOR: "1", COORDINATOR_HOME: join(work, "kept"), HELPER_HARNESS: "claude-code" });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  delete process.env.REPOS;
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "mail", note: "inbox/direct.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  const stats = JSON.parse(readFileSync(join(runDir, "helper-stats.json"), "utf8"));
  assert.ok(stats.worktreeSweepFailed >= 1, "the failed sweep is stored in helper-stats");
  const diagnostics = botRunErrors.runDiagnostics({ worktreeSweepFailed: stats.worktreeSweepFailed });
  assert.match(botRunErrors.errorLines({ exit: 0, diagnostics }).join("\n"), /Helper worktree cleanup failed/);
  chmodSync(locked, 0o700);
});
