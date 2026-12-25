// Which jobs a change starts (scripts/ci-job-plan.mjs), read from the real
// workflow files, so a path list that changes there is what is tested here.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PLANNED } from "./lib/planned-workflows.mjs";
import { KNOWN, SHARED, everythingReason } from "./ci-known-paths.mjs";
import { plan, scopedJobs } from "./ci-job-plan.mjs";
import { judge, parseAllow } from "./ci-required-gate.mjs";
import { lastGreen } from "./last-green.mjs";
import { jobBlock } from "./lib/workflow-jobs.mjs";
import { runScripts } from "./precheck.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FILES = ["browser", "ci", "cli", "editor-bundle", "email-worker", "gateway-contracts", "mcp", "web-budget", "workers"];
const read = (name) => readFileSync(join(ROOT, `.github/workflows/${name}.yml`), "utf8");

/** Every scoped job this change starts, as `workflow/job`, or "everything". */
function starts(files, { backstop = null, pushBackstop = backstop } = {}) {
  const jobs = [];
  let everything = false;
  for (const name of FILES) {
    const result = plan(read(name), { root: ROOT, diff: (pushDiff) => ({ files, backstop: pushDiff ? pushBackstop : backstop }) });
    everything ||= result.everything;
    for (const [job, needed] of result.jobs) if (needed) jobs.push(`${name}/${job}`);
  }
  return { everything, jobs: jobs.sort() };
}
const ALL = FILES.flatMap((name) => [...scopedJobs(read(name)).keys()].map((job) => `${name}/${job}`)).sort();

test("every scoped job in every planned workflow is read", () => {
  for (const job of ["mcp/test", "mcp/unit", "mcp/packages", "mcp/desktop", "ci/native-ios", "ci/native-android", "ci/mobile-typecheck", "ci/convex-deploy-typecheck", "ci/emulators", "workers/test", "browser/webkit_build", "browser/plugin_sandbox_scope", "web-budget/budget"]) assert.ok(ALL.includes(job), job);
  assert.equal(scopedJobs(read("mcp")).get("packages").length, 7);
  assert.throws(() => scopedJobs("jobs:\n  a:\n    steps:\n      - uses: ./.github/actions/ci-scope\n        id: scope\n"), /cannot read/);
});

test("one gateway test file starts the gateway's jobs and nothing of the app, Convex or the Workers", () => {
  // context#1819, the pull request that started 47 jobs.
  const { everything, jobs } = starts(["apps/mcp/test/metricsRoute.test.mjs"]);
  assert.equal(everything, false);
  for (const job of ["mcp/test", "mcp/unit", "gateway-contracts/contracts"]) assert.ok(jobs.includes(job), job);
  for (const job of ["ci/native-ios", "ci/native-android", "ci/mobile-typecheck", "ci/convex-deploy-typecheck", "ci/emulators", "cli/test", "mcp/packages", "editor-bundle/editor-bundle", "browser/webkit_build", "browser/plugin_sandbox_scope", "web-budget/budget"]) {
    assert.ok(!jobs.includes(job), job);
  }
});

test("a design note starts no scoped job", () => {
  assert.deepEqual(starts(["docs/decisions/testing.md"]), { everything: false, jobs: [] });
});

test("a shared path starts every job", () => {
  for (const file of ["pnpm-lock.yaml", "package.json", "tsconfig.json", "patches/x.patch", ".github/actions/ci-scope/action.yml", "scripts/ci-known-paths.mjs", "scripts/ci-required-gate.mjs"]) {
    assert.deepEqual(starts([file]), { everything: true, jobs: ALL }, file);
  }
});

test("a path no rule knows starts every job", () => {
  for (const file of ["apps/new-app/index.ts", "infra/new-worker/src/a.ts", "packages/new/package.json", "tools/x.mjs", "Dockerfile", "apps/README.md", ".github/dependabot.yml"]) {
    assert.deepEqual(starts([file]), { everything: true, jobs: ALL }, file);
  }
});

test("a mixed change starts what each part needs, and one unknown file in it starts everything", () => {
  const mixed = starts(["docs/a.md", "apps/mobile/App.tsx", "plugins/context/src/a.js"]);
  assert.equal(mixed.everything, false);
  for (const job of ["ci/native-ios", "ci/native-android", "ci/mobile-typecheck", "cli/test", "web-budget/budget"]) assert.ok(mixed.jobs.includes(job), job);
  assert.ok(!mixed.jobs.includes("ci/emulators"));
  assert.deepEqual(starts(["docs/a.md", "apps/mobile/App.tsx", "tools/x.mjs"]), { everything: true, jobs: ALL });
});

