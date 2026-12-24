/**
 * Library module ids must not move when app modules are added (instant pages,
 * SUPA-272, B): the web export's `__vendor.js` is named by a hash of its code,
 * and that code names modules by id.
 */
import { describe, expect, it } from "@jest/globals";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createLibraryStableModuleIdFactory, LIBRARY_BASE } = require("../stableModuleIds");

const ROOT = "/repo";
const lib = (name: string) => `${ROOT}/node_modules/.pnpm/${name}@1.0.0/node_modules/${name}/index.js`;
const app = (name: string) => `${ROOT}/apps/mobile/${name}.tsx`;

describe("library-stable module ids", () => {
  it("gives a library the same id however many app modules come first", () => {
    const before = createLibraryStableModuleIdFactory(ROOT);
    before(app("a"));
    const id1 = before(lib("react"));

    const after = createLibraryStableModuleIdFactory(ROOT);
    after(app("a"));
    after(app("b"));
    after(app("c"));
    const id2 = after(lib("react"));

    expect(id2).toBe(id1);
    expect(id1).toBeGreaterThanOrEqual(LIBRARY_BASE);
  });

  it("does not depend on the machine's checkout path", () => {
    const here = createLibraryStableModuleIdFactory("/a/repo");
    const there = createLibraryStableModuleIdFactory("/b/other");
    expect(here("/a/repo/node_modules/x/index.js")).toBe(there("/b/other/node_modules/x/index.js"));
  });

  it("numbers app modules from 0, below every library id", () => {
    const ids = createLibraryStableModuleIdFactory(ROOT);
    expect(ids(app("a"))).toBe(0);
    ids(lib("react"));
    expect(ids(app("b"))).toBe(1);
    expect(ids(app("a"))).toBe(0);
  });

  it("never gives two modules the same id", () => {
    const ids = createLibraryStableModuleIdFactory(ROOT);
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) {
      const id = ids(lib(`pkg${i}`));
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }
  });
});
