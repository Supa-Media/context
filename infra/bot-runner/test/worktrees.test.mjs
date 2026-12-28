// SUPA-501 PR1: per-helper worktrees are created by the runner, not by the prompt, and swept when the helper ends.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createHelperWorktrees,
  isCodeHelper,
  repositoriesUnder,
  sweepStaleWorktrees,
  worktreeMaxMiB,
  worktreesEnabled,
} from "../src/worktrees.mjs";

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
  assert.equal(space.root, join(work, "wt-7"));
  assert.equal(space.cwd, join(work, "wt-7", "context"));
  assert.deepEqual(space.repos, ["context"]);
  assert.equal(readFileSync(join(space.cwd, "README.md"), "utf8"), "# context\n");
  // Editing inside the worktree leaves the shared checkout alone.
  writeFileSync(join(space.cwd, "README.md"), "changed in helper\n");
  assert.equal(readFileSync(join(repo, "README.md"), "utf8"), "# context\n");
  assert.match(git(repo, "worktree", "list"), /wt-7[\\/]context/);
  await space.cleanup();
  assert.equal(existsSync(space.root), false);
  assert.doesNotMatch(git(repo, "worktree", "list"), /wt-7/);
  assert.equal(git(repo, "status", "--porcelain"), "");
});

test("a helper with two repositories gets one worktree under the root and starts at the root", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  repoAt(work, "tex");
  const space = await createHelperWorktrees({ base: work, group: 8, tasks: [{ kind: "task" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.deepEqual(space.repos, ["context", "tex"]);
  assert.equal(space.cwd, join(work, "wt-8"));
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
  assert.equal(existsSync(join(work, "wt-1")), false);
  const off = await createHelperWorktrees({ base: work, group: 2, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "0" } });
  assert.equal(off.root, null);
  assert.equal(existsSync(join(work, "wt-2")), false);
});

test("a code helper with no repositories has no worktree and does not fail", async (t) => {
  const { work } = sandbox(t);
  const space = await createHelperWorktrees({ base: work, group: 3, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(space.root, null);
  assert.equal(space.error, undefined);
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
  assert.equal(existsSync(join(work, "wt-4")), false);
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
  assert.equal(existsSync(join(work, "wt-5")), false);
  assert.ok(calls.includes("worktree"));
});

test("an invalid group number never becomes a path", async (t) => {
  const { work } = sandbox(t);
  repoAt(work, "context");
  const space = await createHelperWorktrees({ base: work, group: "../escape", tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(space.error, "worktree-group");
});

test("leftover helper worktrees from a crash are swept, leaving other folders alone", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  const stale = await createHelperWorktrees({ base: work, group: 9, tasks: [{ step: "code" }], env: { HELPER_WORKTREE_BASE: work } });
  assert.equal(existsSync(stale.root), true);
  // Simulate a crash: do not call cleanup, just leave the worktree root in place.
  mkdirSync(join(work, "keep-me"));
  const swept = await sweepStaleWorktrees({ base: work });
  assert.equal(swept, 1);
  assert.equal(existsSync(stale.root), false);
  assert.equal(existsSync(join(work, "keep-me")), true);
  assert.doesNotMatch(git(repo, "worktree", "list"), /wt-9/);
  assert.deepEqual(repositoriesUnder(work), ["context"]);
});

test("the helper pool starts a code helper in its worktree, passes HELPER_WORKTREE, and sweeps it after", async (t) => {
  const { work } = sandbox(t);
  const repo = repoAt(work, "context");
  const runDir = join(work, "run");
  mkdirSync(runDir, { recursive: true });
  const report = join(runDir, "seen.json");
  const script = join(runDir, "helper.cjs");
  writeFileSync(script, `const fs = require("node:fs");
    fs.readFileSync(0, "utf8");
    fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify({ cwd: process.cwd(), wt: process.env.HELPER_WORKTREE }));
    console.log(JSON.stringify({ type: "result", result: "done" }));`);
  const keys = ["HELPER_WORKTREE_BASE", "HELPER_WORKTREES", "HELPER_WORKTREE_MAX_MIB", "AGENTS", "POOL_DEADLINE_MS"];
  const kept = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(kept)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HELPER_WORKTREE_BASE: work, HELPER_WORKTREES: "1", AGENTS: JSON.stringify({ helper: { prompt: "fixture" } }) });
  delete process.env.POOL_DEADLINE_MS;
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const lib = join(work, "lib");
  mkdirSync(lib);
  for (const file of ["helperPool.mjs", "worktrees.mjs", "managedHelperNote.mjs", "helperMessages.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadMore.mjs", "codexUsage.mjs", "threadSteps.mjs", "threadMessages.mjs", "peopleNote.mjs", "personFirst.mjs", "steers.mjs", "coordinatorLedger.mjs", "keepBusy.mjs", "blockers.mjs", "workHints.mjs", "budget.mjs"])
    writeFileSync(join(lib, file), readFileSync(join(src, file)));
  writeFileSync(join(lib, "context-work.mjs"), readFileSync(join(src, "work.mjs")));
  const { supervise } = await import(pathToFileURL(join(lib, "helperPool.mjs")).href);
  const snapshot = () => {
    if (existsSync(join(runDir, "helper-1.json"))) writeFileSync(join(runDir, "model-exit"), "0");
    return new Map([[1, [{ claim: "a:v", kind: "task", note: "projects/p/about.md" }]]]);
  };
  await supervise(runDir, snapshot, `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`, 1, null);
  const seen = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(seen.cwd, join(realpathSync(work), "wt-1", "context"));
  assert.equal(seen.wt, join(work, "wt-1"));
  assert.equal(existsSync(join(work, "wt-1")), false, "worktree swept when the helper ends");
  assert.doesNotMatch(git(repo, "worktree", "list"), /wt-1/);
  assert.equal(JSON.parse(readFileSync(join(runDir, "helper-1.json"), "utf8")).status, "done");
});
