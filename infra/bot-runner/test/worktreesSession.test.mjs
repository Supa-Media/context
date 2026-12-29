// SUPA-501: a reopened Claude thread's session file follows its helper to the cwd the helper will spawn in.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WORKTREE_DIR } from "../src/worktrees.mjs";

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
  const base = mkdtempSync(join(tmpdir(), "helper-worktrees-session-"));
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
const UUID = "11111111-2222-4333-8444-555555555555";
const claudeProject = (cwd) => String(cwd).replace(/[^A-Za-z0-9]/g, "-");

async function reopened(t, { env: extraEnv, tasks }) {
  const { base, work } = sandbox(t);
  const realWork = realpathSync(work);
  repoAt(realWork, "context");
  const runDir = join(base, "run");
  const home = join(base, "home");
  const recordsDir = join(home, ".coordinator");
  const oldProject = join(realWork, WORKTREE_DIR, "wt-1", "context");
  const oldFile = join(home, ".claude/projects", claudeProject(oldProject), `${UUID}.jsonl`);
  mkdirSync(runDir, { recursive: true });
  mkdirSync(join(home, ".claude/projects", claudeProject(oldProject)), { recursive: true });
  mkdirSync(recordsDir, { recursive: true });
  writeFileSync(oldFile, '{"type":"user"}\n');
  writeFileSync(join(recordsDir, "thread-records.json"), JSON.stringify({ last: 1, threads: [{
    id: "t-1", name: "Old thread", description: "", brief: "", size: "medium", harness: "claude-code", model: "claude",
    session: UUID, rows: [], startedAt: Date.now() - 2000, endedAt: Date.now() - 1000, state: "done",
  }] }));
  const report = join(runDir, "session.json");
  const script = join(runDir, "resumed.cjs");
  writeFileSync(script, `const fs = require("node:fs");
    fs.readFileSync(0, "utf8");
    const encoded = process.cwd().replace(/[^A-Za-z0-9]/g, "-");
    const file = process.env.HOME + "/.claude/projects/" + encoded + "/${UUID}.jsonl";
    fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify({ cwd: process.cwd(), session: process.env.HELPER_SESSION, found: fs.existsSync(file) }));
    console.log(JSON.stringify({ type: "result", result: "done" }));`);
  const kept = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, {
    HOME: home, COORDINATOR: "1", COORDINATOR_HOME: recordsDir, HELPER_HARNESS: "claude-code", THREAD_RESUME: "1",
    HELPER_WORKTREE_BASE: realWork, AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }), ...extraEnv,
  });
  delete process.env.POOL_DEADLINE_MS;
  delete process.env.HELPER_IDLE_TIMEOUT_SECONDS;
  delete process.env.REPOS;
  const lib = copyPool(realWork);
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, tasks.map((task) => ({ claim: "a:v", ...task, resume: "t-1" }))]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  const seen = JSON.parse(readFileSync(report, "utf8"));
  const sharedFile = join(home, ".claude/projects", claudeProject(process.cwd()), `${UUID}.jsonl`);
  return { seen, oldFile, sharedFile, realWork };
}

test("reopening a worktree session with HELPER_WORKTREES=0 moves the conversation to the shared cwd", async (t) => {
  const { seen, oldFile, sharedFile } = await reopened(t, {
    env: { HELPER_WORKTREES: "0" },
    tasks: [{ kind: "task", note: "projects/p/about.md" }],
  });
  assert.equal(seen.session, "--resume " + UUID);
  assert.equal(seen.cwd, process.cwd(), "the helper spawns in the shared cwd, not a worktree");
  assert.equal(seen.found, true, "the conversation was moved into the shared cwd's project dir before the helper spawned");
  assert.equal(existsSync(oldFile), false, "the stale copy under the old worktree project dir is gone");
  assert.equal(existsSync(sharedFile), true);
});

test("a reopened thread whose tasks are all non-code moves a worktree session to the shared cwd", async (t) => {
  const { seen, oldFile, sharedFile, realWork } = await reopened(t, {
    env: { HELPER_WORKTREES: "1" },
    tasks: [{ kind: "mail", note: "inbox/direct.md" }],
  });
  assert.equal(seen.session, "--resume " + UUID);
  assert.equal(seen.cwd, process.cwd(), "a non-code helper has no worktree and spawns in the shared cwd");
  assert.equal(seen.found, true, "the conversation was moved into the shared cwd's project dir before the helper spawned");
  assert.equal(existsSync(oldFile), false, "the stale copy under the old worktree project dir is gone");
  assert.equal(existsSync(sharedFile), true);
  assert.equal(existsSync(join(realWork, WORKTREE_DIR)), false, "no worktree was created for a non-code task");
});
