#!/usr/bin/env node
/**
 * The Convex typecheck, run by `pnpm check` (scripts/precheck.mjs) when a change
 * touches a path in the convex list of .github/change-filters.yml.
 *
 * It is the command ci.yml's `The Convex deploy typecheck passes` runs on main, and
 * the first thing a Convex deploy does. Vitest strips types, so a wrong type in
 * a Convex test passed the merge check and turned main red (#1887, 2026-12-24).
 * A change that does not touch the list skips it.
 *
 * About 2 minutes with nothing saved and 20 seconds after that on four cores
 * (measured 2026-12-24); merge-check.yml restores main's saved result.
 *
 *   BASE_SHA=<sha> node scripts/precheck-convex.mjs [--dry-run]
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { changedFiles, isDirectRun, reachesSuite } from "./precheck-tests.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CONVEX_TYPECHECK = ["--dir", "apps/convex", "exec", "tsc", "--project", "tsconfig.json"];

/** Whether `changed` can change what the Convex typecheck reads. */
export function needsConvexTypecheck(root, changed) {
  return reachesSuite(root, "convex", changed).length > 0;
}

if (isDirectRun(import.meta.url, process.argv[1])) {
  const base = process.env.BASE_SHA;
  if (!base) throw new Error("precheck convex typecheck: BASE_SHA is not set");
  if (!needsConvexTypecheck(ROOT, changedFiles(ROOT, base))) {
    console.log("precheck Convex typecheck: skipped, no changed file reaches it");
  } else if (process.argv.includes("--dry-run")) {
    console.log(`precheck Convex typecheck: pnpm ${CONVEX_TYPECHECK.join(" ")}`);
  } else {
    process.exitCode = spawnSync("pnpm", CONVEX_TYPECHECK, { cwd: ROOT, stdio: "inherit" }).status ?? 1;
  }
}
