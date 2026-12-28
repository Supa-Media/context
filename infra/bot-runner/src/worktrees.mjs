/**
 * Per-helper git worktrees for a run's code helpers (SUPA-501, PR1). The runner, not the helper's prompt, gives each
 * code helper its own checkout, sets its working directory there, and removes it when the helper ends, is stopped,
 * times out, or the run ends. Each worktree is on its own local branch, so a commit made there stays reachable in the
 * repository after removal; uncommitted changes are removed with the worktree. No snapshots.
 *
 * `HELPER_WORKTREE_BASE` is set by the runner to `~/work`; when absent worktrees are off. `HELPER_WORKTREES=0` is the
 * rollback switch. Only a helper whose tasks include a code step or free-form task gets one; mail, docs, reviews and
 * ask-only helpers keep the shared working directory. Worktree roots live in `<base>/.helper-worktrees/wt-<group>`,
 * a directory of their own, so a cloned repository named `wt-*` is never swept or mistaken for one. A worktree holds
 * `<root>/<repo>`; a single-repo helper starts inside it, a multi-repo helper at the `wt-<group>` root. The checkout's
 * size is capped when created (`HELPER_WORKTREE_MAX_MIB`, default 2048), and a setup failure or over-cap checkout fails
 * the helper cleanly with reason `worktree`; a root that cannot be removed fails its cleanup with `worktree-cleanup`.
 * Roots and files are group-writable for Antigravity (`agy`, group `bot`);
 * only git's object/ref/log directories and the helper's own admin dir are shared writable, never hooks or config.
 * Git worktree operations on one repository are serialized in this process to avoid races between parallel helpers.
 */