test("an unreadable list starts everything, and main does but for the browser's own diff", () => {
  assert.deepEqual(starts([], { backstop: "the base commit is unavailable" }), { everything: true, jobs: ALL });
  const main = starts([], { backstop: "push runs the main-branch backstop", pushBackstop: null });
  assert.equal(main.everything, true);
  assert.deepEqual(ALL.filter((job) => !main.jobs.includes(job)), ["browser/plugin_sandbox_scope", "browser/webkit_build"]);
});

test("a workflow file starts its own jobs", () => {
  for (const name of FILES) {
    const { jobs } = starts([`.github/workflows/${name}.yml`]);
    for (const job of scopedJobs(read(name)).keys()) assert.ok(jobs.includes(`${name}/${job}`), `${name}/${job}`);
  }
});

test("every folder of the repository is known, and every known folder exists", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
  assert.ok(tracked.length > 1000);
  const shared = new Set(SHARED);
  const unknown = tracked.filter((file) => / is not a path the checks know$/.test(everythingReason([file]) ?? ""));
  assert.deepEqual(unknown.filter((file) => file !== ".gitattributes"), [], "list the folder in ci-known-paths.mjs once its jobs watch it");
  for (const pattern of KNOWN) assert.ok(existsSync(join(ROOT, pattern.replace(/\/\*\*$/, ""))), pattern);
  assert.ok(shared.has("pnpm-lock.yaml"));
});

// The rest runs the script itself on a real repository: what git reports for a
// rename and a deletion, and what a broken event does.
function repository() {
  const dir = mkdtempSync(join(tmpdir(), "ci-plan-"));
  for (const path of ["scripts", ".github/workflows", ".github/actions"]) cpSync(join(ROOT, path), join(dir, path), { recursive: true });
  for (const parent of ["apps", "packages", "infra", "plugins"]) {
    for (const entry of readdirSync(join(ROOT, parent))) {
      if (!existsSync(join(ROOT, parent, entry, "package.json"))) continue;
      mkdirSync(join(dir, parent, entry), { recursive: true });
      cpSync(join(ROOT, parent, entry, "package.json"), join(dir, parent, entry, "package.json"));
    }
  }
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "x");
    return git("rev-parse", "HEAD");
  };
  writeFileSync(join(dir, "plugins/context/a.js"), "export const a = 1;\nexport const b = 2;\n");
  git("init", "-q");
  const base = commit();
  const run = (workflow, event, name = "pull_request") => {
    writeFileSync(join(dir, "../", `${dir.split("/").at(-1)}.json`), typeof event === "string" ? event : JSON.stringify(event));
    const result = spawnSync(process.execPath, ["scripts/ci-job-plan.mjs", `.github/workflows/${workflow}.yml`], {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: `${dir}.json` },
    });
    return { status: result.status, out: result.stdout + result.stderr };
  };
  return { dir, base, commit, run, done: () => { rmSync(dir, { recursive: true, force: true }); rmSync(`${dir}.json`, { force: true }); } };
}
const pr = (base) => ({ pull_request: { base: { sha: base }, head: { sha: "f".repeat(40) } } });

test("a file moved out of a folder, or deleted from it, starts that folder's jobs", () => {
  const repo = repository();
  try {
    mkdirSync(join(repo.dir, "docs"));
    renameSync(join(repo.dir, "plugins/context/a.js"), join(repo.dir, "docs/a.js"));
    const moved = repo.commit();
    assert.match(repo.run("cli", pr(repo.base)).out, /everything=false\nshared=(true|false)\ntest=true/);
    rmSync(join(repo.dir, "docs/a.js"));
    repo.commit();
    assert.match(repo.run("cli", pr(moved)).out, /everything=false\nshared=(true|false)\ntest=false/, "a deleted note");
    assert.match(repo.run("cli", pr(repo.base)).out, /everything=false\nshared=(true|false)\ntest=true/, "a deleted source file");
    const group = { merge_group: { base_sha: moved, head_sha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, encoding: "utf8" }).trim() } };
    assert.match(repo.run("cli", group, "merge_group").out, /everything=false\nshared=(true|false)\ntest=false/, "a merge queue commit is read against its parent");
  } finally {
    repo.done();
  }
});

