// SUPA-501 PR1: per-helper worktrees are created by the runner, not by the prompt, and removed when the helper ends.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLEANUP_CHECKS,
  WORKTREE_DIR,
  createHelperWorktrees,
  isCodeHelper,
  repositoriesUnder,
  runGit,
  worktreeMaxMiB,
  worktreesEnabled,
} from "../src/worktrees.mjs";
import { helperAgentsOf, helperWorktreeMaxMiBOf, helperWorktreesOn, orchestrationEnv, promptOf, runEnvOf } from "../src/scripts.js";
import { ownWorktreeAgents, WORKTREES_RUNNER, WORKTREES_SELF } from "../src/prompts.js";
import { harnesses } from "../src/harnesses.js";
import { giveMore } from "../src/threadMore.mjs";
import { outcomeOf } from "../src/texHelperScripts.js";
import { managedHelperEnd } from "../src/managedHelperNote.mjs";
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

function copyPool(work) {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const lib = join(work, "lib");
  mkdirSync(lib);
  for (const file of ["helperPool.mjs", "worktrees.mjs", "helperWorktrees.cjs", "managedHelperNote.mjs", "helperMessages.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadMore.mjs", "codexUsage.mjs", "threadSteps.mjs", "waits.mjs", "threadWaits.mjs", "threadMessages.mjs", "peopleNote.mjs", "personFirst.mjs", "steers.mjs", "coordinatorLedger.mjs", "keepBusy.mjs", "blockers.mjs", "workHints.mjs", "budget.mjs"])
    writeFileSync(join(lib, file), readFileSync(join(src, file)));
  writeFileSync(join(lib, "context-work.mjs"), readFileSync(join(src, "work.mjs")));
  return lib;
}

const ENV_KEYS = ["HOME", "HELPER_WORKTREE_BASE", "HELPER_WORKTREES", "HELPER_WORKTREE_MAX_MIB", "AGENTS", "POOL_DEADLINE_MS", "HELPER_IDLE_TIMEOUT_SECONDS", "REPOS", "COORDINATOR", "COORDINATOR_HOME", "HELPER_HARNESS", "THREAD_RESUME", "THREAD_MORE"];

test("worktrees are opt-in by a base directory, and the rollback switch turns them off", () => {
  assert.equal(worktreesEnabled({}), false);
  assert.equal(worktreesEnabled({ HELPER_WORKTREE_BASE: "/home/bot/work" }), true);
  assert.equal(worktreesEnabled({ HELPER_WORKTREE_BASE: "/home/bot/work", HELPER_WORKTREES: "0" }), false);
  assert.equal(worktreesEnabled({ HELPER_WORKTREE_BASE: "/home/bot/work", HELPER_WORKTREES: "off" }), false);
  assert.equal(worktreeMaxMiB({}), 2048);
  assert.equal(worktreeMaxMiB({ HELPER_WORKTREE_MAX_MIB: "64" }), 64);
  assert.equal(worktreeMaxMiB({ HELPER_WORKTREE_MAX_MIB: "not-a-number" }), 2048);
  assert.equal(worktreeMaxMiB({ HELPER_WORKTREE_MAX_MIB: "999999" }), 32768);
});

test("only code tasks and free-form tasks get a worktree", () => {
  assert.equal(isCodeHelper([{ kind: "mail" }]), false);
  assert.equal(isCodeHelper([{ kind: "doc" }, { kind: "project" }]), false);
  assert.equal(isCodeHelper([{ kind: "doc" }, { step: "code" }]), true);
  assert.equal(isCodeHelper([{ thread: "lifecycle:code" }]), true);
  assert.equal(isCodeHelper([{ kind: "task" }]), true);
  assert.equal(isCodeHelper([]), false);
});

