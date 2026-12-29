/**
 * Per-helper git worktrees for a run's code helpers (SUPA-501, PR1). The runner, not the helper's prompt, gives each
 * code helper its own checkout, sets its working directory there, and attempts cleanup when the helper ends, is stopped,
 * times out, or the run ends. Each worktree is on its own local branch, so a commit made there stays reachable in the
 * repository after removal; uncommitted changes are removed with the worktree. No snapshots.
 *
 * `HELPER_WORKTREE_BASE` is set by the runner to `~/work`; when absent worktrees are off. `HELPER_WORKTREES=0` is the
 * rollback switch. Only a helper whose tasks include a code step or free-form task gets one; mail, docs, reviews and
 * ask-only helpers keep the shared working directory. Worktree roots live in `<base>/.helper-worktrees/wt-<group>`,
 * a directory of their own, so a cloned repository named `wt-*` is never swept or mistaken for one. A worktree holds
 * `<root>/<repo>`; a single-repo helper starts inside it, a multi-repo helper at the `wt-<group>` root. The checkout's
 * size is capped when created (`HELPER_WORKTREE_MAX_MIB`, default 2048), and a setup failure or over-cap checkout fails
 * the helper cleanly with reason `worktree`. Stale roots block reuse. Cleanup failures report `worktree-cleanup`,
 * with a fixed sub-reason on `cleanup.failure` (`{ repoIndex?, check }`) naming the check that refused, never a path,
 * file name or command output.
 * Roots and files are group-writable for Antigravity (`agy`, group `bot`);
 * only git's object/ref/log directories and the helper's own admin dir are shared writable, never hooks or config.
 * Git worktree operations on one repository are serialized in this process to avoid races between parallel helpers.
 */
