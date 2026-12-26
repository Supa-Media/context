/** How many workers these tests take on a computer with this much memory and this many processors (`jest.config.js`). */
const GB = 1024 ** 3;

function workersOn({ limit, total, processors }) {
  let config;
  const constrained = jest.spyOn(process, "constrainedMemory").mockReturnValue(limit);
  try {
    jest.isolateModules(() => {
      jest.doMock("node:os", () => ({ totalmem: () => total, availableParallelism: () => processors }));
      config = require("../jest.config.js");
    });
  } finally {
    constrained.mockRestore();
    jest.dontMock("node:os");
  }
  return config.maxWorkers;
}

test("a box with little memory on a big server gets a worker for each GB, not for each processor", () => {
  expect(workersOn({ limit: 6 * GB, total: 128 * GB, processors: 16 })).toBe(6);
});

test("a computer with memory to spare keeps Jest's own number, and the smallest still gets one", () => {
  expect(workersOn({ limit: 0, total: 32 * GB, processors: 10 })).toBe(9);
  expect(workersOn({ limit: 0.5 * GB, total: 8 * GB, processors: 1 })).toBe(1);
});
