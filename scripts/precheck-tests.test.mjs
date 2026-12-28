#!/usr/bin/env node
/**
 * `node --test scripts/precheck-tests.test.mjs`: proves the reach-based test
 * selection in scripts/precheck-tests.mjs on a throwaway git repository.
 *
 * The fixture has the real gateway test runner (`apps/mcp/test/run.mjs` and its
 * TypeScript hooks) and two unit tests: one imports `src/value.js`, the other
 * imports `src/other.js`. It has no `apps/mobile` or `apps/convex`, so those
 * suites skip before any change filter is read (selectMobile and selectConvex
 * check the directory first). Each case builds its own repository and removes
 * it, so the cases cannot see each other's edits.
 *
 * The sabotage proof is the "break" case: a change to `value.js` must fail
 * the one test that reaches it, and the output must not name the other.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONVEX_TYPECHECK, needsConvexTypecheck } from "./precheck-convex.mjs";
import { BUNDLE_TESTS, CONVEX_STRUCTURE_TESTS, bundleSources, bundleTests, QUICK_CAPS, changedFiles, convexNaming, convexStructureTests, gatewayGraph, listsFolders, mobileTestArgs, mobileTestFiles, rankAndCap, reachesGatewaySuite, scanTests, scansApp, selectGateway } from "./precheck-tests.mjs";
import { ownErrors } from "./quick-check.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO, "scripts/precheck-tests.mjs");
const RUNNER_FILES = ["run.mjs", "tsRegister.mjs", "tsHook.mjs", "wasmHook.mjs"];

// Git inside the fixture must not inherit the hook or worktree the outer run was started in.
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
// Under `node --test`, NODE_TEST_CONTEXT is set, and a `node --test` started beneath it skips every file and
// exits 0 without running one. It is passed on here on purpose: precheck-tests.mjs must clear it for its runners,
// and the break case fails if it does not.
const childEnv = gitEnv;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const write = (root, file, text) => {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const REACHED_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { value } from "../src/value.js";

test("reached: value is 1", () => assert.equal(value, 1));
`;

const OTHER_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { other } from "../src/other.js";

test("other: value is other", () => assert.equal(other, "other"));
`;

/**
 * A repository on one commit: the gateway runner, two unit tests and the two
 * sources they import. Returns the root and the base commit to diff against.
 */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "precheck-tests-"));
  git(root, "init", "-q");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "commit.gpgsign", "false");
  for (const file of RUNNER_FILES) {
    mkdirSync(join(root, "apps/mcp/test"), { recursive: true });
    copyFileSync(join(REPO, "apps/mcp/test", file), join(root, "apps/mcp/test", file));
  }
  // run.mjs loads it for its number of test workers.
  mkdirSync(join(root, "scripts"), { recursive: true });
  copyFileSync(join(REPO, "scripts/test-workers.cjs"), join(root, "scripts/test-workers.cjs"));
  write(root, "apps/mcp/test/unit.list", "test/reached.test.mjs\ntest/other.test.mjs\n");
  write(root, "apps/mcp/test/reached.test.mjs", REACHED_TEST);
  write(root, "apps/mcp/test/other.test.mjs", OTHER_TEST);
  write(root, "apps/mcp/src/value.js", "export const value = 1;\n");
  write(root, "apps/mcp/src/other.js", 'export const other = "other";\n');
  write(root, "docs/notes.md", "# Notes\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return { root, base: git(root, "rev-parse", "HEAD") };
}

/** Runs the selector CLI against a fixture, the way precheck runs it. */
function precheck(root, base, ...extra) {
  return spawnSync(process.execPath, [SCRIPT, "--root", root, "--base", base, ...extra], {
    encoding: "utf8",
    env: { ...childEnv, BASE_SHA: "" },
    timeout: 120_000,
  });
}