test("a code helper gets its own checkout without touching the shared repository, and cleanup removes it", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  const space = await createHelperWorktrees({ base: work, group: 7, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(space.root, join(work, WORKTREE_DIR, "wt-7"));
  assert.equal(space.cwd, join(work, WORKTREE_DIR, "wt-7", "context"));
  assert.deepEqual(space.repos, ["context"]);
  assert.equal(readFileSync(join(space.cwd, "README.md"), "utf8"), "# context\n");
  // The root and files are group-writable so an Antigravity helper (user agy, group bot) can edit them.
  assert.ok((statSync(space.root).mode & 0o020) !== 0, "worktree root is group-writable");
  assert.ok((statSync(space.cwd).mode & 0o020) !== 0, "worktree folder is group-writable");
  assert.ok((statSync(join(space.cwd, "README.md")).mode & 0o020) !== 0, "worktree file is group-writable");
  // Git admin metadata and the shared .git are group-writable for Antigravity commits too.
  const admin = execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: space.cwd, encoding: "utf8" }).trim();
  assert.ok((statSync(admin).mode & 0o020) !== 0, "worktree admin dir is group-writable");
  // Shared git objects/refs are group-writable for commits, but hooks and config stay bot-only.
  assert.ok((statSync(join(repo, ".git", "objects")).mode & 0o020) !== 0, "shared objects are group-writable");
  assert.equal((statSync(join(repo, ".git")).mode & 0o020), 0, "shared .git root stays bot-only");
  assert.equal((statSync(join(repo, ".git", "config")).mode & 0o020), 0, "shared git config stays bot-only");
  assert.equal((statSync(join(repo, ".git", "hooks")).mode & 0o020), 0, "shared git hooks stay bot-only");
  // Editing inside the worktree leaves the shared checkout alone.
  writeFileSync(join(space.cwd, "README.md"), "changed in helper\n");
  assert.equal(readFileSync(join(repo, "README.md"), "utf8"), "# context\n");
  assert.match(git(repo, "worktree", "list"), /wt-7[\\/]context/);
  await space.cleanup();
  assert.equal(existsSync(space.root), false);
  assert.doesNotMatch(git(repo, "worktree", "list"), /wt-7/);
  assert.equal(git(repo, "branch", "--list", "helper-wt-7-*").trim(), "", "a helper branch with no commit is removed on cleanup");
  assert.equal(git(repo, "status", "--porcelain"), "");
});