test("a list that cannot be read runs everything", () => {
  const repo = repository();
  try {
    for (const [name, event] of [["no payload", "{not json"], ["no base", {}], ["a base nobody has", pr("e".repeat(40))], ["no change", pr(repo.base)]]) {
      assert.match(repo.run("cli", event).out, /everything=true\nshared=(true|false)\ntest=true/, name);
    }
    assert.match(repo.run("cli", { before: repo.base }, "push").out, /everything=true\nshared=(true|false)\ntest=true/, "a push to main");
    assert.notEqual(repo.run("no-such-workflow", pr(repo.base)).status, 0, "a plan that cannot be made fails its job");
  } finally {
    repo.done();
  }
});

/**
 * GitHub's own rule for a job's `if:`, for the few forms used here: evaluate it
 * for each result the deciding job can have. Only the word `false` from a job
 * that succeeded may leave a gate unstarted.
 */
function evaluate(expression, { result, outputs, host }) {
  const js = expression
    .replace(/always\(\)/g, "true")
    .replaceAll(`needs.${host}.result`, "result")
    .replace(new RegExp(`needs\\.${host}\\.outputs\\.([\\w-]+)`, "g"), (_, name) => `(outputs[${JSON.stringify(name)}] ?? "")`);
  return new Function("result", "outputs", `return ${js};`)(result, outputs);
}

test("a required gate is left out only when the plan succeeded and said false to every job", () => {
  for (const [file, { host, gate }] of Object.entries(PLANNED)) {
    if (!gate) continue;
    const yaml = read(file.replace(/\.yml$/, ""));
    const expression = /\n {2}required-gate:\n(?:.*\n)*? {4}if: \$\{\{ (.*) \}\}\n/.exec(yaml)[1];
    const none = Object.fromEntries(gate.map((name) => [name, "false"]));
    assert.equal(evaluate(expression, { host, result: "success", outputs: none }), false, file);
    for (const result of ["failure", "cancelled", "skipped"]) assert.equal(evaluate(expression, { host, result, outputs: none }), true, `${file} ${result}`);
    assert.equal(evaluate(expression, { host, result: "success", outputs: {} }), true, `${file}: the plan printed nothing`);
    for (const name of gate) assert.equal(evaluate(expression, { host, result: "success", outputs: { ...none, [name]: "true" } }), true, `${file} ${name}`);
  }
});

test("when the plan breaks, every gate runs and fails; it never skips and never passes", () => {
  for (const [file, { host }] of Object.entries(PLANNED)) {
    const yaml = read(file.replace(/\.yml$/, ""));
    const gate = yaml.slice(yaml.indexOf("\n  required-gate:\n"));
    const jobs = /\n {4}needs: \[([^\]]+)\]/.exec(gate)[1].split(",").map((id) => id.trim());
    const allow = parseAllow(/run: node scripts\/ci-required-gate\.mjs(.*)\n/.exec(gate)[1].trim().split(/\s+/).filter(Boolean));
    const needs = (deciding, others) => JSON.stringify(Object.fromEntries(jobs.map((job) => [job, job === host ? deciding : { result: others, outputs: {} }])));
    for (const result of ["failure", "cancelled", "skipped"]) {
      for (const others of ["success", "skipped"]) assert.equal(judge({ needsJson: needs({ result, outputs: {} }, others), draft: false, allow }).ok, false, `${file} ${result} ${others}`);
    }
    if (jobs.length > 1) assert.equal(judge({ needsJson: needs({ result: "success", outputs: {} }, "skipped"), draft: false, allow }).ok, false, `${file}: skipped with no answer`);
  }
});

test("a check that sums up other jobs passes only when they ran and passed", () => {
  const sums = { "machine-runner.yml": ["machine-runner", ["TEST_RESULT", "E2E_RESULT"]], "mcp.yml": ["units", ["RESULT"]] };
  for (const [file, [job, names]] of Object.entries(sums)) {
    const [script] = runScripts(jobBlock(read(file.replace(/\.yml$/, "")), job));
    // An answer the deciding job never gave reaches a step as an empty string.
    const says = (env) => spawnSync("bash", ["-c", script], { env: { PATH: process.env.PATH, CHANGED: "", ...env } }).status;
    const all = (result) => Object.fromEntries(names.map((name) => [name, result]));
    assert.equal(says(all("success")), 0, file);
    for (const result of ["skipped", "cancelled", "failure", ""]) {
      assert.notEqual(says(all(result)), 0, `${file} ${result}`);
      for (const name of names) assert.notEqual(says({ ...all("success"), [name]: result }), 0, `${file} ${name} ${result}`);
    }
  }
});

