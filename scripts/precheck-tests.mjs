#!/usr/bin/env node
/**
 * The test files a branch's change reaches, run by `pnpm check`
 * (scripts/precheck.mjs), so a red suite shows before the push and not after
 * CI has been waited on.
 *
 * Three suites, each selected by its own rule and run only when a changed file
 * can reach it. Nothing here runs a full suite but the
 * gateway's short integration file; a suite whose tests a change
 * does not reach is skipped, and the whole run is quick when nothing reaches any.
 *
 *  - gateway (apps/mcp): one import graph built from `test/unit.list`, read
 *    with the same import rules as scripts/import-reach.mjs. A test is reached
 *    when a changed file is in its import closure; the distance is the number
 *    of import hops, and the nearest tests run first. Any change under
 *    `test/` also runs the source guards (`GATEWAY_GUARD`), and any change the
 *    workspace object is built from, the row counts (`GATEWAY_ROWS`).
 *  - mobile (apps/mobile): the change must touch a path in the mobile change
 *    list in .github/change-filters.yml; then jest asks which tests relate to the changed
 *    source files. A change to a file a committed bundle is built from also
 *    runs that bundle's own test, which reads its sources by path
 *    (`BUNDLE_TESTS`), whatever the filter or the cap says, and a change to
 *    the app's own source runs every test that scans it by path (`scanTests`).
 *  - convex (apps/convex): the same for the convex list, then
 *    `vitest list --changed` for the tests that import a changed module,
 *    plus the structure tests that read function modules by path
 *    (`CONVEX_STRUCTURE_TESTS`) whenever a function module changed.
 *
 * Caps: a change that reaches more tests than a suite's cap runs the nearest
 * ones here and leaves the rest to the full checks. The caps keep the time
 * bounded: this is also the one check a pull request waits for (merge-check.yml),
 * and full-checks.yml runs every suite whole on main before a deploy.
 *
 * Changed files are the working tree against the merge-base (which includes
 * uncommitted edits) plus untracked files, so a test is selected before its
 * change is committed.
 *
 * The selection cannot see every dependency. A test that reads a fixture by
 * path, or a file loaded by computed path, is not linked to that fixture here;
 * CI, which runs every selected test and the rest of its suite, still catches
 * such a change.
 *
 *   node scripts/precheck-tests.mjs [--root <dir>] [--base <sha>] [--dry-run] [--quick-until <time>]
 *
 * `--quick-until` is for the quick check (scripts/quick-check.mjs): fewer tests, no whole suite, and what is still
 * running at that time (milliseconds, as Date.now() gives) is stopped and left to GitHub.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CHANGE_FILTERS, changeFilter, matches, workspacePaths } from "./check-ci-path-gates.mjs";
import { appPackages, importsOf } from "./import-reach.mjs";
import { fullRunReason, onBotMachine } from "./bot-machine.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const GATEWAY = "apps/mcp";
const GATEWAY_SUITE = "apps/mcp/test/test.mjs";
/**
 * Fails when a `node:test` file is missing from `test/unit.list`. It finds the files by reading the folder, so no
 * import links it to a new one, and the new one, being unlisted, isn't selected either: context#2021 passed its check
 * that way, and main was red, with every deploy held, until the line was added.
 */
const GATEWAY_GUARD = "apps/mcp/test/gatewaySourceGuards.test.mjs";
/**
 * Count the rows each common request reads in a workspace the size of a busy real one, and what each thing the Projects app
 * does reads and writes. They bundle the workspace object from a string, so no import links them to a change either: any
 * change the object is built from runs both (about 4 and 6 seconds).
 */
const PROJECT_COSTS = "apps/mcp/test/projectCosts.workerd.test.mjs";
const GATEWAY_ROWS = ["apps/mcp/test/requestRows.workerd.test.mjs", PROJECT_COSTS];
/** Projects' own queries run in the app, not the object, so a change there reaches its costs by folder, and the gateway's
 * integration suite too. */
