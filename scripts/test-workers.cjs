/**
 * How many test workers fit where the tests run (docs/decisions/testing/ci-pipelines.md).
 *
 * A bot's box on a big server sees all of the server's processors and 6 GB of memory. The test runners count processors,
 * so each would start up to 15 workers there. A worker of the app's tests takes about 1 GB: 6 of them filled the box and
 * some were killed, failing their test files (measured 2026-12-26).
 */
const os = require("node:os");

const WORKER = 2 * 1024 ** 3;

/** One worker for each 2 GB, and never more than one per spare processor. */
function testWorkers() {
  const memory = Math.min(process.constrainedMemory?.() || Infinity, os.totalmem());
  return Math.max(1, Math.min(os.availableParallelism() - 1, Math.floor(memory / WORKER)));
}

/** On GitHub this is never a box, whatever its runner's memory looks like: the whole check before a merge depends on it. */
const onGitHub = () => process.env.GITHUB_ACTIONS === "true";

/** The same where something limits the memory below what the machine has, as a box does; undefined elsewhere, so each runner keeps its own number there. */
function boxedTestWorkers() {
  const limit = onGitHub() ? 0 : process.constrainedMemory?.() || 0;
  return limit > 0 && limit < os.totalmem() ? testWorkers() : undefined;
}

/**
 * Stops a whole suite from starting in a box: it takes minutes of a server that every bot shares, and GitHub runs every
 * suite before a deploy (decided by Dev2, 2026-12-26). `args` are the runner's own; a test file or a filter in them is
 * enough. `FULL_TESTS=1`, or a reason in `BOT_FULL_RUN`, runs the suite anyway.
 */
function refuseWholeSuite(args, example) {
  // A bot that gave a reason for a full run (BOT_FULL_RUN, SUPA-403) may run it here, as on its own machine.
  if (boxedTestWorkers() === undefined || process.env.FULL_TESTS === "1" || (process.env.BOT_FULL_RUN ?? "").trim() !== "") return;
  // A bare number is a flag's value (`--maxWorkers 2`), not a file.
  if (args.some((arg) => (!arg.startsWith("-") && !/^\d+%?$/.test(arg)) || /^(-t|-o|--(testPathPatterns?|listTests|findRelatedTests|onlyChanged|changed|testNamePattern|showConfig|version|help))\b/.test(arg))) return;
  throw new Error(
    `This would run a whole test suite on a shared server. Run \`pnpm check\` (under a minute), or name the files: \`${example}\`. ` +
      "GitHub runs every suite: `gh workflow run full-checks.yml --ref <branch>`. If you must run it here, put FULL_TESTS=1 in front.",
  );
}

module.exports = { testWorkers, boxedTestWorkers, refuseWholeSuite };