test("a helper with two repositories gets one worktree under the root and starts at the root", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  repoAt(work, "tex");
  const space = await createHelperWorktrees({ base: work, group: 8, tasks: [{ kind: "task" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.deepEqual(space.repos, ["context", "tex"]);
  assert.equal(space.cwd, join(work, WORKTREE_DIR, "wt-8"));
  assert.equal(existsSync(join(space.cwd, "context", "README.md")), true);
  assert.equal(existsSync(join(space.cwd, "tex", "README.md")), true);
  await space.cleanup();
  assert.equal(existsSync(space.root), false);
});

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

test("an invalid group number never becomes a path", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const space = await createHelperWorktrees({ base: work, group: "../escape", tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(space.error, "worktree-group");
});

test("a repository named wt-* is still a repository and other worktree folders are left alone", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "wt-tools");
  mkdirSync(join(work, WORKTREE_DIR), { recursive: true });
  mkdirSync(join(work, WORKTREE_DIR, "wt-other"));
  const space = await createHelperWorktrees({ base: work, group: 12, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.deepEqual(space.repos, ["wt-tools"]);
  assert.equal(space.root, join(work, WORKTREE_DIR, "wt-12"));
  await space.cleanup();
  assert.equal(existsSync(repo), true);
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-other")), true);
  assert.deepEqual(repositoriesUnder(work), ["wt-tools"]);
});

test("a commit made in a helper worktree stays reachable after cleanup", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  const space = await createHelperWorktrees({ base: work, group: 14, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(space.error, undefined);
  writeFileSync(join(space.cwd, "README.md"), "# changed in helper\n");
  git(space.cwd, "config", "user.email", "helper@example.invalid");
  git(space.cwd, "config", "user.name", "Helper");
  git(space.cwd, "add", "README.md");
  git(space.cwd, "commit", "-qm", "helper commit to keep");
  await space.cleanup();
  assert.equal(existsSync(space.root), false);
  assert.match(git(repo, "log", "--all", "--format=%s"), /helper commit to keep/);
  assert.match(git(repo, "branch", "--list", "helper-wt-14-*"), /helper-wt-14-/);
  assert.doesNotMatch(git(repo, "worktree", "list"), /wt-14/);
});

test("cleanup removes a worktree holding a read-only directory, and the group can be reused", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const space = await createHelperWorktrees({ base: work, group: 11, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  const locked = join(space.cwd, "locked");
  mkdirSync(locked);
  writeFileSync(join(locked, "x"), "x");
  chmodSync(locked, 0o555);
  await space.cleanup();
  assert.equal(existsSync(space.root), false);
  const again = await createHelperWorktrees({ base: work, group: 11, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(again.error, undefined);
  await again.cleanup();
});

test("a linked worktree's .git file is not treated as a repository", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  git(repo, "worktree", "add", "--detach", join(work, "wt-old"), "HEAD");
  assert.deepEqual(repositoriesUnder(work), ["context"]);
});

test("parallel code helpers create worktrees on one repository without racing", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  for (let round = 0; round < 4; round += 1) {
    const spaces = await Promise.all(
      Array.from({ length: 6 }, (_, index) => createHelperWorktrees({
        base: work, group: 100 + round * 6 + index, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work },
      })),
    );
    for (const space of spaces) assert.equal(space.error, undefined, JSON.stringify(space));
    await Promise.all(spaces.map((space) => space.cleanup()));
  }
});

test("a worktree that cannot be removed reports cleanup failure and blocks reuse visibly", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  let failRemove = false;
  const customFs = {
    existsSync, mkdirSync, readdirSync, chmodSync, statSync,
    rmdirSync: (path, options) => {
      if (failRemove && path === join(work, WORKTREE_DIR, "wt-5")) throw new Error("busy");
      return rmdirSync(path, options);
    },
  };
  const space = await createHelperWorktrees({ base: work, group: 5, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, fs: customFs });
  assert.equal(space.error, undefined);
  failRemove = true;
  assert.equal(await space.cleanup(), false, "cleanup succeeds only when the root is gone");
  assert.deepEqual(space.cleanup.failure, { check: "root-rmdir" });
  assert.equal(existsSync(space.root), true, "the root stays on disk for inspection");
  assert.equal(readdirSync(join(work, WORKTREE_DIR)).some((name) => name.startsWith("wt-x-5-")), false, "no quarantine rename");
  const blocked = await createHelperWorktrees({ base: work, group: 5, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, fs: customFs });
  assert.equal(blocked.error, "worktree-stale", "a leftover root fails visibly instead of being overwritten");
  failRemove = false;
  assert.equal(await space.cleanup(), true);
  const again = await createHelperWorktrees({ base: work, group: 5, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work }, fs: customFs });
  assert.equal(again.error, undefined, "the same group can be created once the root is gone");
  await again.cleanup();
});

test("the helper pool waits for repos-ready, starts a code helper in its worktree with runner wording, and removes it after", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  const runDir = join(work, "run");
  mkdirSync(runDir, { recursive: true });
  const report = join(runDir, "seen.json");
  const script = join(runDir, "helper.cjs");
  writeFileSync(script, `const fs = require("node:fs");
    const input = fs.readFileSync(0, "utf8");
    fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify({ cwd: process.cwd(), wt: process.env.HELPER_WORKTREE, input, agents: process.env.AGENTS }));
    console.log(JSON.stringify({ type: "result", result: "done" }));`);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", AGENTS: helperAgentsOf("Bot", true, "c.md", true, true) });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  delete process.env.REPOS;
  const lib = copyPool(work);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  let snapshots = 0;
  let earlyStart = false;
  const snapshot = () => {
    snapshots += 1;
    // The code helper must not start before the runner says repositories are ready (recorded, not thrown:
    // supervise catches snapshot errors and retries).
    if (snapshots === 2) {
      earlyStart = existsSync(report) || existsSync(join(work, WORKTREE_DIR));
      writeFileSync(join(runDir, "repos-ready"), "");
    }
    if (existsSync(join(runDir, "helper-1.json"))) {
      assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-1")), false, "per-helper cleanup ran before its result");
      writeFileSync(join(runDir, "model-exit"), "0");
    }
    return new Map([[1, [{ claim: "a:v", kind: "task", note: "projects/p/about.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  assert.ok(snapshots >= 2, "the helper waited for repos-ready");
  assert.equal(earlyStart, false, "the code helper did not start before repos-ready");
  const seen = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(seen.cwd, join(realpathSync(work), WORKTREE_DIR, "wt-1", "context"));
  assert.equal(seen.wt, join(work, WORKTREE_DIR, "wt-1"));
  assert.match(seen.input, /Use the runner's worktree at \$HELPER_WORKTREE/);
  assert.match(seen.input, /do not change HEAD/);
  assert.match(seen.input, /use \/tmp for scratch files/);
  assert.match(JSON.parse(seen.agents).helper.prompt, /Use the runner's worktree at \$HELPER_WORKTREE/);
  assert.match(JSON.parse(seen.agents).helper.prompt, /use \/tmp for scratch files/);
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-1")), false, "worktree removed when the helper ends");
  assert.doesNotMatch(git(repo, "worktree", "list"), /wt-1/);
  assert.equal(JSON.parse(readFileSync(join(runDir, "helper-1.json"), "utf8")).status, "done");
});

test("a non-code helper keeps the self-worktree prompt and gets no HELPER_WORKTREE", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const runDir = join(work, "run");
  mkdirSync(runDir, { recursive: true });
  const report = join(runDir, "seen.json");
  const script = join(runDir, "helper.cjs");
  writeFileSync(script, `const fs = require("node:fs");
    const input = fs.readFileSync(0, "utf8");
    fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify({ wt: process.env.HELPER_WORKTREE ?? null, input, agents: process.env.AGENTS }));
    console.log(JSON.stringify({ type: "result", result: "done" }));`);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", AGENTS: helperAgentsOf("Bot", true, "c.md", true, true) });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  delete process.env.REPOS;
  const lib = copyPool(work);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "mail", note: "inbox/direct.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  const seen = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(seen.wt, null);
  assert.match(seen.input, /Make your own git worktree for code changes/);
  assert.doesNotMatch(seen.input, /\$HELPER_WORKTREE/);
  assert.match(JSON.parse(seen.agents).helper.prompt, /Make your own git worktree for code changes/);
  assert.doesNotMatch(JSON.parse(seen.agents).helper.prompt, /\$HELPER_WORKTREE/);
});

test("a resumed Claude helper moves its session file into the new worktree cwd before spawning", async (t) => {
  const { base, work } = sandbox(t);
  const realWork = realpathSync(work);
  repoAt(realWork, "context");
  const runDir = join(base, "run");
  const home = join(base, "home");
  const uuid = "11111111-2222-4333-8444-555555555555";
  const oldFile = join(home, ".claude/projects/-old-cwd", uuid + ".jsonl");
  const recordsDir = join(home, ".coordinator");
  mkdirSync(runDir, { recursive: true });
  mkdirSync(join(home, ".claude/projects/-old-cwd"), { recursive: true });
  mkdirSync(recordsDir, { recursive: true });
  writeFileSync(oldFile, '{"type":"user"}\n');
  writeFileSync(join(recordsDir, "thread-records.json"), JSON.stringify({ last: 1, threads: [{
    id: "t-1", name: "Old code", description: "", brief: "", size: "medium", harness: "claude-code", model: "claude",
    session: uuid, rows: [], startedAt: Date.now() - 2000, endedAt: Date.now() - 1000, state: "done",
  }] }));
  writeFileSync(join(runDir, "repos-ready"), "");
  const report = join(runDir, "session.json");
  const script = join(runDir, "resumed.cjs");
  writeFileSync(script, `const fs = require("node:fs");
    fs.readFileSync(0, "utf8");
    const encoded = process.cwd().replace(/[^A-Za-z0-9]/g, "-");
    const file = process.env.HOME + "/.claude/projects/" + encoded + "/${uuid}.jsonl";
    fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify({ cwd: process.cwd(), session: process.env.HELPER_SESSION, found: fs.existsSync(file) }));
    console.log(JSON.stringify({ type: "result", result: "done" }));`);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, {
    HOME: home, COORDINATOR: "1", COORDINATOR_HOME: recordsDir, HELPER_HARNESS: "claude-code", THREAD_RESUME: "1",
    HELPER_WORKTREE_BASE: realWork, HELPER_WORKTREES: "1", AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }),
  });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  delete process.env.REPOS;
  const lib = copyPool(realWork);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "task", note: "projects/p/about.md", resume: "t-1" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  const seen = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(seen.session, "--resume " + uuid, "the reopened thread resumes its UUID");
  assert.equal(seen.cwd, join(realWork, WORKTREE_DIR, "wt-1", "context"));
  assert.equal(seen.found, true, "the session file was moved into the worktree cwd's project dir before the helper spawned");
  assert.equal(existsSync(oldFile), false, "the stale copy under the old cwd is gone");
});

test("a code helper stopped by the idle timeout has its worktree swept", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  const runDir = join(work, "run");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "repos-ready"), "");
  const script = join(runDir, "idle.cjs");
  writeFileSync(script, `require("node:fs").readFileSync(0, "utf8"); setInterval(() => {}, 1000);`);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", HELPER_IDLE_TIMEOUT_SECONDS: "1", AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }) });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.REPOS;
  const lib = copyPool(work);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "task", note: "projects/p/about.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  const result = JSON.parse(readFileSync(join(runDir, "helper-1.json"), "utf8"));
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "killed-idle");
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-1")), false, "worktree swept after the timeout");
  assert.doesNotMatch(git(repo, "worktree", "list"), /wt-1/);
});

test("the runner forwards a validated worktree cap, and environment notes cannot override runner Git controls", () => {
  assert.equal(helperWorktreeMaxMiBOf({}), undefined);
  assert.equal(helperWorktreeMaxMiBOf({ HELPER_WORKTREE_MAX_MIB: "bad" }), undefined);
  assert.equal(helperWorktreeMaxMiBOf({ HELPER_WORKTREE_MAX_MIB: "512" }), "512");
  assert.equal(helperWorktreeMaxMiBOf({ HELPER_WORKTREE_MAX_MIB: "999999" }), "32768");
  assert.equal(runEnvOf({}, {}, {}).HELPER_WORKTREE_MAX_MIB, undefined);
  assert.equal(runEnvOf({}, {}, { HELPER_WORKTREE_MAX_MIB: "512" }).HELPER_WORKTREE_MAX_MIB, "512");
  const filtered = runEnvOf({ environment: { variables: { GIT_AUTHOR_NAME: "Bot", GIT_CONFIG_COUNT: "1", GIT_SSH_COMMAND: "bad", GIT_DIR: "/tmp/x" } } }, {}, {});
  assert.equal(filtered.GIT_AUTHOR_NAME, "Bot");
  assert.equal(filtered.GIT_CONFIG_COUNT, undefined);
  assert.equal(filtered.GIT_SSH_COMMAND, undefined);
  assert.equal(filtered.GIT_DIR, undefined);
});

test("the prompt wording follows the worktree rollback switch, and the runner forwards both switch and base", () => {
  const on = promptOf({ botName: "B", bot: "b", cardPath: "c.md", unified: true });
  const off = promptOf({ botName: "B", bot: "b", cardPath: "c.md", unified: true, helperWorktrees: false });
  assert.match(on, /\$HELPER_WORKTREE/);
  assert.doesNotMatch(on, /`git worktree add`/);
  assert.match(on, /do not checkout, switch or detach another branch or commit/);
  assert.match(on, /use \/tmp for scratch files/);
  assert.match(off, /`git worktree add`/);
  assert.doesNotMatch(off, /\$HELPER_WORKTREE/);
  assert.doesNotMatch(off, /use \/tmp for scratch files/);
  const agentsOff = JSON.parse(helperAgentsOf("B", true, "c.md", true, false)).helper.prompt;
  assert.match(agentsOff, /Make your own git worktree/);
  assert.doesNotMatch(agentsOff, /\$HELPER_WORKTREE/);
  const agentsOn = helperAgentsOf("B", true, "c.md", true, true);
  assert.match(JSON.parse(agentsOn).helper.prompt, /\$HELPER_WORKTREE/);
  const own = JSON.parse(ownWorktreeAgents(agentsOn)).helper.prompt;
  assert.match(own, /Make your own git worktree/);
  assert.doesNotMatch(own, /\$HELPER_WORKTREE/);
  assert.match(own, /git worktree add/);
  assert.equal(WORKTREES_RUNNER.includes("$HELPER_WORKTREE"), true);
  assert.equal(WORKTREES_RUNNER.includes("/tmp for scratch files"), true);
  assert.equal(WORKTREES_SELF.includes("git worktree add"), true);
  assert.equal(WORKTREES_SELF.includes("/tmp"), false);
  const envOff = runEnvOf({}, orchestrationEnv(harnesses["claude-code"], { bot: "b" }, {}, true, null, true, false), { HELPER_WORKTREES: "0" });
  assert.equal(envOff.HELPER_WORKTREES, "0");
  assert.match(envOff.PROMPT, /`git worktree add`/);
  assert.match(JSON.parse(envOff.AGENTS).helper.prompt, /Make your own git worktree/);
  assert.equal(runEnvOf({}, {}, {}).HELPER_WORKTREES, "1");
  assert.equal(runEnvOf({}, {}, { HELPER_WORKTREES: "off" }).HELPER_WORKTREES, "0");
  assert.equal(runEnvOf({}, {}, {}).HELPER_WORKTREE_BASE, "/home/bot/work");
  assert.equal(helperWorktreesOn(undefined), true);
  assert.equal(helperWorktreesOn("0"), false);
  assert.equal(helperWorktreesOn("off"), false);
  const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  assert.ok((wrangler.match(/"HELPER_WORKTREES": "(?:0|1|off)"/g) ?? []).length >= 2, "prod and staging carry the worktrees switch");
  const classic = promptOf({ botName: "B", bot: "b", cardPath: "c.md", unified: false });
  assert.match(classic, /`git worktree add`/);
  assert.doesNotMatch(classic, /\$HELPER_WORKTREE/);
  const classicAgents = JSON.parse(helperAgentsOf("B", false, "c.md")).helper.prompt;
  assert.match(classicAgents, /`git worktree add`/);
  assert.doesNotMatch(classicAgents, /\$HELPER_WORKTREE/);
  const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
  assert.match(read("src/runner.js"), /helperWorktreesOn\(this\.env\.HELPER_WORKTREES\)/);
  assert.match(read("src/texHelpers.js"), /helperWorktreesOn\(worker\.HELPER_WORKTREES\)/);
  assert.match(read("src/helperPool.mjs"), /placeClaudeSession\(record\.sessionId, space\.cwd \?\? process\.cwd\(\), process\.env\)/);
  assert.equal(outcomeOf({ status: "failed", reason: "worktree" }).retry, true);
});

test("worktree is a known helper failure reason in notes and run diagnostics", () => {
  assert.deepEqual(managedHelperEnd({ status: "failed", reason: "worktree" }), { status: "stopped", progress: "worktree" });
  const counts = botRunErrors.helperCounts({ limit: 4, started: 1, running: 0, peak: 1, failed: 1, failures: [{ reason: "worktree", group: 1, detail: "worktree-disk-limit" }] });
  assert.equal(counts.failures[0].reason, "worktree");
  assert.equal(counts.failures[0].detail, "worktree-disk-limit");
  assert.match(botRunErrors.helperFailureLine(counts.failures[0]), /worktree-disk-limit/);
  const cleanup = botRunErrors.helperCounts({ limit: 1, started: 1, running: 0, peak: 1, failed: 1, failures: [{ reason: "worktree", group: 1, detail: "worktree-cleanup" }] });
  assert.equal(cleanup.failures[0].detail, "worktree-cleanup");
  assert.equal(cleanup.failures[0].cleanup, undefined);
  assert.match(botRunErrors.helperFailureLine(cleanup.failures[0]), /worktree-cleanup/);
  // The cleanup sub-reason is allow-listed with a fixed check and a bounded repo name, and kept for telemetry.
  const sub = botRunErrors.helperCounts({ limit: 1, started: 1, running: 0, peak: 1, failed: 1, failures: [{ reason: "worktree", group: 1, detail: "worktree-cleanup", cleanup: { repo: "context", check: "branch-changed" } }] });
  assert.deepEqual(sub.failures[0].cleanup, { repo: "context", check: "branch-changed" });
  assert.match(botRunErrors.helperFailureLine(sub.failures[0]), /worktree-cleanup: branch-changed in context/);
  const root = botRunErrors.helperCounts({ limit: 1, started: 1, running: 0, peak: 1, failed: 1, failures: [{ reason: "worktree", group: 1, detail: "worktree-cleanup", cleanup: { check: "root-not-empty" } }] });
  assert.deepEqual(root.failures[0].cleanup, { check: "root-not-empty" });
  assert.match(botRunErrors.helperFailureLine(root.failures[0]), /worktree-cleanup: root-not-empty/);
  const badRepo = botRunErrors.helperCounts({ limit: 1, started: 1, running: 0, peak: 1, failed: 1, failures: [{ reason: "worktree", group: 1, detail: "worktree-cleanup", cleanup: { repo: "../etc", check: "locked" } }] });
  assert.deepEqual(badRepo.failures[0].cleanup, { check: "locked" });
  const badCheck = botRunErrors.helperCounts({ limit: 1, started: 1, running: 0, peak: 1, failed: 1, failures: [{ reason: "worktree", group: 1, detail: "worktree-cleanup", cleanup: { repo: "context", check: "not-a-check" } }] });
  assert.equal(badCheck.failures[0].cleanup, undefined);
  const wrongReason = botRunErrors.helperCounts({ limit: 1, started: 1, running: 0, peak: 1, failed: 1, failures: [{ reason: "exit", group: 1, cleanup: { repo: "context", check: "locked" } }] });
  assert.equal(wrongReason.failures[0].cleanup, undefined);
  assert.deepEqual([...CLEANUP_CHECKS].sort(), [...botRunErrors.CLEANUP_CHECKS].sort(), "both allow-lists stay in step");
});

test("a worktree setup failure is recorded as reason worktree, not a supervisor crash", async (t) => {
  const { work } = sandbox(t);
  const runDir = join(work, "run");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "repos-ready"), "");
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }), REPOS: "Supa-Media/context" });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  const lib = copyPool(work);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", step: "code", note: "projects/p/about.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(join(runDir, "never-runs.cjs"))}`, 1, null);
  const result = JSON.parse(readFileSync(join(runDir, "helper-1.json"), "utf8"));
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "worktree");
  assert.equal(result.detail, "worktree-setup");
  const stats = JSON.parse(readFileSync(join(runDir, "helper-stats.json"), "utf8"));
  assert.equal(stats.started, 1);
  assert.equal(stats.failed, 1);
  assert.equal(stats.failures[0].reason, "worktree");
  assert.equal(stats.failures[0].detail, "worktree-setup");
  const counts = botRunErrors.helperCounts({ limit: 1, started: stats.started, running: 0, peak: stats.peak ?? 0, failed: stats.failed, failures: stats.failures });
  assert.equal(counts?.allFailed, true);
  assert.equal(counts.failures[0].detail, "worktree-setup");
  assert.match(botRunErrors.helperFailureLine(counts.failures[0]), /could not set up or clean up its worktree \(worktree-setup\)/);
});

test("a cleanup failure marks the helper failed with worktree-cleanup through the pool", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const runDir = join(work, "run");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "repos-ready"), "");
  const script = join(runDir, "helper.cjs");
  writeFileSync(script, `require("node:fs").readFileSync(0, "utf8"); require("node:fs").writeFileSync("../unexpected", "retain"); console.log(JSON.stringify({ type: "result", result: "done" }));`);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }) });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  delete process.env.REPOS;
  const lib = copyPool(work);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "task", note: "projects/p/about.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  const result = JSON.parse(readFileSync(join(runDir, "helper-1.json"), "utf8"));
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "worktree");
  assert.equal(result.detail, "worktree-cleanup");
  assert.deepEqual(result.cleanup, { check: "root-not-empty" });
  const stats = JSON.parse(readFileSync(join(runDir, "helper-stats.json"), "utf8"));
  assert.deepEqual(stats.failures[0].cleanup, { check: "root-not-empty" });
  const counts = botRunErrors.helperCounts({ limit: 1, started: stats.started, running: 0, peak: stats.peak ?? 0, failed: stats.failed, failures: stats.failures });
  assert.deepEqual(counts.failures[0].cleanup, { check: "root-not-empty" });
  assert.match(botRunErrors.helperFailureLine(counts.failures[0]), /could not set up or clean up its worktree \(worktree-cleanup: root-not-empty\)/);
});

test("a cleanup refusal through the pool carries the repo and check sub-reason", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const runDir = join(work, "run");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "repos-ready"), "");
  const script = join(runDir, "helper.cjs");
  writeFileSync(script, `require("node:fs").readFileSync(0, "utf8");
    require("node:child_process").execFileSync("git", ["checkout", "-q", "-b", "bug-basher/other"], { cwd: process.cwd() });
    console.log(JSON.stringify({ type: "result", result: "done" }));`);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }) });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  delete process.env.REPOS;
  const lib = copyPool(work);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "task", note: "projects/p/about.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  const result = JSON.parse(readFileSync(join(runDir, "helper-1.json"), "utf8"));
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "worktree");
  assert.equal(result.detail, "worktree-cleanup");
  assert.deepEqual(result.cleanup, { repo: "context", check: "branch-changed" });
  const stats = JSON.parse(readFileSync(join(runDir, "helper-stats.json"), "utf8"));
  assert.deepEqual(stats.failures[0].cleanup, { repo: "context", check: "branch-changed" });
  const counts = botRunErrors.helperCounts({ limit: 1, started: stats.started, running: 0, peak: stats.peak ?? 0, failed: stats.failed, failures: stats.failures });
  assert.deepEqual(counts.failures[0].cleanup, { repo: "context", check: "branch-changed" });
  assert.match(botRunErrors.helperFailureLine(counts.failures[0]), /worktree-cleanup: branch-changed in context/);
});

test("with the rollback switch off, a code helper runs in the shared checkout with no worktree", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  const runDir = join(work, "run");
  mkdirSync(runDir, { recursive: true });
  const report = join(runDir, "seen.json");
  const script = join(runDir, "helper.cjs");
  writeFileSync(script, `const fs = require("node:fs");
    fs.readFileSync(0, "utf8");
    fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify({ cwd: process.cwd(), wt: process.env.HELPER_WORKTREE ?? null }));
    console.log(JSON.stringify({ type: "result", result: "done" }));`);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "0", AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }) });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  delete process.env.REPOS;
  const lib = copyPool(work);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "task", note: "projects/p/about.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  const seen = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(seen.wt, null);
  assert.notEqual(seen.cwd, join(realpathSync(work), WORKTREE_DIR, "wt-1", "context"));
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-1")), false);
  assert.equal(JSON.parse(readFileSync(join(runDir, "helper-1.json"), "utf8")).status, "done");
  assert.equal(existsSync(repo), true);
});

test("a code row added to a running non-code thread gets a worktree before the second part", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const runDir = join(work, "run");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "repos-ready"), "");
  const ready = join(runDir, "ready"), moreGiven = join(runDir, "more-given");
  const report = join(runDir, "second.json"), count = join(runDir, "count");
  const script = join(runDir, "lazy.cjs");
  writeFileSync(script, `const fs = require("node:fs");
    fs.readFileSync(0, "utf8");
    const n = fs.existsSync(${JSON.stringify(count)}) ? Number(fs.readFileSync(${JSON.stringify(count)}, "utf8")) : 0;
    fs.writeFileSync(${JSON.stringify(count)}, String(n + 1));
    if (n === 0) {
      fs.writeFileSync(${JSON.stringify(ready)}, "");
      const wait = () => {
        if (fs.existsSync(${JSON.stringify(moreGiven)})) console.log(JSON.stringify({ type: "result", result: "first done" }));
        else setTimeout(wait, 50);
      };
      wait();
    } else {
      fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify({ cwd: process.cwd(), wt: process.env.HELPER_WORKTREE }));
      console.log(JSON.stringify({ type: "result", result: "second done" }));
    }`);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }), COORDINATOR: "1", COORDINATOR_HOME: join(work, "kept"), HELPER_HARNESS: "claude-code" });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  delete process.env.REPOS;
  delete process.env.THREAD_RESUME;
  delete process.env.THREAD_MORE;
  const lib = copyPool(work);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  let gave = false;
  const snapshot = () => {
    if (!gave && existsSync(ready) && existsSync(join(runDir, "thread-more", "1"))) {
      giveMore(runDir, 1, { text: "Also this code row", tasks: [{ claim: "b:v", step: "code", note: "projects/p/about.md" }] });
      writeFileSync(moreGiven, "");
      gave = true;
    }
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "mail", note: "inbox/direct.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  assert.equal(gave, true, "the code row was added while the thread ran");
  const seen = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(seen.cwd, join(realpathSync(work), WORKTREE_DIR, "wt-1", "context"));
  assert.equal(seen.wt, join(work, WORKTREE_DIR, "wt-1"));
  assert.equal(existsSync(join(work, WORKTREE_DIR, "wt-1")), false, "the lazy worktree was swept");
  assert.equal(JSON.parse(readFileSync(join(runDir, "helper-1.json"), "utf8")).status, "done");
});

test("a stop during repository preparation prevents the queued code helper from launching", async (t) => {
  const { work } = sandbox(t);
  const { supervise } = await import(pathToFileURL(join(copyPool(work), "helperPool.mjs")).href);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", AGENTS: helperAgentsOf("Bot", true, "c.md", true, true) });
  mkdirSync(join(work, "thread-stop"));
  let polls = 0;
  await supervise(work, () => {
    if (++polls === 2) writeFileSync(join(work, "thread-stop", "1"), "");
    if (polls === 3) writeFileSync(join(work, "repos-ready"), "");
    if (existsSync(join(work, "helper-1.json")) || polls > 12) writeFileSync(join(work, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "task" }]]]);
  }, "touch " + join(work, "ran"), 1, null);
  assert.equal(existsSync(join(work, "ran")), false);
  assert.equal(JSON.parse(readFileSync(join(work, "helper-1.json"))).reason, "killed-stopped");
});