const COSTS_FOLDERS = /^packages\/(?:projects|sdk)\/.*\.js$/;
const WORKSPACE_OBJECT = "apps/mcp/src/workspaceStore.js";
const MOBILE = "apps/mobile";
const CONVEX = "apps/convex";
const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

/**
 * Most tests a suite runs here (measured 2026-11-27 on four cores: 200 gateway unit files took 121 s, so the
 * gateway cap is 100), after the branch's own changed tests (which
 * always run and are not counted). Each cap bounds the local wall time a
 * precheck can take. A change that reaches more tests than a cap usually
 * touches a widely shared module, so the nearest tests run here and the rest
 * are left to CI, which runs the full suites and proves them there.
 */
export const CAPS = { gateway: 100, mobile: 150, convex: 60 };
/** The same for the quick check a bot's box runs (scripts/quick-check.mjs), which also stops at its time limit. */
export const QUICK_CAPS = { gateway: 50, mobile: 8, convex: 8 };

/**
 * The caps on a bot's machine, which is billed by the processor second (SUPA-403). 14 of the 30 changes merged before
 * 2026-12-25 reached at least 100 gateway files, so the cap above is what nearly every gateway change ran. The
 * branch's own changed tests still always run, then the ten nearest; the merge check on GitHub keeps the caps above.
 */
export const BOT_CAPS = { gateway: 10, mobile: 10, convex: 10 };

/** The caps for this machine: a person's computer, and a bot that gave a reason for a full run, keep the larger ones. */
export function capsFor(env = process.env, bot = onBotMachine(env)) {
  return bot && !fullRunReason(env) ? BOT_CAPS : CAPS;
}

const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const compare = (a, b) => (a === b ? 0 : a < b ? -1 : 1);

/** Repository files that differ from `base` (the working tree, so uncommitted edits count), plus untracked files. */
export function changedFiles(root, base) {
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 })
      .split("\n")
      .filter(Boolean);
  // `--no-renames`: a rename is a delete and an add, so both paths are listed.
  const edited = git("diff", "--name-only", "--no-renames", base);
  const untracked = git("ls-files", "--others", "--exclude-standard");
  return [...new Set([...edited, ...untracked])].sort(byPath);
}

/** The gateway's two unit test lists as repository paths, in the order `test/run.mjs` runs them. */
function gatewayTests(root) {
  const lists = ["unit.earlier.list", "unit.list"].map((name) => join(root, GATEWAY, "test", name)).filter((path) => path.endsWith("/unit.list") || existsSync(path));
  const listed = lists.flatMap((path) => readFileSync(path, "utf8").split("\n")).map((line) => line.trim()).filter(Boolean);
  return [...new Set(listed)].map((file) => `${GATEWAY}/${file}`);
}

/**
 * The gateway's import graph, built once. `importers` maps a node (a
 * repository file, or a workspace package claimed whole as its `dir/**`
 * pattern) to the files that import it. Every unit test is walked forward
 * once, so each file is read once however many tests share it.
 */
export function gatewayGraph(root) {
  const tests = gatewayTests(root);
  const appsByName = appPackages(root);
  const direct = new Map();
  const pending = [...tests];
  while (pending.length > 0) {
    const file = pending.pop();
    if (direct.has(file) || !existsSync(join(root, file))) continue;
    const imports = importsOf(file, root, appsByName);
    const patterns = new Set();
    for (const name of imports.packages) {
      try {
        for (const pattern of workspacePaths([name], root)) patterns.add(pattern);
      } catch {
        // A published package that is not a workspace member: nothing of ours to depend on.
      }
    }
    direct.set(file, { files: imports.files, patterns: [...patterns] });
    pending.push(...imports.files);
  }

  const importers = new Map();
  const add = (node, file) => {
    if (!importers.has(node)) importers.set(node, new Set());
    importers.get(node).add(file);
  };
  for (const [file, { files, patterns }] of direct) {
    for (const dep of files) add(dep, file);
    for (const pattern of patterns) add(pattern, file);
  }
  return { tests, importers };
}

/**
 * Walks the graph backwards from every changed file (and every package a
 * changed file sits in) and reports the unit tests that reach one. A changed
 * test is at distance 0; an importer one hop further, and so on. A change under
 * `apps/mcp/test/` puts the source guards at distance 0 too, so no cap drops them.
 */
