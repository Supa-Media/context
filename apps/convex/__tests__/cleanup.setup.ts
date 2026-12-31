/**
 * Most test files run one after another in the same process, sharing one loaded copy of the backend
 * (`vitest.config.ts`, the "shared" project). This keeps each one unaware of the last:
 *
 *  - stand-in globals, environment values, clocks and spies are put back when a file ends;
 *  - a scheduled backend job still running ends first, with no network, and one still waiting is cancelled: neither runs
 *    inside the next file;
 *  - the helpers under `__tests__/` load again for every file. Eleven of them call `beforeEach` or `afterEach` as they
 *    load, so a helper kept from the last file would silently run neither for this one.
 *
 * The whole backend is loaded before the first of those files. `convex-test` loads it lazily, so a file that ended with
 * a load still running left a broken module behind for every file after it.
 */
import { afterAll, vi } from "vitest";
import { forgetBackends, jobsEnded } from "../convexTest.testing";

const TESTS = import.meta.dirname;
const globals = Object.getOwnPropertyDescriptors(globalThis);
const env = { ...process.env };

const realSetTimeout = globalThis.setTimeout;
const waiting = new Set<ReturnType<typeof setTimeout>>();
globalThis.setTimeout = Object.assign((...args: Parameters<typeof setTimeout>) => {
  const timer = realSetTimeout(...args);
  waiting.add(timer);
  return timer;
}, realSetTimeout);

/** Vitest's own cache of loaded files, forgotten the way `vi.resetModules()` forgets it, but only for the helpers. */
type Loaded = { promise?: unknown; exports?: unknown; evaluated: boolean; importers: Set<string> };
const worker = (globalThis as unknown as { __vitest_worker__?: { config: { isolate: boolean }; evaluatedModules?: { idToModuleMap: Map<string, Loaded> } } })
  .__vitest_worker__;
if (!worker?.evaluatedModules) throw new Error("vitest moved its module cache: helpers would keep the last test file's hooks");
if (!worker.config.isolate) await import("./loadBackend.setup");

const cancelTimers = () => {
  for (const timer of waiting) clearTimeout(timer);
  waiting.clear();
};

afterAll(async () => {
  vi.useRealTimers();
  globalThis.fetch = () => Promise.reject(new Error("this test file is over"));
  await jobsEnded(2_000, realSetTimeout);
  cancelTimers();
  await jobsEnded(500, realSetTimeout);
  cancelTimers();
  forgetBackends();
  // Workspace ids and bucket names repeat from file to file, so one file's stores would answer for the next one's.
  delete (globalThis as { __factStores?: unknown }).__factStores;
  delete (globalThis as { __latestS3?: unknown }).__latestS3;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const [name, was] of Object.entries(globals)) {
    const now = Object.getOwnPropertyDescriptor(globalThis, name);
    if (was.configurable && (now?.value !== was.value || now?.get !== was.get)) Object.defineProperty(globalThis, name, was);
  }
  for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];
  Object.assign(process.env, env);

  for (const [id, loaded] of worker.evaluatedModules!.idToModuleMap) {
    if (!id.startsWith(`${TESTS}/`) || id.endsWith("/loadBackend.setup.ts")) continue;
    loaded.promise = undefined;
    loaded.exports = undefined;
    loaded.evaluated = false;
    loaded.importers.clear();
  }
});
