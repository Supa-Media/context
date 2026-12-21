/**
 * Stable module ids (SUPA-272, Instant pages B): the same path gets the same id whatever order a build meets it in,
 * so a library's bytes, and the vendor chunk's name, do not change when only app code does.
 */

import { describe, expect, test } from "@jest/globals";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { stableModuleIdFactory, preferredId, ID_SPACE } = require("../scripts/stableModuleId.js") as {
  stableModuleIdFactory: (root: string) => (modulePath: string | null) => number;
  preferredId: (root: string, modulePath: string) => number;
  ID_SPACE: number;
};

const ROOT = "/build/apps/mobile";
const LIBS = [
  "/build/node_modules/.pnpm/react@19.1.0/node_modules/react/index.js",
  "/build/node_modules/.pnpm/react-dom@19.1.0/node_modules/react-dom/client.js",
  "/build/node_modules/.pnpm/convex@1.0.0/node_modules/convex/dist/esm/react/index.js",
];

describe("stableModuleIdFactory", () => {
  test("a library keeps its id when an app file is added before it", () => {
    const before = stableModuleIdFactory(ROOT);
    const ids = LIBS.map((lib) => before(lib));
    const after = stableModuleIdFactory(ROOT);
    after(`${ROOT}/features/new/AddedToday.tsx`);
    after(`${ROOT}/app/(app)/_layout.tsx`);
    expect(LIBS.map((lib) => after(lib))).toEqual(ids);
  });

  test("the same path gets the same id on another machine's checkout", () => {
    const here = stableModuleIdFactory("/home/runner/work/context/context/apps/mobile");
    const there = stableModuleIdFactory("/tmp/checkout/apps/mobile");
    expect(here("/home/runner/work/context/context/node_modules/react/index.js")).toBe(there("/tmp/checkout/node_modules/react/index.js"));
  });

  test("ids are whole numbers under the id space, one per path, and asked twice gives the same", () => {
    const id = stableModuleIdFactory(ROOT);
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i += 1) {
      const value = id(`${ROOT}/m${i}.js`);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(ID_SPACE);
      seen.add(value);
    }
    expect(seen.size).toBe(5000);
    expect(id(`${ROOT}/m42.js`)).toBe(id(`${ROOT}/m42.js`));
  });

  test("two paths that hash alike still get different ids", () => {
    const id = stableModuleIdFactory(ROOT);
    // Find a real collision in the id space by brute force over short names.
    const byId = new Map<number, string>();
    let pair: [string, string] | null = null;
    for (let i = 0; pair === null && i < 200_000; i += 1) {
      const name = `c${i}.js`;
      const want = preferredId(ROOT, `${ROOT}/${name}`);
      const other = byId.get(want);
      if (other !== undefined) pair = [other, name];
      else byId.set(want, name);
    }
    expect(pair).not.toBeNull();
    const [first, second] = pair!;
    const a = id(`${ROOT}/${first}`);
    const b = id(`${ROOT}/${second}`);
    expect(a).not.toBe(b);
    expect(a).toBe(preferredId(ROOT, `${ROOT}/${first}`));
  });
});