export function selectGateway({ root, changed, graph = gatewayGraph(root) }) {
  const distance = new Map();
  const queue = [];
  const seed = (node) => {
    if (distance.has(node)) return;
    distance.set(node, 0);
    queue.push(node);
  };
  const packageNodes = [...graph.importers.keys()].filter((node) => node.endsWith("/**"));
  for (const file of changed) {
    seed(file);
    for (const node of packageNodes) if (matches(file, node)) seed(node);
  }
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    for (const importer of graph.importers.get(node) ?? []) {
      if (distance.has(importer)) continue;
      distance.set(importer, distance.get(node) + 1);
      queue.push(importer);
    }
  }
  const guarded = changed.some((file) => file.startsWith(`${GATEWAY}/test/`));
  if (guarded) distance.set(GATEWAY_GUARD, 0);
  if (distance.has(WORKSPACE_OBJECT)) for (const rows of GATEWAY_ROWS) distance.set(rows, 0);
  if (changed.some((file) => COSTS_FOLDERS.test(file))) distance.set(PROJECT_COSTS, 0);
  // Added whether or not unit.list names it: if it is ever dropped from the list, the runner refuses it by name.
  const tests = [...new Set([...graph.tests, ...(guarded ? [GATEWAY_GUARD] : [])])]
    .filter((file) => distance.has(file) && existsSync(join(root, file)))
    .map((file) => ({ file, distance: distance.get(file) }))
    .sort((a, b) => a.distance - b.distance || byPath(a.file, b.file));
  return { tests, total: graph.tests.length };
}

/**
 * Does the change touch the gateway or anything it is built from? Then its
 * integration suite (test/test.mjs, where most of the privacy and tenant
 * isolation checks are) runs whole: it is one file of about ten seconds, and
 * it is the one no merge should skip.
 */
export function reachesGatewaySuite(root, changed) {
  const watched = [...workspacePaths(["@context/mcp"], root), "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc", "patches/**"];
  // The gateway imports an app's rules by path, so the workspace's dependencies don't name them.
  return changed.filter((file) => COSTS_FOLDERS.test(file) || watched.some((pattern) => matches(file, pattern)));
}

/** Does any changed file fall under this suite's list in .github/change-filters.yml? */
export function reachesSuite(root, suite, changed) {
  const yamlPath = join(root, CHANGE_FILTERS);
  if (!existsSync(yamlPath)) throw new Error(`${CHANGE_FILTERS} is missing, so the ${suite} change filter cannot be read`);
  const filter = changeFilter(readFileSync(yamlPath, "utf8"), suite);
  return changed.filter((file) => [...filter].some((pattern) => matches(file, pattern)));
}

/**
 * Whether a bot's machine skips the app typecheck (SUPA-403): only when no changed file is on the `mobile` list, so
 * nothing the app reads changed. The merge check typechecks every pull request anyway. A cold typecheck is 122
 * processor seconds (measured 2026-12-24), and a bot's new worktree is always cold.
 */
export function skipsTypecheck(changed, { bot = onBotMachine() && !fullRunReason() } = {}) {
  return bot && reachesSuite(ROOT, "mobile", changed).length === 0;
}

const isFile = (path) => existsSync(path) && statSync(path).isFile();

/** Repository-relative path of a file a test tool printed, absolute or relative to `cwd`. */
const toRepo = (root, cwd, printed) => relative(root, isAbsolute(printed) ? printed : join(cwd, printed)).replaceAll("\\", "/");

/**
 * The committed bundles and the test that says when one is stale. Each test hashes the files its bundle was built
 * from, by path, so jest never links it to them: context#1986 changed `paths.ts`, its checks passed, and main was red,
 * with every deploy held, until the editor's bundle was rebuilt (context#2018).
 */
export const BUNDLE_TESTS = [
  { bundle: `${MOBILE}/features/console/files/webview/bundle.generated.ts`, test: `${MOBILE}/__tests__/editorBundle.test.ts` },
  { bundle: `${MOBILE}/features/console/map/live/webview/bundle.generated.ts`, test: `${MOBILE}/__tests__/mapBundle.test.ts` },
];