test("a shared or unknown path still runs the machine runner's Mac tests on main", () => {
  const shared = (files) => plan(read("machine-runner"), { root: ROOT, diff: (pushDiff) => (pushDiff ? { files, backstop: null } : { files: [], backstop: "main" }) }).shared;
  assert.equal(shared(["docs/a.md"]), false);
  assert.equal(shared(["pnpm-lock.yaml"]), true);
  assert.equal(shared(["tools/x.mjs"]), true);
});

test("on main the browser run looks at everything since it was last green, so a red commit is not hidden", () => {
  const repo = repository();
  try {
    const editor = join(repo.dir, "apps/mobile/e2e/webkit");
    mkdirSync(editor, { recursive: true });
    writeFileSync(join(editor, "pluginSandbox.spec.ts"), "x");
    const red = repo.commit();
    mkdirSync(join(repo.dir, "docs"));
    writeFileSync(join(repo.dir, "docs/a.md"), "x");
    repo.commit();
    const scope = (base) => spawnSync(process.execPath, ["scripts/ci-change-scope.mjs"], {
      cwd: repo.dir,
      encoding: "utf8",
      env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: "push", GITHUB_EVENT_PATH: `${repo.dir}.json`, CI_SCOPE_PUSH_DIFF: "true", CI_SCOPE_PATHS: "apps/mobile/e2e/webkit/pluginSandbox.spec.ts", ...(base === undefined ? {} : { CI_SCOPE_PUSH_BASE: base }) },
    }).stdout;
    writeFileSync(`${repo.dir}.json`, JSON.stringify({ before: red }));
    assert.match(scope(undefined), /affected=false/, "since the last push, the red commit is out of sight");
    assert.match(scope(repo.base), /affected=true/, "since the last green run, it is not");
    assert.match(scope(red), /affected=false/, "a green run proves it");
    assert.match(scope(""), /affected=true/, "no green run is known");
  } finally {
    repo.done();
  }
});

test("the last green run is read from GitHub, and no answer is empty", async () => {
  const env = { GITHUB_REPOSITORY: "example/app", GH_TOKEN: "fake" };
  const answer = (runs) => async (url) => {
    assert.equal(url.searchParams.get("branch"), "main");
    assert.equal(url.searchParams.get("event"), "push");
    return { ok: true, json: async () => ({ workflow_runs: runs }) };
  };
  const green = { head_sha: "a".repeat(40), head_branch: "main", event: "push", conclusion: "success" };
  assert.equal(await lastGreen(env, "browser.yml", answer([{ ...green, head_sha: "b".repeat(40), conclusion: "failure" }, green])), green.head_sha);
  assert.equal(await lastGreen(env, "browser.yml", answer([])), "");
  await assert.rejects(lastGreen(env, "browser.yml", async () => ({ ok: false, status: 403 })), /403/);
});

test("every required check is a job's own name, so a skipped one still reports", () => {
  // Read from main's branch protection on 2026-12-24. `ci / Test Summary` is
  // the reusable workflow's, which ci.yml always calls.
  const required = [
    "CLI dependencies stay reviewed", "Detect machine runner changes", "Does this touch the plugin sandbox?", "Editor in WebKit",
    "Fast repository guards", "Gateway contracts", "Machine runner", "Plugin sandbox in WebKit", "Source stays diffable", "Test Desktop",
    "Test Desktop Bridge", "Test Email Worker", "Test Gateway", "Test Gateway units", "Test Session Hook", "Test Workers", "Test package cores",
    "The Convex deploy typecheck passes", "The app typechecks", "The committed editor and map bundles are what their sources build",
    "The native bundle still builds (android)", "The native bundle still builds (ios)", "required gate (browser)", "required gate (ci)",
    "required gate (cli)", "required gate (editor-bundle)", "required gate (email-worker)", "required gate (gateway-contracts)",
    "required gate (machine-runner)", "required gate (mcp)", "required gate (workers)",
  ];
  assert.equal(required.length, 31);
  const names = new Set([...FILES, "fast-guards", "machine-runner"].flatMap((name) => [...read(name).matchAll(/^ {4}name: (.+)$/gm)].map((match) => match[1])));
  for (const name of required) assert.ok(names.has(name), name);
});
