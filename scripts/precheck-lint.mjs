#!/usr/bin/env node
/**
 * The app's lint, run by `pnpm check` (scripts/precheck.mjs) on the files a change touches.
 *
 * Full checks lint the whole app, but only after a merge, so an unused name passed the merge check and turned main
 * red twice on 2026-12-31 alone (#2729, #2912), holding every deploy. ESLint reads one file at a time, so
 * linting only the changed ones finds what the whole run would. A change to the lint setup itself lints everything.
 *
 *   BASE_SHA=<sha> node scripts/precheck-lint.mjs [--dry-run]
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { changedFiles, isDirectRun } from "./precheck-tests.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const APP = "apps/mobile/";
const SETUP = ["apps/mobile/eslint.config.js", "apps/mobile/eslint.native-deps.js", "apps/mobile/native-deps.json", "apps/mobile/package.json", "pnpm-lock.yaml", "scripts/app-screens.cjs"];
const { APP_SCREENS } = createRequire(import.meta.url)("./app-screens.cjs");

/** What to lint for `changed`: "all", or the changed files the app's `lint` script would read. */
export function lintTargets(root, changed, screens = APP_SCREENS) {
  if (changed.some((file) => SETUP.includes(file))) return "all";
  return changed.filter(
    (file) =>
      /\.(?:[cm]?js|jsx|tsx?)$/.test(file) &&
      (file.startsWith(APP) || screens.some((dir) => file.startsWith(`${dir}/`))) &&
      existsSync(join(root, file)),
  );
}

/** The app's files are linted from its folder and an app's screens from the root, as the `lint` script does. */
export function lintRuns(files) {
  const own = files.filter((file) => file.startsWith(APP)).map((file) => file.slice(APP.length));
  const screens = files.filter((file) => !file.startsWith(APP));
  const runs = [];
  if (own.length) runs.push({ cwd: "apps/mobile", args: ["--no-warn-ignored", "--", ...own] });
  if (screens.length) runs.push({ cwd: ".", args: ["-c", "apps/mobile/eslint.config.js", "--no-warn-ignored", "--", ...screens] });
  return runs;
}

if (isDirectRun(import.meta.url, process.argv[1])) {
  const base = process.env.BASE_SHA;
  if (!base) throw new Error("precheck lint: BASE_SHA is not set");
  const targets = lintTargets(ROOT, changedFiles(ROOT, base));
  if (process.argv.includes("--dry-run")) {
    console.log(`precheck lint: ${targets === "all" ? "the whole app" : targets.join(" ") || "nothing"}`);
  } else if (targets === "all") {
    process.exitCode = spawnSync("pnpm", ["--dir", "apps/mobile", "lint"], { cwd: ROOT, stdio: "inherit" }).status ?? 1;
  } else if (targets.length === 0) {
    console.log("precheck lint: skipped, no changed file is the app's");
  } else {
    const eslint = join(ROOT, "apps/mobile/node_modules/.bin/eslint");
    const env = { ...process.env, ESLINT_USE_FLAT_CONFIG: "true" };
    for (const run of lintRuns(targets)) {
      const code = spawnSync(eslint, run.args, { cwd: join(ROOT, run.cwd), env, stdio: "inherit" }).status ?? 1;
      if (code !== 0) process.exitCode = code;
    }
  }
}