/** The files a generated bundle says it was built from: the keys of its `BUNDLE_SOURCES`. */
export function bundleSources(text) {
  const block = /export const BUNDLE_SOURCES[^=]*= \{\n([\s\S]*?)\n\};/.exec(text);
  const files = block === null ? [] : [...block[1].matchAll(/^\s*"([^"]+)":/gm)].map((match) => match[1]);
  // An empty list would pick no test and say nothing, which is the fault this exists to stop.
  if (files.length === 0) throw new Error("a generated bundle has no readable BUNDLE_SOURCES list");
  return files;
}

/** The bundle tests a change to one of their sources reaches. */
export function bundleTests(root, changed) {
  const touched = new Set(changed);
  return BUNDLE_TESTS.filter(({ bundle, test }) => {
    if (!isFile(join(root, bundle)) || !isFile(join(root, test))) return false;
    return bundleSources(readFileSync(join(root, bundle), "utf8")).some((file) => touched.has(file));
  }).map(({ test }) => test);
}

/**
 * Does this test file list the app's folders itself? Such a test (the palette's, say) reads every file it finds by
 * path, so jest never links it to a change: context#2007 named a colour in a new page, its checks passed, and main was
 * red until context#2031. Told by what the file does, so a new one is covered the day it is written.
 */