/** Runs one case against a fresh fixture and removes the fixture whatever happens. */
function withFixture(body) {
  const { root, base } = fixture();
  try {
    return body(root, base);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("a change that breaks the test it reaches fails, and only that test runs", () =>
  withFixture((root, base) => {
    write(root, "apps/mcp/src/value.js", "export const value = 2;\n");
    const result = precheck(root, base);
    const output = result.stdout + result.stderr;
    assert.notEqual(result.status, 0, output);
    assert.match(output, /reached\.test\.mjs/);
    assert.doesNotMatch(output, /other\.test\.mjs/);
    assert.match(output, /precheck tests: gateway — 1 of 2 test files reached, running 1/);
    assert.match(output, /(?:# |ℹ )fail 1\b/);
  }));

test("a compatible change to a reached source passes, and runs one gateway file", () =>
  withFixture((root, base) => {
    write(root, "apps/mcp/src/value.js", "export const value = 1 + 0;\n");
    const result = precheck(root, base);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 0, output);
    assert.match(output, /precheck tests: gateway — 1 of 2 test files reached, running 1/);
    assert.match(output, /(?:# |ℹ )pass 1\b/);
    assert.doesNotMatch(output, /(?:# |ℹ )pass 2\b/);
    assert.match(output, /precheck tests: gateway passed/);
    assert.match(output, /precheck tests: mobile — skipped/);
    assert.match(output, /precheck tests: convex — skipped/);
  }));

const GATEWAY_GUARD = "apps/mcp/test/gatewaySourceGuards.test.mjs";

/** The fixture with the real source guards, listed, and the real gateway source they scan. */
const withGuard = (body) =>
  withFixture((root) => {
    cpSync(join(REPO, "apps/mcp/src"), join(root, "apps/mcp/src"), { recursive: true });
    copyFileSync(join(REPO, GATEWAY_GUARD), join(root, GATEWAY_GUARD));
    write(root, "apps/mcp/test/unit.list", "test/reached.test.mjs\ntest/other.test.mjs\ntest/gatewaySourceGuards.test.mjs\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "guard");
    return body(root, git(root, "rev-parse", "HEAD"));
  });

test("a new gateway test left off unit.list fails and is named, and passes once it is listed", () =>
  withGuard((root, base) => {
    write(root, "apps/mcp/test/fresh.test.mjs", REACHED_TEST);
    const unlisted = precheck(root, base);
    const output = unlisted.stdout + unlisted.stderr;
    assert.notEqual(unlisted.status, 0, output);
    assert.match(output, /every node:test file is listed in test\/unit\.list/);
    assert.match(output, /test\/fresh\.test\.mjs/);
    assert.match(output, /(?:# |ℹ )fail 1\b/);

    write(root, "apps/mcp/test/unit.list", `${readFileSync(join(root, "apps/mcp/test/unit.list"), "utf8")}test/fresh.test.mjs\n`);
    const listed = precheck(root, base);
    assert.equal(listed.status, 0, listed.stdout + listed.stderr);
    assert.match(listed.stdout, /precheck tests: gateway — 2 of 4 test files reached, running 2/);
  }));

test("a change under apps/mcp/test runs the source guards whatever the cap, and a change to gateway source alone does not", () => {
  const graph = gatewayGraph(REPO);
  const pick = (changed) => selectGateway({ root: REPO, changed, graph }).tests;
  // A deleted or unlisted test file, and the list itself: none is a test the graph knows.
  for (const file of ["apps/mcp/test/notThere.test.mjs", "apps/mcp/test/unit.list"]) {
    assert.deepEqual(pick([file]), [{ file: GATEWAY_GUARD, distance: 0 }]);
  }
  // Beside a source change that reaches many tests, it is the one a cap of 1 keeps.
  const changed = ["apps/mcp/src/index.js", "apps/mcp/test/notThere.test.mjs"];
  const reached = pick(changed);
  assert.ok(reached.length > 1, "the source change reaches other tests");
  assert.deepEqual(rankAndCap(reached, changed, 1).run, [GATEWAY_GUARD]);
  assert.ok(!pick(["apps/mcp/src/tools/notes/setArea.js"]).some(({ file }) => file === GATEWAY_GUARD));
});

test("a change to anything the workspace object is built from counts the rows its requests read, whatever the cap", () => {
  const rows = "apps/mcp/test/requestRows.workerd.test.mjs";
  const graph = gatewayGraph(REPO);
  const ran = (changed) => rankAndCap(selectGateway({ root: REPO, changed, graph }).tests, changed, 1).run;
  // The files behind the 2026-12-25 overload, and one the object reaches only through others.
  for (const file of ["projectLadder.js", "accessRows.js", "treeHead.js"]) assert.deepEqual(ran([`apps/mcp/src/workspaceStore/${file}`]), [rows]);
  assert.ok(!selectGateway({ root: REPO, changed: ["apps/mcp/src/live/projectListRoute.js"], graph }).tests.some(({ file }) => file === rows));
});

test("a docs-only change skips every suite and runs nothing", () =>
  withFixture((root, base) => {
    write(root, "docs/notes.md", "# Notes\n\nA new line.\n");
    const result = precheck(root, base);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 0, output);
    assert.match(output, /precheck tests: gateway — skipped: no changed file reaches it/);
    assert.match(output, /precheck tests: mobile — skipped/);
    assert.match(output, /precheck tests: convex — skipped/);
    assert.doesNotMatch(output, /running \d/);
    assert.doesNotMatch(output, /=====/);
  }));

/**
 * A repository with the mobile and Convex suites present: their directories and
 * .github/change-filters.yml, which the suites read. Their own test runners are stood in for by a fake `pnpm` (see below).
 */
function suitesFixture() {
  const made = fixture();
  const { root } = made;
  write(root, "apps/mobile/features/existing.ts", "export const existing = 1;\n");
  write(root, "apps/convex/functions/existing.ts", "export const existing = 1;\n");
  write(
    root,
    ".github/change-filters.yml",
    "mobile:\n  - 'apps/mobile/**'\nconvex:\n  - 'apps/convex/**'\n",
  );
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "suites base");
  return { root, base: git(root, "rev-parse", "HEAD") };
}

/**
 * A `pnpm` that records every call in a log and succeeds without printing a test list, so a suite whose
 * reach finds no test file is the case under test. Returns the directory to put first on PATH and the log.
 */
function fakePnpm(root) {
  const bin = join(root, "..", `${root.split("/").pop()}-bin`);
  mkdirSync(bin, { recursive: true });
  const log = join(bin, "calls.log");
  writeFileSync(join(bin, "pnpm"), '#!/bin/sh\necho "$*" >> "$PRECHECK_FAKE_LOG"\nexit 0\n');
  chmodSync(join(bin, "pnpm"), 0o755);
  return { bin, log };
}

test("a suite whose filter matches but whose reach finds no test runs nothing, and never the whole suite", () => {
  const { root, base } = suitesFixture();
  const fake = fakePnpm(root);
  try {
    write(root, "apps/mobile/features/fresh.ts", "export const fresh = 2;\n");
    write(root, "apps/convex/functions/fresh.ts", "export const fresh = 2;\n");
    const result = spawnSync(process.execPath, [SCRIPT, "--root", root, "--base", base], {
      encoding: "utf8",
      env: { ...childEnv, BASE_SHA: "", PATH: `${fake.bin}:${process.env.PATH}`, PRECHECK_FAKE_LOG: fake.log },
      timeout: 120_000,
    });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 0, output);
    assert.match(output, /precheck tests: mobile — skipped: no changed file reaches it/);
    assert.match(output, /precheck tests: convex — skipped: no changed file reaches it/);
    const calls = existsSync(fake.log) ? readFileSync(fake.log, "utf8") : "";
    // The list calls are the reach questions; a run call with no file names would run every test in the suite.
    assert.doesNotMatch(calls, /vitest run|--runTestsByPath|exec jest --runTests/, calls);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(fake.bin, { recursive: true, force: true });
  }
});

test("changedFiles lists edits, a new untracked file and no renames", () =>
  withFixture((root, base) => {
    write(root, "apps/mcp/src/value.js", "export const value = 1 + 0;\n");
    write(root, "apps/mcp/src/fresh.js", "export const fresh = 1;\n");
    assert.deepEqual(changedFiles(root, base), ["apps/mcp/src/fresh.js", "apps/mcp/src/value.js"]);
  }));

test("selectGateway gives import distances on the fixture", () =>
  withFixture((root) => {
    const graph = gatewayGraph(root);
    assert.deepEqual(selectGateway({ root, changed: ["apps/mcp/src/value.js"], graph }), {
      tests: [{ file: "apps/mcp/test/reached.test.mjs", distance: 1 }],
      total: 2,
    });
    assert.deepEqual(selectGateway({ root, changed: ["apps/mcp/test/other.test.mjs"], graph }), {
      tests: [{ file: "apps/mcp/test/other.test.mjs", distance: 0 }],
      total: 2,
    });
    assert.deepEqual(selectGateway({ root, changed: ["apps/mcp/src/other.js"], graph }).tests, [
      { file: "apps/mcp/test/other.test.mjs", distance: 1 },
    ]);
    assert.deepEqual(selectGateway({ root, changed: ["docs/notes.md"], graph }).tests, []);
  }));

test("selectGateway resolves the real repository's imports (setArea reaches its test)", () => {
  const started = Date.now();
  const { tests, total } = selectGateway({ root: REPO, changed: ["apps/mcp/src/tools/notes/setArea.js"] });
  const found = tests.find((test) => test.file === "apps/mcp/test/setArea.test.mjs");
  assert.ok(found, `setArea.test.mjs not reached; reached ${tests.length} of ${total}`);
  assert.equal(found.distance, 1);
  assert.ok(total > 100, `unit.list should name hundreds of files, got ${total}`);
  assert.ok(Date.now() - started < 20_000, "the real graph should build in well under 20 s");
});

test("rankAndCap: changed tests always run and are not counted against the cap", () => {
  const changed = ["apps/mcp/test/x.test.mjs", "apps/mcp/src/a.js"];
  const tests = [
    "apps/mcp/test/x.test.mjs",
    { file: "apps/mcp/test/far.test.mjs", distance: 4 },
    { file: "apps/mcp/test/near.test.mjs", distance: 1 },
    { file: "apps/mcp/test/mid.test.mjs", distance: 2 },
  ];
  // The cap of 2 keeps the two nearest of the three others (distances 1 and 2); the farthest is left.
  assert.deepEqual(rankAndCap(tests, changed, 2), {
    run: ["apps/mcp/test/mid.test.mjs", "apps/mcp/test/near.test.mjs", "apps/mcp/test/x.test.mjs"],
    left: 1,
  });
  assert.deepEqual(rankAndCap(tests, changed, 0), { run: ["apps/mcp/test/x.test.mjs"], left: 3 });
});

test("rankAndCap: at equal distance, the test sharing name words with a change comes first", () => {
  const picked = rankAndCap(
    [
      { file: "apps/mcp/test/unrelated.test.mjs", distance: 1 },
      { file: "apps/mcp/test/setArea.test.mjs", distance: 1 },
    ],
    ["apps/mcp/src/setArea.js"],
    1,
  );
  assert.deepEqual(picked, { run: ["apps/mcp/test/setArea.test.mjs"], left: 1 });
});

test("rankAndCap: a test with no known distance ranks after every measured one, and a duplicate keeps its nearest", () => {
  const picked = rankAndCap(
    ["t/a.test.mjs", { file: "t/b.test.mjs", distance: 5 }, { file: "t/b.test.mjs", distance: 2 }, { file: "t/c.test.mjs", distance: 9 }],
    ["src/q.js"],
    1,
  );
  assert.deepEqual(picked, { run: ["t/b.test.mjs"], left: 2 });
});

test("mobileTestArgs: a test beside apps/mobile keeps its whole path from there", () => {
  assert.deepEqual(mobileTestArgs(["apps/mobile/__tests__/a.test.ts", "packages/shared/__tests__/b.test.ts"]), ["__tests__/a.test.ts", "../../packages/shared/__tests__/b.test.ts"]);
});

test("convexStructureTests: a change to a Convex function module runs the credential reachability guard", () => {
  assert.deepEqual(convexStructureTests(["apps/convex/functions/stagingStorage.ts"]), CONVEX_STRUCTURE_TESTS);
  assert.deepEqual(convexStructureTests(["apps/convex/__tests__/stagingStorage.test.ts", "docs/staging.md"]), []);
  for (const file of CONVEX_STRUCTURE_TESTS) assert.ok(existsSync(join(dirname(fileURLToPath(import.meta.url)), "..", file)), `${file} exists`);
});

test("scanTests: a change to the app's source runs every test that scans it, whatever the cap, and any other change runs none", () => {
  const palette = "apps/mobile/__tests__/paletteDiscipline.test.ts";
  const page = "apps/mobile/features/e2e/NewPage.tsx";
  const picked = scanTests(REPO, [page]);
  // The case that broke main: a colour named in a page nothing tests by import.
  assert.ok(picked.includes(palette));
  // It lists the folders inside @supa-media/testing, not in its own text: a route conflict would turn main red.
  assert.ok(picked.includes("apps/mobile/__tests__/supa-framework.test.js"));
  assert.ok(picked.length >= 25, `${picked.length} tests scan the app`);
  assert.deepEqual(scanTests(REPO, ["apps/mobile/app/_layout.tsx"]), picked);
  assert.deepEqual(scanTests(REPO, ["apps/mcp/src/index.js", "docs/staging.md", "apps/mobile/package.json", palette]), []);
  const { run } = rankAndCap(picked, [page], 0, picked);
  assert.deepEqual(run, picked);
});

test("scanTests: a new test that scans the app is covered as written, and the scan can't hide in a helper", () => {
  assert.ok(scansApp('for (const name of readdirSync(join(__dirname, "..", "features"))) {}'));
  assert.ok(!scansApp('import { Row } from "../features/design/Row";'));
  const helpers = mobileTestFiles(REPO).filter((file) => !/\.test\.[a-z]+$/.test(file));
  assert.ok(helpers.length > 0, "the mobile tests have helper files");
  // The rule reads each test's own text, so a helper that lists folders would hide its tests from it.
  assert.deepEqual(helpers.filter((file) => listsFolders(readFileSync(join(REPO, file), "utf8"))), []);
});

test("bundleTests: a change to a bundle's source alone runs that bundle's test, and an unrelated change runs neither", () => {
  const [editor, map] = BUNDLE_TESTS.map(({ test }) => test);
  assert.deepEqual(bundleTests(REPO, ["apps/mobile/features/console/files/paths.ts"]), [editor]);
  assert.deepEqual(bundleTests(REPO, ["apps/mobile/features/console/map/live/agentKind.ts"]), [map]);
  assert.deepEqual(bundleTests(REPO, ["apps/mobile/features/console/trash/TrashPage.tsx", "docs/staging.md"]), []);
  // Every source counts, those outside apps/mobile too.
  for (const { bundle, test: own } of BUNDLE_TESTS) {
    const sources = bundleSources(readFileSync(join(REPO, bundle), "utf8"));
    assert.ok(sources.length >= 6, `${bundle} lists its sources`);
    for (const file of sources) assert.ok(bundleTests(REPO, [file]).includes(own), `${file} runs ${own}`);
  }
  assert.throws(() => bundleSources("export const BUNDLE_SOURCES = {};"), /no readable BUNDLE_SOURCES/);
});

test("rankAndCap: a test that must run is kept past the cap", () => {
  const tests = ["t/a.test.mjs", "t/b.test.mjs", "t/must.test.mjs"];
  assert.deepEqual(rankAndCap(tests, ["src/a.js"], 1, ["t/must.test.mjs"]), { run: ["t/a.test.mjs", "t/must.test.mjs"], left: 1 });
});

/** The fixture with an integration file, and the package manifest its watched paths come from. */
const withIntegration = (body) =>
  withFixture((root) => {
    write(root, "apps/mcp/package.json", JSON.stringify({ name: "@context/mcp" }));
    write(root, "apps/mcp/test/test.mjs", 'import { value } from "../src/value.js";\nif (value !== 1) { console.log("FAIL privacy"); process.exit(1); }\nconsole.log("ALL PASS");\n');
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "integration");
    return body(root, git(root, "rev-parse", "HEAD"));
  });

test("a gateway change runs the integration suite whole, and a break there fails", () =>
  withIntegration((root, base) => {
    write(root, "apps/mcp/src/value.js", "export const value = 2;\n");
    const result = precheck(root, base);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 1, output);
    assert.match(output, /gateway integration — 1 changed file\(s\) reach it, running it whole/);
    assert.match(output, /FAIL privacy/);
    assert.match(output, /precheck tests: gateway integration failed/);
  }));

test("a change nowhere near the gateway does not run it", () =>
  withIntegration((root, base) => {
    write(root, "docs/x.md", "x\n");
    assert.match(precheck(root, base).stdout, /gateway integration — skipped/);
  }));

test("the real gateway suite is there, and what it is built from reaches it", () => {
  assert.ok(existsSync(join(REPO, "apps/mcp/test/test.mjs")));
  for (const file of ["apps/mcp/src/privacy/engine.js", "packages/collaboration/src/index.js", "pnpm-lock.yaml"]) {
    assert.deepEqual(reachesGatewaySuite(REPO, [file]), [file]);
  }
  assert.deepEqual(reachesGatewaySuite(REPO, ["docs/x.md", "apps/mobile/App.tsx"]), []);
});

test("a change to Convex code, its tests or what it imports runs the Convex typecheck, and nothing else does", () => {
  for (const file of ["apps/convex/__tests__/botRunGrants.test.ts", "apps/convex/functions/files.ts", "packages/shared/src/index.ts", "pnpm-lock.yaml"]) {
    assert.equal(needsConvexTypecheck(REPO, [file]), true, file);
  }
  assert.equal(needsConvexTypecheck(REPO, ["docs/x.md", "apps/mobile/App.tsx"]), false);
});

test("pnpm check runs the Convex typecheck main runs, from main's saved result", () => {
  const read = (file) => readFileSync(join(REPO, file), "utf8");
  const ci = read(".github/workflows/ci.yml");
  const mergeCheck = read(".github/workflows/merge-check.yml");
  assert.ok(ci.includes(`run: pnpm ${CONVEX_TYPECHECK.join(" ")}\n`), "ci.yml runs another command");
  assert.ok(read(".github/workflows/deploy-convex.yml").includes(`run: pnpm ${CONVEX_TYPECHECK.join(" ")}\n`), "the deploy runs another command");
  assert.match(read("scripts/precheck.mjs"), /runShell\("convex", "node scripts\/precheck-convex\.mjs", env\)/);
  const key = /key: (convex-typecheck-.*)/.exec(ci)?.[1];
  assert.ok(key && mergeCheck.includes(`key: ${key}`), "merge-check.yml restores another key than ci.yml saves");
});

/** What the quick check runs, stopped `ms` from now. */
const quick = (root, base, ms) => precheck(root, base, "--quick-until", String(Date.now() + ms));

test("the quick check still fails on a broken test it reaches", () =>
  withFixture((root, base) => {
    write(root, "apps/mcp/src/value.js", "export const value = 2;\n");
    const result = quick(root, base, 60_000);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /reached: value is 1/);
  }));

test("the quick check stops a test that outlasts the time limit, and says GitHub runs it", () =>
  withFixture((root, base) => {
    write(root, "apps/mcp/test/reached.test.mjs", `${REACHED_TEST}test("slow", () => new Promise((resolve) => setTimeout(resolve, 60_000)));\n`);
    const started = Date.now();
    const result = quick(root, base, 4_000);
    assert.ok(Date.now() - started < 20_000, "it waited for the slow test");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /stopped at the time limit .* GitHub runs the rest/);
  }));

test("a failure printed before the time limit still fails the quick check", () =>
  withFixture((root, base) => {
    write(root, "apps/mcp/src/value.js", "export const value = 2;\n");
    write(root, "apps/mcp/test/slow.test.mjs", `import { test } from "node:test";\ntest("slow", () => new Promise((resolve) => setTimeout(resolve, 60_000)));\n`);
    write(root, "apps/mcp/test/unit.list", "test/reached.test.mjs\ntest/other.test.mjs\ntest/slow.test.mjs\n");
    write(root, "apps/mcp/test/reached.test.mjs", `${REACHED_TEST}\n`);
    const result = quick(root, base, 6_000);
    assert.equal(result.status, 1, result.stdout + result.stderr);
  }));

test("the quick check runs the gateway test that caught a lost escalation in context#2102", () => {
  const changed = ["apps/mcp/src/orient/botMailRules.js", "apps/mcp/src/workspaceStore/botMail.js", "packages/shared/src/texShared/mailThreads.cjs"];
  const { run } = rankAndCap(selectGateway({ root: REPO, changed }).tests, changed, QUICK_CAPS.gateway);
  assert.ok(run.includes("apps/mcp/test/askThreadOwed.test.mjs"));
});

test("the quick check picks the Convex tests that name a changed module", () => {
  const picked = convexNaming(REPO, ["apps/convex/functions/lib/consentScopes.ts"]);
  assert.ok(picked.length > 0 && picked.length < 100, `${picked.length} picked`);
  assert.ok(picked.includes(CONVEX_STRUCTURE_TESTS[0]));
  for (const file of picked) assert.ok(existsSync(join(REPO, file)), file);
});

test("the native compiler's errors in our files count, and a package's do not", () => {
  const ours = "features/a.ts(1,2): error TS2322: no";
  assert.deepEqual(ownErrors(`${ours}\n../../node_modules/x/src/b.ts(1,2): error TS2345: no\n  detail\n`), [ours]);
});

test("no second TypeScript at the root, where it takes over the tsc that the production deploy runs", () => {
  // context#2327 installed version 7 there under another name; `.bin/tsc` became version 7 and the next deploy failed.
  const { dependencies, devDependencies } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
  const compilers = Object.entries({ ...dependencies, ...devDependencies }).filter(([name, spec]) => name === "typescript" || /^npm:typescript@/.test(spec));
  assert.deepEqual(compilers.map(([name]) => name), ["typescript"]);
});
