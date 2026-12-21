/**
 * S5 of the app code split (SUPA-224): with `EXPO_PUBLIC_CODE_SPLIT` on, the
 * signed-in shell fetches the folder and note views' chunk on idle. With it
 * off (every shipped build) there is no loader and nothing is fetched.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

const {
  loadWorkspaceViews,
  scheduleWorkspacePrefetch,
  WORKSPACE_PREFETCH_TIMEOUT_MS,
} = require("../features/console/files/prefetchWorkspaceViews") as typeof import("../features/console/files/prefetchWorkspaceViews");

type G = Record<string, unknown>;
const g = globalThis as unknown as G;
const saved = { ric: g.requestIdleCallback, cic: g.cancelIdleCallback };
afterEach(() => {
  g.requestIdleCallback = saved.ric;
  g.cancelIdleCallback = saved.cic;
});

describe("workspace views prefetch", () => {
  test("flag off: no loader, so nothing is scheduled", () => {
    expect(process.env.EXPO_PUBLIC_CODE_SPLIT).toBeUndefined();
    expect(loadWorkspaceViews).toBeNull();
    const ric = jest.fn();
    g.requestIdleCallback = ric;
    scheduleWorkspacePrefetch(loadWorkspaceViews, true)();
    expect(ric).not.toHaveBeenCalled();
  });

  test("native: never prefetches", () => {
    const ric = jest.fn();
    g.requestIdleCallback = ric;
    const load = jest.fn(async () => ({}));
    scheduleWorkspacePrefetch(load, false);
    expect(ric).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  test("web with a loader: loads on idle, with the timeout", () => {
    let idle: (() => void) | undefined;
    const ric = jest.fn((cb: () => void, _opts: unknown) => { idle = cb; return 9; });
    g.requestIdleCallback = ric;
    const load = jest.fn(async () => ({}));
    scheduleWorkspacePrefetch(load, true);
    expect(load).not.toHaveBeenCalled();
    expect(ric).toHaveBeenCalledWith(expect.any(Function), { timeout: WORKSPACE_PREFETCH_TIMEOUT_MS });
    idle?.();
    expect(load).toHaveBeenCalledTimes(1);
  });

  test("a failed prefetch is dropped quietly", async () => {
    let idle: (() => void) | undefined;
    g.requestIdleCallback = jest.fn((cb: () => void) => { idle = cb; return 1; });
    const failure = Promise.reject(new Error("chunk gone"));
    const load = jest.fn(() => failure);
    scheduleWorkspacePrefetch(load, true);
    idle?.();
    await expect(failure).rejects.toThrow("chunk gone");
    await Promise.resolve();
  });

  test("signing out before idle cancels it", () => {
    const cic = jest.fn();
    g.requestIdleCallback = jest.fn(() => 4);
    g.cancelIdleCallback = cic;
    const load = jest.fn(async () => ({}));
    scheduleWorkspacePrefetch(load, true)();
    expect(cic).toHaveBeenCalledWith(4);
    expect(load).not.toHaveBeenCalled();
  });
});

/**
 * Instant pages (SUPA-272): with `app.instant-pages` on, the download starts
 * at once, beside sign-in, instead of waiting for an idle moment after it.
 */
describe("workspace views prefetch at boot", () => {
  test("now: loads at once, without asking for an idle moment", () => {
    const ric = jest.fn();
    g.requestIdleCallback = ric;
    const load = jest.fn(async () => ({}));
    scheduleWorkspacePrefetch(load, true, true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(ric).not.toHaveBeenCalled();
  });

  test("now on native: still never prefetches", () => {
    const load = jest.fn(async () => ({}));
    scheduleWorkspacePrefetch(load, false, true);
    expect(load).not.toHaveBeenCalled();
  });

  test("now with no loader (code split off): nothing", () => {
    expect(() => scheduleWorkspacePrefetch(null, true, true)()).not.toThrow();
  });

  test("now: a failed load is dropped quietly", async () => {
    const load = jest.fn(() => Promise.reject(new Error("chunk gone")));
    expect(() => scheduleWorkspacePrefetch(load, true, true)).not.toThrow();
    expect(load).toHaveBeenCalledTimes(1);
    // An unhandled rejection would fail the run here.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  test("the rollback flag is in code and on by default", () => {
    const { FLAGS } = require("@context/shared/src/flags.cjs") as { FLAGS: Record<string, { defaultOn?: boolean }> };
    const { INSTANT_PAGES_FLAG } = require("../features/console/files/prefetchWorkspaceViews") as typeof import("../features/console/files/prefetchWorkspaceViews");
    expect(FLAGS[INSTANT_PAGES_FLAG]?.defaultOn).toBe(true);
  });
});