export const listsFolders = (text) =>
  /\breaddir(Sync)?\b|\bopendir(Sync)?\b|\bglob(Sync)?\(|\bls-files\b/.test(text) ||
  // The framework's guardrails list the app's folders inside the package (supa-framework.test.js).
  /(\brequire\(|\bfrom\s)\s*["'`]@supa-media\/testing["'`/]/.test(text);
export const scansApp = (text) => listsFolders(text) && /["'`/](features|app)["'`/]/.test(text);

/** The app's own source: what its screens and routes are made of, an app package's screens included. A deleted file counts. */
const APP_SOURCE = new RegExp(`^(${MOBILE}/(features|app)|packages/[^/]+/screens)/.*\\.(ts|tsx|js|jsx|mjs|cjs)$`);

/** Every file under the mobile tests' folder, as repository paths. */
export function mobileTestFiles(root) {
  const folder = join(root, MOBILE, "__tests__");
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((file) => `${MOBILE}/__tests__/${file.replaceAll("\\", "/")}`)
    .filter((file) => SOURCE.test(file) && isFile(join(root, file)));
}

/** The tests that scan the whole app, when the app's source changed; none otherwise. */
export function scanTests(root, changed) {
  if (!changed.some((file) => APP_SOURCE.test(file))) return [];
  return mobileTestFiles(root)
    .filter((file) => /\.test\.[a-z]+$/.test(file) && scansApp(readFileSync(join(root, file), "utf8")))
    .sort(byPath);
}

/**
 * The mobile tests related to the branch's changed source files, through jest's
 * own dependency walk. Only a change that touches the mobile filter's paths
 * asks jest at all; the answer is repository-relative test paths.
 */
export function selectMobile({ root, changed }) {
  if (!existsSync(join(root, MOBILE))) return { tests: [], skipped: `${MOBILE} is not in this checkout` };
  // Asked first: a bundle has sources outside the mobile filter's paths, and a deleted file is a change too.
  const always = [...new Set([...bundleTests(root, changed), ...scanTests(root, changed)])].sort(byPath);
  const only = (skipped) => (always.length > 0 ? { tests: always, always } : { tests: [], skipped });
  if (reachesSuite(root, "mobile", changed).length === 0) return only("no changed file reaches it");
  const sources = changed.filter((file) => SOURCE.test(file) && isFile(join(root, file)));
  if (sources.length === 0) return only("only non-source files it reads changed");
  const result = spawnSync("pnpm", ["exec", "jest", "--listTests", "--findRelatedTests", ...sources.map((file) => join(root, file))], {
    cwd: join(root, MOBILE),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0) throw new Error(`jest could not list the related tests: ${(result.stderr || "").trim() || `exit ${result.status}`}`);
  const tests = result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => SOURCE.test(line))
    .map((line) => toRepo(root, join(root, MOBILE), line))
    .filter((file) => isFile(join(root, file)));
  return { tests: [...new Set([...tests, ...always])].sort(byPath), always };
}

/**
 * Jest's paths for the mobile tests, from apps/mobile: a path is made relative, never cut by the folder's length, so a
 * test outside the folder would still resolve.
 */
export function mobileTestArgs(files) {
  return files.map((file) => relative(MOBILE, file).replaceAll("\\", "/"));
}

/**
 * The Convex structure tests that read every Convex source file by path, not by
 * import, so `vitest list --changed` never links them to a change. The
 * credential reachability guard is one: context#43 added a function that
 * opens a decrypted binding, precheck passed, and main went red until #45
 * listed it in `DECRYPT_CAPABLE_FUNCTIONS`. Any change to a file it reads now
 * runs it here.
 */
export const CONVEX_STRUCTURE_TESTS = [`${CONVEX}/__tests__/structure/reachability.test.ts`];

/**
 * What those tests read, from `apps/convex`: the list `RAW_SOURCES` globs in `__tests__/structure/fixtures.helpers.ts`,
 * `http.ts`, `auth.ts`, `crons.ts` and `schema.ts` included. `precheck-tests.test.mjs` fails when the two differ.
 */
export const CONVEX_STRUCTURE_READS = ["**/*.ts", "!__tests__/**", "!node_modules/**", "!*.config.ts", "!*.setup.ts"];

/** The structure tests a change to a Convex source file reaches. */
export function convexStructureTests(changed) {
  const globbed = (file, glob) => {
    const source = glob.replace(/\./g, "\\.").replace(/\*\*\/|\*\*|\*/g, (star) => ({ "**/": "(?:.*/)?", "**": ".*" })[star] ?? "[^/]*");
    return new RegExp(`^${CONVEX}/${source}$`).test(file);
  };
  const reads = (file) => CONVEX_STRUCTURE_READS.every((glob) => (glob.startsWith("!") ? !globbed(file, glob.slice(1)) : globbed(file, glob)));
  return changed.some(reads) ? CONVEX_STRUCTURE_TESTS : [];
}

/**
 * The Convex tests that import a changed module, through vitest's module graph
 * (`vitest list --changed`, which compares against the merge-base).
 */
export function selectConvex({ root, base, changed }) {
  if (!existsSync(join(root, CONVEX))) return { tests: [], skipped: `${CONVEX} is not in this checkout` };
  if (reachesSuite(root, "convex", changed).length === 0) return { tests: [], skipped: "no changed file reaches it" };
  const result = spawnSync("pnpm", ["exec", "vitest", "list", "--changed", base, "--filesOnly"], {
    cwd: join(root, CONVEX),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0) throw new Error(`vitest could not list the changed tests: ${(result.stderr || "").trim() || `exit ${result.status}`}`);
  // A Convex change that reaches no test lists nothing, which is a real answer and not a failure.
  const tests = result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /\.test\.ts$/.test(line))
    // Vitest names the project first: "[shared] __tests__/x.test.ts".
    .map((line) => toRepo(root, join(root, CONVEX), line.replace(/^\[\w+\]\s+/, "")))
    .filter((file) => file.startsWith(`${CONVEX}/`) && isFile(join(root, file)));
  // vitest reads git's tracked changes, so a test file not yet added would be missed: the branch's own test files always count.
  const own = changed.filter((file) => file.startsWith(`${CONVEX}/`) && /\.test\.ts$/.test(file) && isFile(join(root, file)));
  const structure = convexStructureTests(changed).filter((file) => isFile(join(root, file)));
  return { tests: [...new Set([...tests, ...own, ...structure])].sort(byPath) };
}

const tokens = (text) =>
  text
    .split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/)
    .map((token) => token.toLowerCase())
    .filter((token) => token.length >= 3);

/** How alike a test is to the branch's changes: shared name words, then shared leading folders. */
function similarity(file, changed) {
  const name = new Set(tokens(basename(file).replace(/\.[^.]+$/, "").replace(/\.test$/, "")));
  const dirs = file.split("/").slice(0, -1);
  let nameScore = 0;
  let dirScore = 0;
  for (const other of changed) {
    const sharedWords = new Set(tokens(other).filter((token) => name.has(token)));
    nameScore = Math.max(nameScore, sharedWords.size);
    const otherDirs = other.split("/").slice(0, -1);
    let common = 0;
    while (common < dirs.length && common < otherDirs.length && dirs[common] === otherDirs[common]) common++;
    dirScore = Math.max(dirScore, common);
  }
  return { nameScore, dirScore };
}

/**
 * Which tests run under a cap. A test the branch itself changed or added always
 * runs and is not counted against the cap, and so does a structure test its
 * change reaches: nothing links one to a change, so it would rank last. The rest are ordered nearest first:
 * import distance where known (unknown ranks last), then the most shared name
 * words with a changed file, then the most shared leading folders, then path.
 * `tests` are repository paths or `{ file, distance }`; `left` counts the
 * reached tests not run.
 */
export function rankAndCap(tests, changed, cap, always = []) {
  const best = new Map();
  for (const test of tests) {
    const { file, distance } = typeof test === "string" ? { file: test, distance: undefined } : test;
    const known = distance ?? Infinity;
    if (!best.has(file) || known < best.get(file)) best.set(file, known);
  }
  const unranked = new Set([...changed, ...always, ...convexStructureTests(changed)]);
  const own = [...best.keys()].filter((file) => unranked.has(file));
  const rest = [...best.keys()]
    .filter((file) => !unranked.has(file))
    .map((file) => ({ file, distance: best.get(file), ...similarity(file, changed) }))
    .sort(
      (a, b) =>
        compare(a.distance, b.distance) ||
        b.nameScore - a.nameScore ||
        b.dirScore - a.dirScore ||
        byPath(a.file, b.file),
    );
  const kept = rest.slice(0, cap).map((test) => test.file);
  return { run: [...own, ...kept].sort(byPath), left: rest.length - kept.length };
}

/**
 * The Convex tests that name a changed module themselves, by its import path or its `api.functions...` name. For the
 * quick check: vitest's module graph takes 40 seconds to say almost every test, since `convex-test` loads everything.
 */
export function convexNaming(root, changed) {
  const names = changed
    .filter((file) => SOURCE.test(file) && !/\.test\.ts$/.test(file))
    .map((file) => file.replace(SOURCE, "").replace(/\.d$/, ""))
    .flatMap((file) => (file.startsWith(`${CONVEX}/functions/`) ? [file.slice(CONVEX.length + 1), file.slice(CONVEX.length + 1).replaceAll("/", ".")] : [`/${file.split("/").slice(-2).join("/")}`]));
  const folder = join(root, CONVEX, "__tests__");
  if (!existsSync(folder)) return [];
  const named = (text) => names.some((name) => ['"', ".", "\n", ";", ",", ")", " "].some((end) => text.includes(name + end)));
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.test\.ts$/.test(file))
    .map((file) => `${CONVEX}/__tests__/${file.replaceAll("\\", "/")}`)
    .filter((file) => changed.includes(file) || named(readFileSync(join(root, file), "utf8")))
    .concat(convexStructureTests(changed).filter((file) => isFile(join(root, file))));
}

/** The base to diff against: BASE_SHA when precheck set it, else the merge-base with origin/main, else main. */
function defaultBase(root) {
  if (process.env.BASE_SHA) return process.env.BASE_SHA;
  try {
    return execFileSync("git", ["merge-base", "HEAD", "origin/main"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "main";
  }
}

/** What a runner prints for a failed test: Jest's and Vitest's "FAIL", Node's "not ok" and "✖". */
const FAILED_LINE = /^\s*(?:FAIL\s|not ok\s|✖ (?!failing tests))/m;
const COLOUR = /\u001b\[[0-9;]*m/g;
/** The exit code of a runner stopped at the time limit with no failed test printed. */
const OUT_OF_TIME = -1;

/** Starts a runner and stops it, with everything it started, at `until`. A failure printed before then still counts. */
function runUntil(command, args, cwd, until) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let printed = "";
    let stopped = false;
    for (const [stream, target] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      stream.on("data", (chunk) => {
        printed += chunk;
        target.write(chunk);
      });
    }
    const timer = setTimeout(() => {
      stopped = true;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // It ended by itself a moment ago.
      }
    }, Math.max(0, until - Date.now()));
    child.on("error", () => resolve(1));
    child.on("close", (code) => {
      clearTimeout(timer);
      if (!stopped) resolve(code ?? 1);
      else resolve(FAILED_LINE.test(printed.replace(COLOUR, "")) ? 1 : OUT_OF_TIME);
    });
  });
}

/** Starts a runner with its output inherited; resolves to its exit code. */
function runInherit(command, args, cwd) {
  return new Promise((resolve) => {
    // A precheck started under `node --test` would hand its context to the gateway's own `node --test`, which then
    // runs no file and exits 0: a red test would pass. The runners start as they would from a shell.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(command, args, { cwd, env, stdio: "inherit" });
    child.on("error", () => resolve(1));
    child.on("close", (code) => resolve(code ?? 1));
  });
}

/**
 * Runs the suites one after another (each runner already uses every
 * core, and precheck runs this beside its typecheck). Prints one line per suite
 * saying what it reached and ran, and returns 1 when a suite that ran failed or
 * could not select its tests, else 0.
 */
export async function main({ root = ROOT, base, dryRun = false, quickUntil, log = (line) => console.log(line) } = {}) {
  const quick = quickUntil !== undefined;
  const caps = quick ? QUICK_CAPS : capsFor();
  const start = quick ? (command, args, cwd) => runUntil(command, args, cwd, quickUntil) : runInherit;
  const diffBase = base ?? defaultBase(root);
  const changed = changedFiles(root, diffBase);
  const failed = [];

  const report = (name, { reached, total, run, left, skipped, distances = new Map() }) => {
    if (skipped) {
      log(`precheck tests: ${name} — skipped: ${skipped}`);
      return false;
    }
    const of = total === undefined ? `${reached.length} test files reached` : `${reached.length} of ${total} test files reached`;
    const more = left > 0 ? `, ${left} more reached are left to ${quick ? "GitHub" : "the full checks"}` : "";
    log(`precheck tests: ${name} — ${of}, running ${run.length}${more}`);
    if (dryRun) {
      for (const file of run) {
        const hops = distances.get(file);
        log(hops === undefined ? `  ${file}` : `  ${file}  (${hops} import ${hops === 1 ? "hop" : "hops"})`);
      }
    }
    return true;
  };

  const suites = [
    {
      name: "gateway integration",
      whole: true,
      select() {
        if (!existsSync(join(root, GATEWAY_SUITE))) return { skipped: `${GATEWAY_SUITE} is not in this checkout` };
        return { reached: reachesGatewaySuite(root, changed) };
      },
      runner: () => start(process.execPath, ["test/run.mjs", "integration"], join(root, GATEWAY)),
    },
    {
      name: "gateway",
      cap: caps.gateway,
      select() {
        if (!existsSync(join(root, GATEWAY))) return { skipped: `${GATEWAY} is not in this checkout` };
        const { tests, total } = selectGateway({ root, changed });
        if (tests.length === 0) return { skipped: "no changed file reaches it" };
        return { reached: tests, total };
      },
      runner: (files) => start(process.execPath, ["test/run.mjs", "unit", "--only", ...files.map((file) => file.slice(GATEWAY.length + 1))], join(root, GATEWAY)),
    },
    {
      name: "mobile",
      cap: caps.mobile,
      select() {
        const { tests, always, skipped } = selectMobile({ root, changed });
        return skipped ? { skipped } : { reached: tests, always };
      },
      runner: (files) => start("pnpm", ["exec", "jest", "--runTestsByPath", ...mobileTestArgs(files)], join(root, MOBILE)),
    },
    {
      name: "convex",
      cap: caps.convex,
      select() {
        if (quick) return { reached: convexNaming(root, changed) };
        const { tests, skipped } = selectConvex({ root, base: diffBase, changed });
        return skipped ? { skipped } : { reached: tests };
      },
      runner: (files) =>
        start("pnpm", ["exec", "vitest", "run", ...files.map((file) => file.slice(CONVEX.length + 1)), "--passWithNoTests"], join(root, CONVEX)),
    },
  ];

  const timed = async (suite, files) => {
    const started = Date.now();
    const code = await suite.runner(files);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (code === OUT_OF_TIME) {
      log(`precheck tests: ${suite.name} — stopped at the time limit after ${seconds}s with no failure so far. GitHub runs the rest`);
      return true;
    }
    log(`precheck tests: ${suite.name} ${code === 0 ? "passed" : "failed"} in ${seconds}s`);
    return code === 0;
  };

  for (const suite of suites) {
    if (quick && suite.whole) continue;
    if (quick && Date.now() >= quickUntil) {
      log(`precheck tests: ${suite.name} — not started, out of time. GitHub runs it`);
      continue;
    }
    let picked;
    try {
      picked = suite.select();
    } catch (error) {
      log(`precheck tests: ${suite.name} — could not select its tests: ${error instanceof Error ? error.message : error}`);
      failed.push(suite.name);
      continue;
    }
    // A suite whose filter matched but whose reach found no test file has nothing to run. Passing it to the
    // runner would be an empty file list, and both jest and vitest read that as "every test in the suite".
    if (picked.skipped || picked.reached.length === 0) {
      report(suite.name, { skipped: picked.skipped ?? "no changed file reaches it" });
      continue;
    }
    if (suite.whole) {
      log(`precheck tests: ${suite.name} — ${picked.reached.length} changed file(s) reach it, running it whole`);
      if (!dryRun && !(await timed(suite, []))) failed.push(suite.name);
      continue;
    }
    // The reached list is what the reach rules returned; the cap decides what runs here.
    const { run, left } = rankAndCap(picked.reached, changed, suite.cap, quick ? [] : picked.always);
    const distances = new Map(picked.reached.filter((test) => typeof test !== "string").map((test) => [test.file, test.distance]));
    const shown = report(suite.name, { reached: picked.reached, total: picked.total, run, left, distances });
    if (!shown || dryRun) continue;
    // Against a time limit, the branch's own tests go first; a runner given both would order them its own way.
    const own = quick ? run.filter((file) => changed.includes(file)) : [];
    const batches = [own, run.filter((file) => !own.includes(file))].filter((files) => files.length > 0);
    for (const files of batches) {
      if (await timed(suite, files)) continue;
      failed.push(suite.name);
      break;
    }
  }

  if (failed.length) {
    log(`precheck tests: ${failed.join(", ")} failed.`);
    return 1;
  }
  return 0;
}

function parseArgs(argv) {
  const options = { root: ROOT, base: undefined, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--quick-until") {
      options.quickUntil = Number(argv[++i]);
      if (!Number.isFinite(options.quickUntil)) throw new Error("--quick-until takes a time in milliseconds");
    }
    else if (arg === "--root" || arg === "--base") {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} takes a value`);
      if (arg === "--root") options.root = resolve(value);
      else options.base = value;
    } else throw new Error(`unknown argument ${JSON.stringify(arg)}; usage: [--root <dir>] [--base <sha>] [--dry-run]`);
  }
  if (!existsSync(options.root)) throw new Error(`--root ${options.root} does not exist`);
  return options;
}

// Node realpaths `argv[1]` for a symlinked launch, so compare realpaths, not strings.
export function isDirectRun(moduleUrl, argvPath) {
  if (!argvPath) return false;
  try {
    return fileURLToPath(moduleUrl) === realpathSync(argvPath);
  } catch {
    return false;
  }
}

if (isDirectRun(import.meta.url, process.argv[1])) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }
  main(options).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`precheck tests: ${error instanceof Error ? error.message : error}`);
      process.exitCode = 1;
    },
  );
}