import { execFile as execFileCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import sharedWorktrees from "./helperWorktrees.cjs";

const execFile = promisify(execFileCallback);
export const DEFAULT_MAX_MIB = sharedWorktrees.DEFAULT_MAX_MIB;
export const MAX_WORKTREE_MIB = sharedWorktrees.MAX_WORKTREE_MIB;
export const WORKTREE_DIR = ".helper-worktrees";
export const worktreeMaxMiB = sharedWorktrees.worktreeMaxMiB;
export const worktreesEnabled = sharedWorktrees.worktreesEnabled;
const GIT_TIMEOUT_MS = 30_000;
const DU_TIMEOUT_MS = 15_000;
const GIT_ENV_KEYS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"];
const DEFAULT_FS = { existsSync, mkdirSync, readdirSync, renameSync, rmSync, chmodSync, statSync };

/** Serialize worktree-mutating git commands per shared repository path in this pool process. */
const repoLocks = new Map();
async function withRepoLock(key, work) {
  const before = repoLocks.get(key) ?? Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  const tail = before.then(() => current);
  repoLocks.set(key, tail);
  await before;
  try { return await work(); }
  finally {
    release();
    if (repoLocks.get(key) === tail) repoLocks.delete(key);
  }
}

/** Whether a helper's tasks can change code: a code lifecycle step, a code task, or a free-form thread task. */
export function isCodeHelper(tasks) {
  if (!Array.isArray(tasks)) return false;
  return tasks.some((task) => task && (task.step === "code" || task.thread === "lifecycle:code" || task.kind === "code" || task.kind === "task"));
}

/** The git repositories directly under `base` (checkouts, including one named `wt-*`; a linked worktree's `.git` file is skipped). */
export function repositoriesUnder(base, fs = DEFAULT_FS) {
  if (typeof base !== "string" || !fs.existsSync(base)) return [];
  return fs
    .readdirSync(base, { withFileTypes: true })
    .filter((entry) => {
      if (!entry.isDirectory()) return false;
      const git = join(base, entry.name, ".git");
      if (!fs.existsSync(git)) return false;
      try { return (fs.statSync ?? statSync)(git).isDirectory(); } catch { return false; }
    })
    .map((entry) => entry.name)
    .sort();
}

/** A git runner that never throws or waits for input: `{ok, stdout, stderr}`. */
export async function runGit(args, { cwd, env = process.env, timeout = GIT_TIMEOUT_MS } = {}) {
  const clean = { ...env, GIT_TERMINAL_PROMPT: "0" };
  for (const key of GIT_ENV_KEYS) delete clean[key];
  for (const key of Object.keys(clean)) if (key.startsWith("GIT_")) delete clean[key];
  clean.GIT_TERMINAL_PROMPT = "0";
  try {
    const { stdout } = await execFile("git", args, { cwd, timeout, maxBuffer: 4 * 1024 * 1024, env: clean });
    return { ok: true, stdout: String(stdout), stderr: "" };
  } catch (error) {
    return { ok: false, stdout: "", stderr: String(error?.stderr ?? error?.message ?? "") };
  }
}

/** `du -sk` of a directory in KiB, or null when it cannot be read. */
export async function directoryKiB(path, timeout = DU_TIMEOUT_MS) {
  try {
    const { stdout } = await execFile("du", ["-sk", path], { timeout, maxBuffer: 1024 * 1024 });
    const match = /^(\d+)\s/.exec(String(stdout));
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

const CHMOD_TREE_SH = 'status=0; for p do chmod -h u+rwX,g+rwX "$p" 2>/dev/null || { if [ -e "$p" ] || [ -L "$p" ]; then status=1; fi; }; done; exit $status';

/**
 * Make this user's directories and files under `path` group-writable. `find -P` never follows symlinks,
 * `chmod -h` changes a symlink itself rather than its target, entries that vanish in a concurrent git write
 * are skipped, and any other chmod failure fails the call.
 */
async function chmodTree(path) {
  const uid = typeof process.getuid === "function" ? String(process.getuid()) : null;
  const args = ["-P", path, ...(uid === null ? [] : ["-user", uid]), "(", "-type", "d", "-o", "-type", "f", ")", "-exec", "sh", "-c", CHMOD_TREE_SH, "sh", "{}", "+"];
  try {
    await execFile("find", args, { timeout: DU_TIMEOUT_MS, maxBuffer: 1024 * 1024 });
    return true;
  } catch {
    return false;
  }
}

/** Make a worktree root and everything under it writable by its owner and group. */
export async function groupWritable(path) {
  return chmodTree(path);
}

/** Make this user's entries under a shared directory group-writable, leaving files made by another user (agy) alone. */
export async function groupWritableOwned(path) {
  return chmodTree(path);
}

/** Expected repository directory names from the run's REPOS list, or [] when none were configured. */
function expectedRepos(env) {
  if (typeof env.REPOS !== "string") return [];
  return env.REPOS.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((repo) => repo.split("/").pop().replace(/\.git$/, ""));
}

/** Remove one worktree root: each repo's worktree registration first, then the directory, then prune. Returns whether it is gone. */
export async function removeWorktreeRoot({ root, repos, base, run = runGit, fs = DEFAULT_FS, makeWritable = groupWritableOwned }) {
  if (typeof root !== "string" || root === "") return true;
  const exists = (path) => (fs.existsSync ?? existsSync)(path);
  for (const repo of repos) {
    const repoPath = join(base, repo);
    const target = join(root, repo);
    await withRepoLock(repoPath, () => run(["worktree", "remove", "--force", target], { cwd: repoPath }));
  }
  await makeWritable(root);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* reported below */ }
  const gone = !exists(root);
  for (const repo of repos) {
    const repoPath = join(base, repo);
    await withRepoLock(repoPath, () => run(["worktree", "prune"], { cwd: repoPath }));
  }
  return gone;
}

/** Move an undeletable root out of the group path to `wt-x-<group>-<time>` so the group can be reused. */
function quarantineRoot({ root, container, group, fs = DEFAULT_FS }) {
  const target = join(container, `wt-x-${Number.isInteger(group) ? group : 0}-${Date.now()}`);
  try {
    (fs.renameSync ?? renameSync)(root, target);
    console.log(JSON.stringify({ event: "worktree_quarantined" }));
    return true;
  } catch {
    console.log(JSON.stringify({ event: "worktree_quarantine_failed" }));
    return false;
  }
}

/** Delete local helper branches already merged into HEAD (no new work) from an earlier run. Never forces a branch. */
async function pruneHelperBranches({ repoPath, env = process.env, run = runGit }) {
  await withRepoLock(repoPath, async () => {
    const merged = await run(["branch", "--merged", "HEAD", "--format=%(refname:short)"], { cwd: repoPath, env });
    if (!merged.ok) return;
    for (const branch of merged.stdout.split(/\r?\n/).map((line) => line.trim()).filter((name) => /^helper-wt-\d+-[0-9a-f]{8}$/.test(name))) {
      await run(["branch", "-d", branch], { cwd: repoPath, env });
    }
  });
}

/** Remove or quarantine leftover worktree roots from an earlier run (a crash or a kept workspace). */
export async function sweepStaleWorktrees({ base, run = runGit, fs = DEFAULT_FS } = {}) {
  if (typeof base !== "string" || base.trim() === "") return { removed: 0, quarantined: 0, failed: 0 };
  const container = join(base, WORKTREE_DIR);
  if (!(fs.existsSync ?? existsSync)(container)) return { removed: 0, quarantined: 0, failed: 0 };
  const repos = repositoriesUnder(base, fs);
  let removed = 0, quarantined = 0, failed = 0;
  for (const entry of (fs.readdirSync ?? readdirSync)(container, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^(?:wt-\d+|wt-x-\d+-\d+)$/.test(entry.name)) continue;
    const root = join(container, entry.name);
    if (await removeWorktreeRoot({ root, repos, base, run, fs })) {
      removed += 1;
      continue;
    }
    if (/^wt-\d+$/.test(entry.name) && quarantineRoot({ root, container, group: Number(entry.name.slice(3)), fs })) {
      quarantined += 1;
      continue;
    }
    failed += 1;
    console.log(JSON.stringify({ event: "worktree_sweep_failed" }));
  }
  for (const repo of repos) await pruneHelperBranches({ repoPath: join(base, repo), env: process.env, run });
  return { removed, quarantined, failed };
}

/**
 * Create a helper's worktrees. Returns `{ root, cwd, repos, cleanup }` or `{ error }`; disabled/non-code helpers get
 * `{ root: null, cwd: undefined, repos: [], cleanup: async () => {} }`.
 */
export async function createHelperWorktrees({ base, group, tasks, env = process.env, run = runGit, du = directoryKiB, fs = DEFAULT_FS, makeWritable = groupWritable, makeSharedWritable = groupWritableOwned } = {}) {
  const none = { root: null, cwd: undefined, repos: [], cleanup: async () => true };
  const failed = (error) => ({ ...none, error });
  const baseDir = typeof base === "string" ? base : env.HELPER_WORKTREE_BASE;
  if (!worktreesEnabled({ ...env, HELPER_WORKTREE_BASE: baseDir })) return none;
  if (!isCodeHelper(tasks)) return none;
  if (!Number.isSafeInteger(group) || group < 0) return failed("worktree-group");
  const discovered = repositoriesUnder(baseDir, fs);
  const expected = expectedRepos(env);
  if (discovered.length === 0 && expected.length === 0) return none;
  if (expected.some((name) => !discovered.includes(name)) || discovered.length === 0) return failed("worktree-setup");
  const repos = expected.length ? expected : discovered;
  const container = join(baseDir, WORKTREE_DIR);
  const root = join(container, `wt-${group}`);
  const created = [];
  const branches = new Map();
  const cleanup = async () => {
    const gone = await removeWorktreeRoot({ root, repos, base: baseDir, run, fs });
    if (!gone) {
      const quarantined = quarantineRoot({ root, container, group, fs });
      console.log(JSON.stringify({ event: "worktree_cleanup_failed", ...(quarantined ? { quarantined: true } : {}) }));
      return false;
    }
    for (const [repo, { branch, baseCommit }] of branches) {
      if (!baseCommit) continue;
      const repoPath = join(baseDir, repo);
      await withRepoLock(repoPath, async () => {
        const tip = await run(["rev-parse", `refs/heads/${branch}`], { cwd: repoPath, env });
        if (!tip.ok || tip.stdout.trim() !== baseCommit) return;
        await run(["branch", "-D", branch], { cwd: repoPath, env });
      });
    }
    branches.clear();
    return true;
  };
  const fail = async (detail) => ((await cleanup()) ? failed(detail) : failed("worktree-cleanup"));
  try {
    fs.mkdirSync(container, { recursive: true, mode: 0o755 });
    fs.chmodSync?.(container, 0o755);
    if ((fs.existsSync ?? existsSync)(root)) {
      const removed = await removeWorktreeRoot({ root, repos, base: baseDir, run, fs });
      if (removed) console.log(JSON.stringify({ event: "worktree_stale_removed" }));
      else if (!quarantineRoot({ root, container, group, fs })) return failed("worktree-stale");
    }
    fs.mkdirSync(root, { recursive: true, mode: 0o2775 });
    fs.chmodSync?.(root, 0o2775);
    if (!(await makeWritable(root))) return await fail("worktree-setup");
  } catch {
    return await fail("worktree-setup");
  }
  for (const repo of repos) {
    const repoPath = join(baseDir, repo);
    const target = join(root, repo);
    let added;
    await withRepoLock(repoPath, async () => {
      // A registration whose directory vanished must not poison `worktree add` at the same path.
      await run(["worktree", "prune"], { cwd: repoPath, env });
      const head = await run(["rev-parse", "HEAD"], { cwd: repoPath, env });
      const branch = `helper-wt-${group}-${randomUUID().slice(0, 8)}`;
      added = await run(["worktree", "add", "-b", branch, target, "HEAD"], { cwd: repoPath, env });
      if (added.ok) branches.set(repo, { branch, baseCommit: head.ok ? head.stdout.trim() : null });
    });
    if (!added.ok) return await fail("worktree-setup");
    created.push(repo);
    // The helper's own admin dir and git's object/ref/log dirs must be group-writable for Antigravity commits.
    // Hooks and config stay bot-only, so an agy helper cannot plant a hook the runner later runs.
    const admin = await run(["rev-parse", "--absolute-git-dir"], { cwd: target, env });
    // Never guess `<repo>1`/`<repo>2`: parallel groups share a repo basename, so a guessed path could make another helper's admin dir writable.
    if (!admin.ok || !admin.stdout.trim()) return await fail("worktree-setup");
    if (!(await makeWritable(admin.stdout.trim()))) return await fail("worktree-setup");
    for (const sub of ["objects", "refs", "logs"]) {
      const dir = join(repoPath, ".git", sub);
      if ((fs.existsSync ?? existsSync)(dir) && !(await makeSharedWritable(dir))) return await fail("worktree-setup");
    }
  }
  if (!(await makeWritable(root))) return await fail("worktree-setup");
  const kib = await du(root);
  if (kib === null) return await fail("worktree-unmeasured");
  if (kib > worktreeMaxMiB(env) * 1024) return await fail("worktree-disk-limit");
  const cwd = created.length === 1 ? join(root, created[0]) : root;
  return { root, cwd, repos: created, cleanup };
}
