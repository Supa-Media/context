/** How many workers these tests take on a computer with this much memory and this many processors (`scripts/test-workers.cjs`). */
const GB = 1024 ** 3;

// These cases are about a bot's box; GitHub, where this file also runs, is never one.
const onGitHub = process.env.GITHUB_ACTIONS;
beforeEach(() => {
  delete process.env.GITHUB_ACTIONS;
});
afterAll(() => {
  if (onGitHub !== undefined) process.env.GITHUB_ACTIONS = onGitHub;
});

function workersOn({ limit, total, processors }) {
  let config;
  let boxed;
  const constrained = jest.spyOn(process, "constrainedMemory").mockReturnValue(limit);
  try {
    jest.isolateModules(() => {
      jest.doMock("node:os", () => ({ totalmem: () => total, availableParallelism: () => processors }));
      config = require("../jest.config.js");
      boxed = require("../../../scripts/test-workers.cjs").boxedTestWorkers();
    });
  } finally {
    constrained.mockRestore();
    jest.dontMock("node:os");
  }
  return [config.maxWorkers, boxed, config.workerIdleMemoryLimit];
}

test("a box with little memory on a big server gets a worker for each 2 GB, not for each processor, and starts one afresh past 1 GB", () => {
  expect(workersOn({ limit: 6 * GB, total: 128 * GB, processors: 16 })).toEqual([3, 3, "1GB"]);
  expect(workersOn({ limit: 2 * GB, total: 128 * GB, processors: 16 })).toEqual([1, 1, "1GB"]);
});

test("a computer with memory to spare keeps each runner's own number, and the smallest still gets one", () => {
  expect(workersOn({ limit: 0, total: 32 * GB, processors: 10 })).toEqual([9, undefined, undefined]);
  // Linux without a limit answers a number past any machine's memory.
  expect(workersOn({ limit: 2 ** 63, total: 16 * GB, processors: 4 })).toEqual([3, undefined, undefined]);
  expect(workersOn({ limit: 0.5 * GB, total: 8 * GB, processors: 1 })).toEqual([1, 1, "1GB"]);
});

test("GitHub is never a box, so its whole check is never cut to the short one", () => {
  process.env.GITHUB_ACTIONS = "true";
  expect(workersOn({ limit: 6 * GB, total: 128 * GB, processors: 16 })[1]).toBeUndefined();
});

describe("a whole suite in a box on a shared server", () => {
  /** Whether a run with these arguments is refused, in a 6 GB box on a 128 GB server unless `limit` says otherwise. */
  function refused(args, { limit = 6 * GB, full } = {}) {
    let threw = false;
    const constrained = jest.spyOn(process, "constrainedMemory").mockReturnValue(limit);
    const before = process.env.FULL_TESTS;
    if (full) process.env.FULL_TESTS = "1";
    try {
      jest.isolateModules(() => {
        jest.doMock("node:os", () => ({ totalmem: () => 128 * GB, availableParallelism: () => 16 }));
        const { refuseWholeSuite } = require("../../../scripts/test-workers.cjs");
        try {
          refuseWholeSuite(args, "pnpm exec jest <file>");
        } catch (error) {
          threw = /whole test suite/.test(error.message);
        }
      });
    } finally {
      constrained.mockRestore();
      jest.dontMock("node:os");
      if (before === undefined) delete process.env.FULL_TESTS;
      else process.env.FULL_TESTS = before;
    }
    return threw;
  }

  test("is refused, with flags or without", () => {
    expect(refused([])).toBe(true);
    expect(refused(["--silent", "--maxWorkers=3"])).toBe(true);
    expect(refused(["--maxWorkers", "2"])).toBe(true);
  });

  test("runs when it names a file or a filter, when asked for on purpose, and on any other computer", () => {
    expect(refused(["__tests__/a.test.ts"])).toBe(false);
    expect(refused(["-t", "a name"])).toBe(false);
    expect(refused(["--testPathPattern=sameSpot"])).toBe(false);
    expect(refused(["--listTests"])).toBe(false);
    expect(refused([], { full: true })).toBe(false);
    expect(refused([], { limit: 0 })).toBe(false);
  });
});
