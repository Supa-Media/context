/**
 * That merge-check.yml, the one check on a pull request, really runs `pnpm check`
 * with what its guards read. Run by `node scripts/precheck.mjs --self-test`.
 */
import { jobBlock, stepBlocks } from "./lib/workflow-jobs.mjs";

/** What precheck sets itself for every step. */
const SET_HERE = new Set(["BASE_SHA", "TEX_PR_BODY"]);

/** The names a workflow's steps set in `env:`, read by indentation. */
export function envNames(yaml) {
  const names = new Set();
  let depth = null;
  for (const line of yaml.split("\n")) {
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const indent = line.search(/\S/);
    if (depth !== null && indent <= depth) depth = null;
    if (depth !== null) {
      const name = /^\s+([A-Z][A-Z0-9_]*):/.exec(line)?.[1];
      if (name) names.add(name);
    } else if (/^\s*(?:- )?env:\s*$/.test(line)) depth = line.indexOf("env:");
  }
  return names;
}

const ONLY_SKIP = "if: steps.before.outputs.passed != 'true'";

/** The approval step always runs, after `pnpm check`, from main's copy of the gate. */
function assertGate(mergeCheck) {
  const steps = stepBlocks(jobBlock(mergeCheck, "merge-check"));
  const at = steps.findIndex((block) => /^        run: node "\$APPROVAL_GATE" --check\s*$/m.test(block));
  if (at === -1 || !/^      - name: Approvals name this commit$/m.test(steps[at])) throw new Error("merge-check.yml does not read the approvals");
  if (/^\s+(?:- )?(?:if|continue-on-error):/m.test(steps[at])) throw new Error("merge-check.yml's approval step can be skipped or ignored");
  if (at < steps.findIndex((block) => /run: pnpm check\s*$/m.test(block))) throw new Error("merge-check.yml reads the approvals before pnpm check");
  if (!/gate="\$RUNNER_TEMP\/main\/scripts\/approval-gate\.mjs"/.test(mergeCheck) || !/worktree add --quiet --detach "\$RUNNER_TEMP\/main" HEAD\^1/.test(mergeCheck)) throw new Error("merge-check.yml does not use main's approval gate");
}

/**
 * merge-check.yml runs `pnpm check` with every name a guard step reads. A
 * guard handed no `PR` reads nothing and passes, so a missing name is a guard
 * that stopped guarding.
 */
export function assertMergeCheck(mergeCheck, guards) {
  const step = stepBlocks(jobBlock(mergeCheck, "merge-check")).find((block) => /^\s*(?:- )?run: pnpm check\s*$/m.test(block));
  if (!step) throw new Error("merge-check.yml does not run pnpm check");
  // The one allowed skip: an earlier try of this run passed it on the same trial merge (scripts/approval-gate.mjs).
  if (/^\s+(?:- )?(?:if|continue-on-error):/m.test(step.replace(`\n        ${ONLY_SKIP}\n`, "\n"))) throw new Error("merge-check.yml's precheck step can be skipped or ignored");
  const before = stepBlocks(jobBlock(mergeCheck, "merge-check")).find((block) => /^        id: before$/m.test(block));
  if (step.includes(ONLY_SKIP) && !/^        run: node "\$APPROVAL_GATE" --passed-before\s*$/m.test(before ?? "")) throw new Error("merge-check.yml skips pnpm check on another step's word");
  assertGate(mergeCheck);
  const set = envNames(step);
  const missing = [...envNames(guards)].filter((name) => !set.has(name) && !SET_HERE.has(name));
  if (missing.length) throw new Error(`merge-check.yml's precheck step does not set ${missing.join(", ")}, which a guard in fast-guards.yml reads`);
}

/** The real files hold, and each way of breaking them is refused. */
export function assertMergeCheckDrift(sound, guards) {
  assertMergeCheck(sound, guards);
  if (!envNames(guards).has("MERGE_GROUP_REF")) throw new Error("the guards' env names were not read");
  const broken = [
    ["a guard's env name dropped", sound.replace(/^ +PR: .*\n/m, ""), /does not set PR,/],
    ["another command", sound.replace("run: pnpm check", "run: pnpm lint"), /does not run pnpm check/],
    ["a skippable step", sound.replace("        run: pnpm check", "        if: github.event_name == 'push'\n        run: pnpm check"), /can be skipped/],
    ["pnpm check skipped on another step's word", sound.replace("        id: before\n", "        id: other\n"), /another step's word/],
    ["no approval step", sound.replace('run: node "$APPROVAL_GATE" --check', "run: true"), /does not read the approvals/],
    ["a skippable approval step", sound.replace('        run: node "$APPROVAL_GATE" --check', '        continue-on-error: true\n        run: node "$APPROVAL_GATE" --check'), /approval step can be skipped/],
    ["the branch's own gate", sound.replace("HEAD^1\n          gate", "HEAD\n          gate"), /main's approval gate/],
  ];
  for (const [label, yaml, expected] of broken) {
    let message = "";
    try {
      assertMergeCheck(yaml, guards);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    if (!expected.test(message)) throw new Error(`merge-check.yml with ${label} passed`);
  }
}

export const CHECK_COMMAND = "node scripts/precheck.mjs";

/**
 * `pnpm check` is the command's name (Seyi, 2026-12-24: the same name in Tex and
 * Context), and `pnpm precheck` stays as an alias for everything that already
 * says it. Both run the script itself: an alias that called `pnpm check` would
 * loop for anyone with pnpm's pre/post scripts on, since `precheck` is `check`'s
 * pre-hook by name.
 */
export function assertCheckScripts(packageJson) {
  const scripts = JSON.parse(packageJson).scripts ?? {};
  for (const name of ["check", "precheck"]) {
    if (scripts[name] !== CHECK_COMMAND) throw new Error(`package.json's "${name}" is ${JSON.stringify(scripts[name] ?? null)}, not "${CHECK_COMMAND}"`);
  }
}

/** The real package.json holds, and an alias that calls `pnpm check`, or a dropped name, is refused. */
export function assertCheckScriptsDrift(packageJson) {
  assertCheckScripts(packageJson);
  const pkg = JSON.parse(packageJson);
  const broken = [
    ["an alias that loops", { ...pkg, scripts: { ...pkg.scripts, precheck: "pnpm check" } }],
    ["no check", { ...pkg, scripts: { ...pkg.scripts, check: undefined } }],
  ];
  for (const [label, value] of broken) {
    let refused = false;
    try {
      assertCheckScripts(JSON.stringify(value));
    } catch {
      refused = true;
    }
    if (!refused) throw new Error(`package.json with ${label} passed`);
  }
}
