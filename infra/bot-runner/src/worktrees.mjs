/**
 * Per-helper git worktrees for a run's code helpers (SUPA-501, PR1). The runner, not the helper's prompt, gives each
 * code helper its own checkout, sets its working directory there, and sweeps it when the helper ends, is stopped,
 * times out, or the run ends. No snapshots: a helper's committed and pushed work is kept; uncommitted changes are
 * swept with its worktree, as the kept-workspace sweep already drops them.
 *
 * `HELPER_WORKTREE_BASE` is set by the runner to `~/work`; when it is absent (unit tests, older payloads) worktrees
 * are off. `HELPER_WORKTREES=0` is the rollback switch. Only a helper whose tasks include a code step or a free-form
 * task gets one; mail, docs, reviews and ask-only helpers keep the shared working directory. A worktree lives at
 * `<base>/wt-<group>/<repo>`; a single-repo helper starts inside its worktree, a multi-repo helper at the `wt-<group>`
 * root holding one folder per repository. Disk is capped per helper (`HELPER_WORKTREE_MAX_MIB`, default 2048), and a
 * setup failure or over-cap worktree fails the helper cleanly with reason `worktree`.
 */
import { execFile as execFileCallback } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);
export const DEFAULT_MAX_MIB = 2048;
export const MAX_WORKTREE_MIB = 32768;
const GIT_TIMEOUT_MS = 30_000;
const DU_TIMEOUT_MS = 15_000;

/** The configured cap in MiB: a positive whole number, capped at MAX_WORKTREE_MIB. */
export function worktreeMaxMiB(env = process.env) {
  const raw = String(env.HELPER_WORKTREE_MAX_MIB ?? "").trim();
  if (!/^[1-9][0-9]{0,5}$/.test(raw)) return DEFAULT_MAX_MIB;
  return Math.min(Number(raw), MAX_WORKTREE_MIB);
}

/** Whether this box should make helper worktrees: a base directory is set and the rollback switch is not off. */
export function worktreesEnabled(env = process.env) {
  const base = env.HELPER_WORKTREE_BASE;
  if (typeof base !== "string" || base.trim() === "") return false;
  return env.HELPER_WORKTREES !== "0" && env.HELPER_WORKTREES !== "off";
}

/** Whether a helper's tasks can change code: a code lifecycle step, a code task, or a free-form thread task. */
export function isCodeHelper(tasks) {
  if (!Array.isArray(tasks)) return false;
  return tasks.some((task) => task && (task.step === "code" || task.thread === "lifecycle:code" || task.kind === "code" || task.kind === "task"));
}

/** The git repositories directly under `base`, except worktree roots (`wt-*`). */
export function repositoriesUnder(base, fs = { existsSync, readdirSync }) {
  if (typeof base !== "string" || !fs.existsSync(base)) return [];
  return fs
    .readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("wt-") && fs.existsSync(join(base, entry.name, ".git")))
    .map((entry) => entry.name)
    .sort();
}

/** A git runner that never throws or waits for input: `{ok, stdout, stderr}`. */
export async function runGit(args, { cwd, env = process.env, timeout = GIT_TIMEOUT_MS } = {}) {
  try {
    const { stdout } = await execFile("git", args, {
      cwd,
      timeout,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...env, GIT_TERMINAL_PROMPT: "0" },
    });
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

/** Remove one worktree root: each repo's worktree registration first, then the directory, then prune. Best effort. */
export async function removeWorktreeRoot({ root, repos, base, run = runGit, fs = { rmSync } }) {
  if (typeof root !== "string" || root === "") return;
  for (const repo of repos) {
    const repoPath = join(base, repo);
    const target = join(root, repo);
    await run(["worktree", "remove", "--force", target], { cwd: repoPath });
    await run(["worktree", "prune"], { cwd: repoPath });
  }
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    // The sweep is best effort; a failed removal is retried at the next run.
  }
}

/** Remove leftover worktree roots from an earlier run (a crash or a kept workspace). Best effort. */
export async function sweepStaleWorktrees({ base, env = process.env, run = runGit, fs = { existsSync, readdirSync, rmSync } } = {}) {
  if (typeof base !== "string" || !fs.existsSync(base)) return 0;
  const repos = repositoriesUnder(base, fs);
  let swept = 0;
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith("wt-")) continue;
    await removeWorktreeRoot({ root: join(base, entry.name), repos, base, run, fs });
    swept += 1;
  }
  return swept;
}

/**
 * Create a helper's worktrees. Returns `{ root, cwd, repos, cleanup }` or `{ error }`; disabled/non-code helpers get
 * `{ root: null, cwd: undefined, repos: [], cleanup: async () => {} }`.
 */
export async function createHelperWorktrees({ base, group, tasks, env = process.env, run = runGit, du = directoryKiB, fs = { mkdirSync, existsSync, readdirSync, rmSync } } = {}) {
  const none = { root: null, cwd: undefined, repos: [], cleanup: async () => {} };
  if (!worktreesEnabled({ ...env, HELPER_WORKTREE_BASE: base ?? env.HELPER_WORKTREE_BASE })) return none;
  if (!isCodeHelper(tasks)) return none;
  if (!Number.isSafeInteger(group) || group < 0) return { error: "worktree-group" };
  const repos = repositoriesUnder(base, fs);
  if (repos.length === 0) return none;
  const root = join(base, `wt-${group}`);
  // A stale directory from an earlier crash is cleared before adding this one.
  if (fs.existsSync(root)) await removeWorktreeRoot({ root, repos, base, run, fs });
  try {
    fs.mkdirSync(root, { recursive: true });
  } catch {
    return { error: "worktree-setup" };
  }
  const created = [];
  const cleanup = async () => {
    await removeWorktreeRoot({ root, repos: created, base, run, fs });
  };
  for (const repo of repos) {
    const target = join(root, repo);
    const added = await run(["worktree", "add", "--detach", target, "HEAD"], { cwd: join(base, repo), env });
    if (!added.ok) {
      await cleanup();
      return { error: "worktree-setup" };
    }
    created.push(repo);
  }
  const kib = await du(root);
  if (kib === null) {
    await cleanup();
    return { error: "worktree-unmeasured" };
  }
  if (kib > worktreeMaxMiB(env) * 1024) {
    await cleanup();
    return { error: "worktree-disk-limit" };
  }
  const cwd = created.length === 1 ? join(root, created[0]) : root;
  return { root, cwd, repos: created, cleanup };
}
