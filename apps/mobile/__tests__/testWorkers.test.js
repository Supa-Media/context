/** How many workers these tests take on a computer with this much memory and this many processors (`scripts/test-workers.cjs`). */
const GB = 1024 ** 3;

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
