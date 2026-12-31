/**
 * That merge-check.yml, the one check on a pull request, really runs every part of `pnpm check`,
 * the words with what their guards read. Run by `node scripts/precheck.mjs --self-test`.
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

/**
 * merge-check.yml's required job runs the `words` part with every name a guard step reads. A guard handed no `PR` reads
 * nothing and passes, so a missing name is a guard that stopped guarding. Its `code` job runs all the other parts, each
 * skipped only by its own earlier pass, and the required job waits for them, by name.
 */
export function assertMergeCheck(mergeCheck, guards, codeParts) {
  const words = stepBlocks(jobBlock(mergeCheck, "merge-check")).find((block) => /^\s*(?:- )?run: node scripts\/precheck\.mjs --only words\s*$/m.test(block));
  if (!words) throw new Error("merge-check.yml does not run the guards that read the description");
  if (/^\s+(?:- )?(?:if|continue-on-error):/m.test(words)) throw new Error("merge-check.yml's precheck step can be skipped or ignored");
  const set = envNames(words);
  const missing = [...envNames(guards)].filter((name) => !set.has(name) && !SET_HERE.has(name));
  if (missing.length) throw new Error(`merge-check.yml's precheck step does not set ${missing.join(", ")}, which a guard in fast-guards.yml reads`);

  const code = jobBlock(mergeCheck, "code");
  if (!/^    name: \$\{\{ matrix\.part \}\}$/m.test(code)) throw new Error("merge-check.yml's parts don't report under the names the required job reads");
  if (/^    continue-on-error:/m.test(code)) throw new Error("merge-check.yml's precheck step can be skipped or ignored");
  const matrix = /^        part: \[([^\]]*)\]$/m.exec(code)?.[1].split(",").map((name) => name.trim()) ?? [];
  if (matrix.join() !== codeParts.join()) throw new Error(`merge-check.yml runs the parts ${matrix.join(", ")}, not ${codeParts.join(", ")}`);
  if (/^ {4,}(?:exclude|include):/m.test(code)) throw new Error("merge-check.yml's matrix adds or drops a part");
  const runs = stepBlocks(code).filter((block) => /^\s*run: node scripts\/precheck\.mjs --only "\$PART"\s*$/m.test(block));
  if (runs.length !== 1 || !/^\s+PART: \$\{\{ matrix\.part \}\}$/m.test(runs[0])) throw new Error("merge-check.yml does not run each part of pnpm check");
  if (/continue-on-error/.test(runs[0])) throw new Error("merge-check.yml's precheck step can be skipped or ignored");
  if ([...runs[0].matchAll(/^\s+(?:- )?if: (.*)$/gm)].some(([, when]) => when !== "steps.earlier.outputs.reuse != 'true'")) throw new Error("merge-check.yml's part can be skipped without an earlier pass");
  if (!/^\s+id: earlier\n(?:.*\n)*?\s+HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}\n\s+BASE_REF: \$\{\{ github\.event\.pull_request\.base\.ref \}\}\n\s+run: node scripts\/merge-check-parts\.mjs reuse /m.test(code)) {
    throw new Error("merge-check.yml uses a pass that isn't tied to this commit and base");
  }
  const waits = stepBlocks(jobBlock(mergeCheck, "merge-check")).find((block) => /^\s+run: node scripts\/merge-check-parts\.mjs wait$/m.test(block));
  if (!waits || /^\s+(?:- )?(?:if|continue-on-error):/m.test(waits)) throw new Error("Merge check does not read its parts' results");
}

/** The real files hold, and each way of breaking them is refused. */
export function assertMergeCheckDrift(sound, guards, codeParts) {
  assertMergeCheck(sound, guards, codeParts);
  if (!envNames(guards).has("MERGE_GROUP_REF")) throw new Error("the guards' env names were not read");
  const run = '        run: node scripts/precheck.mjs --only "$PART"';
  const broken = [
    ["a guard's env name dropped", sound.replace(/^ +PR: .*\n/m, ""), /does not set PR,/],
    ["the words not read", sound.replace("--only words", "--only guards"), /does not run the guards/],
    ["skippable words", sound.replace("        run: node scripts/precheck.mjs --only words", "        if: github.event_name == 'push'\n        run: node scripts/precheck.mjs --only words"), /can be skipped/],
    ["a part dropped", sound.replace("types, gateway,", "gateway,"), /runs the parts/],
    ["a part excluded", sound.replace("        part: [", "        exclude: [{ part: types }]\n        part: ["), /adds or drops/],
    ["another command", sound.replace(run, "        run: pnpm lint"), /does not run each part/],
    ["a part ignored", sound.replace(run, `        continue-on-error: true\n${run}`), /can be skipped/],
    ["a part skipped for another reason", sound.replace(/if: steps\.earlier\.outputs\.reuse != 'true'(\n +env:\n +PART:)/, "if: github.event_name == 'push'$1"), /without an earlier pass/],
    ["any commit's pass", sound.replace(/HEAD_SHA: .*(\n +BASE_REF: .*\n +run: node scripts\/merge-check-parts\.mjs reuse)/, "HEAD_SHA: ${{ github.sha }}$1"), /isn't tied/],
    ["any base's pass", sound.replace(/\n +BASE_REF: .*(\n +run: node scripts\/merge-check-parts\.mjs reuse)/, "$1"), /isn't tied/],
    ["a part under another name", sound.replace("name: ${{ matrix.part }}", "name: Part ${{ matrix.part }}"), /names the required job reads/],
    ["results unread", sound.replace("merge-check-parts.mjs wait", "merge-check-parts.mjs --help"), /does not read its parts/],
    ["results ignored", sound.replace("        run: node scripts/merge-check-parts.mjs wait", "        continue-on-error: true\n        run: node scripts/merge-check-parts.mjs wait"), /does not read its parts/],
  ];
  for (const [label, yaml, expected] of broken) {
    let message = "";
    try {
      assertMergeCheck(yaml, guards, codeParts);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    if (!expected.test(message)) throw new Error(`merge-check.yml with ${label} passed: ${message}`);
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
