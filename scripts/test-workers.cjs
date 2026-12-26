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

/** The same where something limits the memory below what the machine has, as a box does; undefined elsewhere, so each runner keeps its own number there. */
function boxedTestWorkers() {
  const limit = process.constrainedMemory?.() || 0;
  return limit > 0 && limit < os.totalmem() ? testWorkers() : undefined;
}

module.exports = { testWorkers, boxedTestWorkers };