import { execFile as execFileCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, existsSync, fstatSync, openSync, unlinkSync, lstatSync, realpathSync, mkdirSync, readdirSync, rmdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import sharedWorktrees from "./helperWorktrees.cjs";

const execFile = promisify(execFileCallback);
export const DEFAULT_MAX_MIB = sharedWorktrees.DEFAULT_MAX_MIB;
export const MAX_WORKTREE_MIB = sharedWorktrees.MAX_WORKTREE_MIB;
export const WORKTREE_DIR = ".helper-worktrees";
export const CLEANUP_CHECKS = sharedWorktrees.CLEANUP_CHECKS;
export const worktreeMaxMiB = sharedWorktrees.worktreeMaxMiB;
export const worktreesEnabled = sharedWorktrees.worktreesEnabled;
const GIT_TIMEOUT_MS = 30_000;
const DU_TIMEOUT_MS = 15_000;
const DEFAULT_FS = { existsSync, mkdirSync, readdirSync, rmdirSync, chmodSync, statSync };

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

/*
 * The owner walk runs in its own Node process so it can lock each directory with `chdir` and verify an inode before
 * changing its mode. `find` + `chmod -h` or a path-based chmod can be raced by another group member swapping a
 * parent directory for a symlink; here the walk enters a directory, checks its dev/ino/uid against the lstat record,
 * and only then chmods "." and reads its children; files are opened O_NOFOLLOW and fchmod'd only after the fd's
 * dev/ino/uid match the lstat entry. Vanished entries are skipped, and any identity mismatch, ownership failure or
 * chmod/open error exits 1.
 */
const CHMOD_TREE_JS = `
const fs = require("node:fs");
const target = process.argv[1];
const uid = typeof process.getuid === "function" ? process.getuid() : -1;
const nofollow = fs.constants.O_NOFOLLOW || 0;
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
const fail = () => process.exit(1);
const modeFor = (st, dir) => (st.mode & 0o7777) | 0o660 | (dir || (st.mode & 0o111) ? 0o110 : 0);
function walk(st) {
  if (st.uid === uid) {
    try { fs.chmodSync(".", modeFor(st, true)); } catch { fail(); }
  }
  let names;
  try { names = fs.readdirSync("."); } catch { fail(); }
  for (const name of names) {
    let entry;
    try { entry = fs.lstatSync(name); }
    catch (e) { if (e && e.code === "ENOENT") continue; fail(); }
    if (entry.uid !== uid) continue;
    if (entry.isDirectory()) {
      try { process.chdir(name); }
      catch (e) { if (e && e.code === "ENOENT") continue; fail(); }
      let here;
      try { here = fs.statSync("."); } catch { fail(); }
      if (!here.isDirectory() || !same(here, entry) || here.uid !== entry.uid || here.uid !== uid) fail();
      walk(here);
      try { process.chdir(".."); } catch { fail(); }
      let back;
      try { back = fs.statSync("."); } catch { fail(); }
      if (!back.isDirectory() || !same(back, st) || back.uid !== st.uid) fail();
    } else if (entry.isFile()) {
      let fd;
      try { fd = fs.openSync(name, fs.constants.O_RDONLY | nofollow); }
      catch (e) { if (e && e.code === "ENOENT") continue; fail(); }
      try {
        const fst = fs.fstatSync(fd);
        if (!fst.isFile() || !same(fst, entry) || fst.uid !== uid) fail();
        fs.fchmodSync(fd, modeFor(fst, false));
      } catch { fail(); } finally { try { fs.closeSync(fd); } catch {} }
    }
  }
}
let root;
try { root = fs.lstatSync(target); } catch { fail(); }
if (!root.isDirectory()) fail();
try { process.chdir(target); } catch { fail(); }
let cwd;
try { cwd = fs.statSync("."); } catch { fail(); }
if (!cwd.isDirectory() || !same(cwd, root) || cwd.uid !== root.uid) fail();
walk(cwd);
`;

/**
 * Make this user's directories and files under `path` group-writable. The walk runs cwd-locked in a child process:
 * each directory is entered and its dev/ino/uid verified against the lstat record before chmod(".") and recursion,
 * each file is opened O_NOFOLLOW and its dev/ino/uid verified on the fd before fchmod, and the parent identity is
 * verified on return. Vanished entries are skipped; any mismatch, ownership failure, or chmod/open error fails the call.
 */
async function chmodTree(path) {
  try {
    await execFile(process.execPath, ["-e", CHMOD_TREE_JS, path], { timeout: DU_TIMEOUT_MS, maxBuffer: 1024 * 1024 });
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

// A previous run can have a different REPOS list. Only the invocation that made a directory
// can remove it. Keep the identity as well as the path across awaits and cleanup retries.
function directoryId(path) {
  const st = lstatSync(path, { bigint: true });
  if (!st.isDirectory()) throw Error("Expected helper directory");
  return [st.dev, st.ino, st.birthtimeNs].join(":");
}

// The runner uses Git's files backend. Its HEAD.lock excludes checkout, detach and commit
// through removal. A writer holding the lock wins. A crashed owner's lock blocks reuse.
async function withHeadLock(admin, work) {
  const path = join(admin, "HEAD.lock");
  const fd = openSync(path, "wx", 0o600);
  try {
    return await work();
  } finally {
    try {
      // Successful removal also deletes the admin directory. Never clear another owner's lock.
      const held = fstatSync(fd);
      const current = lstatSync(path, { throwIfNoEntry: false });
      if (current && held.dev === current.dev && held.ino === current.ino) unlinkSync(path);
    } finally { closeSync(fd); }
  }
}

/**
 * Remove one repository's checkout. Returns null on success, or the fixed sub-reason code that refused it:
 * identity, worktree-list, unregistered, detached, branch-changed, locked, chmod, ref-format, admin-mismatch,
 * head-lock, head-lock-io or remove-failed.
 */
async function removeCheckout({ base, root, rootId, repo, checkout, run, env, makeSharedWritable }) {
  const cwd = join(base, repo);
  const target = join(root, repo);
  const owned = () => directoryId(root) === rootId && directoryId(target) === checkout.id &&
    directoryId(checkout.admin) === checkout.adminId;
  const identityOk = () => {
    try { return owned(); } catch { return false; }
  };
  const registration = async () => {
    const listed = await run(["worktree", "list", "--porcelain", "-z"], { cwd, env });
    if (!listed.ok) return "worktree-list";
    let expectedPath;
    try { expectedPath = "worktree " + realpathSync(target); } catch { return "identity"; }
    const entry = listed.stdout.split("\0\0").map((row) => row.split("\0"))
      .find(([path]) => path === expectedPath);
    if (!entry) return "unregistered";
    if (entry.some((line) => /^locked(?: |$)/.test(line))) return "locked";
    if (entry.includes("branch refs/heads/" + checkout.branch)) return null;
    return entry.some((line) => /^branch /.test(line)) ? "branch-changed" : "detached";
  };
  return withRepoLock(cwd, async () => {
    if (!identityOk()) return "identity";
    const registered = await registration();
    if (registered) return registered;
    if (!identityOk()) return "identity";
    if (!(await makeSharedWritable(target))) return "chmod";
    if (!identityOk()) return "identity";
    const format = await run(["rev-parse", "--show-ref-format"], { cwd: target, env });
    if (!format.ok || format.stdout.trim() !== "files") return "ref-format";
    try {
      return await withHeadLock(checkout.admin, async () => {
        // A writer could have changed HEAD during the permission walk. Check again under its lock.
        const admin = await run(["rev-parse", "--absolute-git-dir"], { cwd: target, env });
        if (!admin.ok || admin.stdout.trim() !== checkout.admin) return "admin-mismatch";
        const again = await registration();
        if (again) return again;
        if (!identityOk()) return "identity";
        // A second --force would override a Git worktree lock.
        return (await run(["worktree", "remove", "--force", target], { cwd, env })).ok ? null : "remove-failed";
      });
    } catch (error) {
      return error?.code === "EEXIST" ? "head-lock" : "head-lock-io";
    }
  });
}

/**
 * Create a helper's worktrees. Returns `{ root, cwd, repos, cleanup }` or `{ error }`; disabled/non-code helpers get
 * `{ root: null, cwd: undefined, repos: [], cleanup: async () => {} }`.
 */
export async function createHelperWorktrees({ base, group, tasks, env = process.env, run = runGit, du = directoryKiB, fs = DEFAULT_FS, makeWritable = groupWritable, makeSharedWritable = groupWritableOwned, makeCleanupWritable = groupWritableOwned } = {}) {
  const none = { root: null, cwd: undefined, repos: [], cleanup: async () => true };
  const started = Date.now();
  // Use the numeric helper group and repository position, never paths, branch names or Git output.
  const groupId = Number.isSafeInteger(group) && group >= 0 ? group : null;
  const failed = (error) => {
    console.log(JSON.stringify({ event: "worktree_setup_failed", group: groupId, detail: error, elapsedMs: Date.now() - started }));
    return { ...none, error };
  };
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
  let rootId;
  try {
    fs.mkdirSync(container, { recursive: true, mode: 0o755 });
    fs.chmodSync?.(container, 0o755);
    fs.mkdirSync(root, { mode: 0o2775 });
    rootId = directoryId(root);
  } catch (error) {
    // Never call cleanup on a directory whose creation we cannot prove.
    return failed(error.code === "EEXIST" ? "worktree-stale" : "worktree-setup");
  }
  let completed = false, cleaning, failure = null, cleanup, attempt = 0;
  let refusals = [];
  const refuse = (repo, check) => {
    refusals.push({ check, ...(repo === undefined ? {} : { repoIndex: repos.indexOf(repo) }) });
    if (failure) return;
    failure = refusals[0];
    cleanup.failure = failure;
  };
  const release = async () => {
    failure = null;
    cleanup.failure = null;
    for (const [repo, checkout] of branches) {
      if (checkout.removed) continue;
      try {
        const check = await removeCheckout({ base: baseDir, root, rootId, repo, checkout, run, env, makeSharedWritable: makeCleanupWritable });
        if (check === null) checkout.removed = true;
        else {
          checkout.removed = false;
          refuse(repo, check);
        }
      } catch {
        // An unavailable or locked checkout must not prevent releasing independent siblings.
        checkout.removed = false;
        refuse(repo, "cleanup-error");
      }
    }
    if ([...branches.values()].some((checkout) => !checkout.removed)) return false;
    // An incomplete add or an unexpected file must keep the group blocked for inspection.
    let sameRoot = false;
    try { sameRoot = directoryId(root) === rootId; } catch {}
    if (!sameRoot) {
      refuse(undefined, "root-identity");
      return false;
    }
    try { (fs.rmdirSync ?? rmdirSync)(root); }
    catch (error) {
      refuse(undefined, error?.code === "ENOTEMPTY" || error?.code === "EEXIST" ? "root-not-empty" : "root-rmdir");
      return false;
    }
    completed = true;
    for (const [repo, { branch, baseCommit }] of branches) {
      if (!baseCommit) continue;
      const repoPath = join(baseDir, repo);
      await withRepoLock(repoPath, async () => {
        const tip = await run(["rev-parse", `refs/heads/${branch}`], { cwd: repoPath, env });
        if (!tip.ok || tip.stdout.trim() !== baseCommit) return;
        // A second Git process can advance the branch outside this pool's lock.
        const list = await run(["worktree", "list", "--porcelain", "-z"], { cwd: repoPath, env });
        const ref = "refs/heads/" + branch;
        if (!list.ok || list.stdout.split("\0").includes("branch " + ref)) return;
        const deleted = await run(["update-ref", "--no-deref", "-d", ref, baseCommit], { cwd: repoPath, env });
        if (!deleted.ok) console.log(JSON.stringify({ event: "worktree_branch_retained" }));
      });
    }
    branches.clear();
    return true;
  };
  cleanup = () => {
    if (cleaning) return cleaning;
    if (completed) return Promise.resolve(true);
    const began = Date.now();
    const checkouts = branches.size; // Successful release clears the map.
    attempt++;
    refusals = [];
    cleaning = release().catch(() => {
      refuse(undefined, "cleanup-error");
      return false;
    }).then((ok) => {
      const removed = ok ? checkouts : [...branches.values()].filter(item => item.removed).length;
      const event = ok ? "worktree_cleanup_complete" : "worktree_cleanup_failed";
      const counts = { group, attempt, checkouts, removed, elapsedMs: Date.now() - began };
      // Count the group once even when several repositories refused cleanup.
      console.log(JSON.stringify({ event, ...counts, ...refusals[0], refused: refusals.length,
        ...(refusals.length > 1 ? { additional: refusals.slice(1, 9) } : {}) }));
      return ok;
    }).finally(() => { cleaning = undefined; });
    return cleaning;
  };
  cleanup.failure = null;
  const fail = async (detail) => {
    if (await cleanup()) return failed(detail);
    return { ...failed("worktree-cleanup"), setupFailure: detail, cleanupFailure: cleanup.failure };
  };
  try {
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
      const head = await run(["rev-parse", "HEAD"], { cwd: repoPath, env });
      const branch = `helper-wt-${group}-${randomUUID().slice(0, 8)}`;
      added = await run(["worktree", "add", "-b", branch, target, "HEAD"], { cwd: repoPath, env });
      if (added.ok) branches.set(repo, { branch, baseCommit: head.ok ? head.stdout.trim() : null });
    });
    if (!added.ok) return await fail("worktree-setup");
    try { branches.get(repo).id = directoryId(target); }
    catch { return await fail("worktree-setup"); }
    created.push(repo);
    // The helper's own admin dir and git's object/ref/log dirs must be group-writable for Antigravity commits.
    // Hooks and config stay bot-only, so an agy helper cannot plant a hook the runner later runs.
    const admin = await run(["rev-parse", "--absolute-git-dir"], { cwd: target, env });
    // Never guess `<repo>1`/`<repo>2`: parallel groups share a repo basename, so a guessed path could make another helper's admin dir writable.
    if (!admin.ok || !admin.stdout.trim()) return await fail("worktree-setup");
    const checkout = branches.get(repo);
    checkout.admin = admin.stdout.trim();
    try { checkout.adminId = directoryId(checkout.admin); }
    catch { return await fail("worktree-setup"); }
    if (!(await makeWritable(checkout.admin))) return await fail("worktree-setup");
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
  console.log(JSON.stringify({ event: "worktree_ready", group, checkouts: created.length, elapsedMs: Date.now() - started }));
  return { root, cwd, repos: created, cleanup };
}

// Count only simultaneously live children whose assigned directories are still listed by Git.
// A second check after cleanup requires both physical absence and absence from every registry.
export function trialMonitor(base, stats, until, visible) {
  const proof = stats.trial = { launched: 0, registered: 0, concurrent: 0, removed: 0, done: 0, blocked: false };
  const live = new Map();
  const registered = new Set();
  const block = reason => sharedWorktrees.blockTrial(stats, reason);
  const allowed = () => {
    try {
      if (!Number.isSafeInteger(until) || Date.now() >= until) block("expired");
      else if (stats.failed) block("helper-failed");
      else if (stats.snapshotErrors) block("snapshot-error");
      else if (stats.toolFailures.some(item => !Number.isSafeInteger(item?.outsideCheckout))) block("tool-failed");
      else if (!visible()) block("lease-missing");
    } catch { block("lease-read"); }
    return !proof.blocked;
  };
  const listed = async (space, present) => {
    if (!space.repos.length) return false;
    for (const repo of space.repos) {
      const path = join(realpathSync(join(base, WORKTREE_DIR)), space.root.split("/").at(-1), repo);
      const list = await runGit(["worktree", "list", "--porcelain", "-z"], { cwd: join(base, repo) });
      if (!list.ok || list.stdout.split("\0").includes("worktree " + path) !== present) return false;
      if (present && realpathSync(join(space.root, repo)) !== path) return false;
    }
    return true;
  };
  const running = ({child, pid}) => {
    if (child.exitCode !== null || child.signalCode !== null || !(pid > 0)) return false;
    try { process.kill(pid, 0); return true; } catch { return false; }
  };
  const spawned = async (space, child, pid = child.pid) => {
    try {
      if (!registered.has(space)) proof.launched++;
      live.set(space, { child, pid });
      child.once("exit", () => { if (live.get(space)?.child === child) live.delete(space); });
      const sample = [...live];
      if (!await listed(space, true)) return block("registration-missing");
      registered.add(space);
      proof.registered = registered.size;
      const roots = new Set();
      for (const [other, proc] of sample) {
        if (!running(proc) || !registered.has(other)) continue;
        if (other !== space && !await listed(other, true)) {
          if (running(proc)) return block("registration-lost");
          continue;
        }
        const root = realpathSync(other.root);
        if (roots.has(root)) return block("duplicate-root");
        roots.add(root);
      }
      if (sample.every(([,proc]) => running(proc))) proof.concurrent = Math.max(proof.concurrent, roots.size);
    } catch { block("registration-probe"); }
  };
  const finished = async (space, success) => {
    try {
      if (!registered.has(space)) return block("registration-missing");
      if (lstatSync(space.root, {throwIfNoEntry:false})) return block("root-remains");
      if (!await listed(space, false)) return block("registration-remains");
      proof.removed++;
      if (success) proof.done++;
      else block("helper-failed");
    } catch { block("cleanup-probe"); }
  };
  return { allowed, block, spawned, finished };
}

export function checkTrialEvent(event, sawResult, rejectTrial) {
  const failed = (value) => value?.error || value?.errors?.length || value?.is_error === true ||
    value?.success === false || ["error", "failed", "failure"].includes(value?.status) ||
    (value?.exit_code != null && value.exit_code !== 0);
  if (sawResult || typeof event?.type !== "string" || !event.type ||
      ["turn.completed", "turn.failed", "error"].includes(event.type) ||
      /^error/.test(event.subtype) || failed(event) || failed(event.item) || failed(event.result) ||
      (event.type === "result" && (event.subtype !== "success" || event.is_error !== false)))
    rejectTrial(sawResult || !event?.type ? "helper-event" : event.type === "result" ? "helper-result" : "helper-error");
}

export function admitHelper(child, admission, cwd, stats) {
  const socket = child.stdio[3];
  socket.on("error", () => admission.block("admission-socket"));
  socket.once("data", async data => {
    const pid = Number(data.toString().trim());
    try {
      // A non-code miss can arrive while light-run is queued. Hold the shell until
      // that part finishes, with a short read timeout if its supervisor disappears.
      while (stats.pendingOutside && admission.allowed() && !socket.destroyed && !child.killedBy) {
        socket.write("wait\n");
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      if (socket.destroyed) return;
      if (child.killedBy) { admission.block("helper-killed"); socket.end("stop\n"); return; }
      if (!Number.isSafeInteger(pid) || pid <= 0 || !admission.allowed() ||
          (process.platform === "linux" && realpathSync("/proc/" + pid + "/cwd") !== realpathSync(cwd))) {
        admission.block(!Number.isSafeInteger(pid) || pid <= 0 ? "admission-pid" : "admission-cwd");
        socket.end("stop\n");
        return;
      }
      // An admission shell can still fail to exec. Require helper output before credit.
      admission.awaitingOutput = true;
      child.stdout.once("data", () => { admission.awaitingOutput = false; admission.started(child, pid); });
      socket.end("go\n");
    } catch {
      admission.block("admission-probe");
      socket.destroy();
    }
  });
}
