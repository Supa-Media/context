/**
 * The parts merge-check.yml splits `pnpm check` into, one machine each, so a pull request waits for the longest part
 * and not for their sum on one busy machine (docs/decisions/testing/ci-pipelines.md, "The merge check runs in parts").
 *
 *   node scripts/precheck.mjs --only <part>
 *
 * `words` is every fast guard whose step reads the pull request (its title, description, labels or branch names). The
 * others judge only the code: they are given none of those names, and their pass on a commit is used again when only
 * the words changed (scripts/merge-check-parts.mjs).
 */
import { envNames } from "./precheck-merge-check.mjs";
import { jobBlock, stepBlocks } from "./lib/workflow-jobs.mjs";

export const WORDS = "words";
export const CODE_PARTS = ["guards", "types", "gateway", "mobile", "convex"];
export const PARTS = [WORDS, ...CODE_PARTS];

/** What a step may be told about the pull request itself. A step that sets one of these in `env:` reads its words. */
export const PULL_REQUEST_NAMES = ["TEX_PR_BODY", "EVENT_BODY", "PR", "PR_HEAD", "HEAD_REF", "MERGE_GROUP_REF", "GH_TOKEN"];

/** For each `run:` step of the guards job, in order, whether it reads the pull request's words. */
export function readsWords(guardsWorkflow) {
  const steps = stepBlocks(jobBlock(guardsWorkflow, "guards")).filter((step) => /^\s*(?:- )?run:/m.test(step) && !/^\s*(?:- )?run: node --version$/m.test(step));
  return steps.map((step) => {
    const names = [...envNames(step)].filter((name) => name !== "BASE_SHA");
    const unknown = names.filter((name) => !PULL_REQUEST_NAMES.includes(name));
    if (unknown.length > 0) throw new Error(`a guard step sets ${unknown.join(", ")}, which no part is told. If it is about the pull request, add it to PULL_REQUEST_NAMES`);
    return names.length > 0;
  });
}

/** The scripts of one part of the guards; all of them, in order, with no part named. */
export function guardsOf(part, scripts, guardsWorkflow) {
  const words = readsWords(guardsWorkflow);
  if (words.length !== scripts.length) throw new Error(`the guards have ${scripts.length} scripts and ${words.length} steps`);
  if (part === undefined) return scripts;
  return scripts.filter((_script, index) => words[index] === (part === WORDS));
}

/** The environment for a part. A code part is told nothing of the pull request, so a guard that comes to need it fails there. */
export function envFor(part, env) {
  if (part === undefined || part === WORDS) return env;
  const told = { ...env };
  for (const name of PULL_REQUEST_NAMES) delete told[name];
  return told;
}

/** `--only <part>`, or undefined for all of it. */
export function partOf(argv) {
  const at = argv.indexOf("--only");
  if (at === -1) return undefined;
  if (!PARTS.includes(argv[at + 1])) throw new Error(`--only takes one of ${PARTS.join(", ")}`);
  return argv[at + 1];
}

/** The guards are light, but each is its own Node process. */
const GUARDS_AT_ONCE = 4;

/** Runs guards several at once, all of them even when one fails, and resolves to the worst exit code. */
export async function runGuards(scripts, env, run) {
  // The first writes the description that later ones read.
  let worst = await run("guard 1", scripts[0], env);
  let next = 1;
  const lane = async () => {
    while (next < scripts.length) {
      const index = next++;
      const status = await run(`guard ${index + 1}`, scripts[index], env);
      // Read worst after awaiting. Another lane may have failed while this one ran.
      worst = Math.max(worst, status);
    }
  };
  await Promise.all(Array.from({ length: GUARDS_AT_ONCE }, lane));
  return worst;
}
