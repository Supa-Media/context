/**
 * S4 of the app code split (SUPA-224): with `EXPO_PUBLIC_CODE_SPLIT` on, the
 * telemetry SDKs start on idle after the first screen; with it off (every
 * shipped build) they start at once, exactly as before.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("../features/observability/client", () => ({
  initObservability: jest.fn(), trackActive: jest.fn(), trackScreen: jest.fn(),
}));
jest.mock("expo-router", () => ({ usePathname: () => "/" }));

const { scheduleObservabilityStart, OBSERVABILITY_IDLE_TIMEOUT_MS } =
  require("../features/observability/Observability") as typeof import("../features/observability/Observability");

type G = Record<string, unknown>;
const g = globalThis as unknown as G;
const saved = { ric: g.requestIdleCallback, cic: g.cancelIdleCallback, raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame };

afterEach(() => {
  g.requestIdleCallback = saved.ric;
  g.cancelIdleCallback = saved.cic;
  g.requestAnimationFrame = saved.raf;
  g.cancelAnimationFrame = saved.caf;
  jest.useRealTimers();
});

describe("scheduleObservabilityStart", () => {
  test("flag off: starts at once and never waits for idle", () => {
    const ric = jest.fn();
    g.requestIdleCallback = ric;
    const start = jest.fn();
    scheduleObservabilityStart(start, false);
    expect(start).toHaveBeenCalledTimes(1);
    expect(ric).not.toHaveBeenCalled();
  });

  test("the default is off when the flag is unset", () => {
    expect(process.env.EXPO_PUBLIC_CODE_SPLIT).toBeUndefined();
    const start = jest.fn();
    scheduleObservabilityStart(start);
    expect(start).toHaveBeenCalledTimes(1);
  });

  test("flag on: starts on idle, with a timeout so a busy page still starts", () => {
    let idle: (() => void) | undefined;
    const ric = jest.fn((cb: () => void, _opts: unknown) => { idle = cb; return 7; });
    const cic = jest.fn();
    g.requestIdleCallback = ric;
    g.cancelIdleCallback = cic;
    const start = jest.fn();
    scheduleObservabilityStart(start, true);
    expect(start).not.toHaveBeenCalled();
    expect(ric).toHaveBeenCalledWith(start, { timeout: OBSERVABILITY_IDLE_TIMEOUT_MS });
    idle?.();
    expect(start).toHaveBeenCalledTimes(1);
  });

  test("flag on: unmounting before idle cancels the start", () => {
    const cic = jest.fn();
    g.requestIdleCallback = jest.fn(() => 7);
    g.cancelIdleCallback = cic;
    const start = jest.fn();
    scheduleObservabilityStart(start, true)();
    expect(cic).toHaveBeenCalledWith(7);
    expect(start).not.toHaveBeenCalled();
  });

  test("flag on without requestIdleCallback (Safari): starts after a frame", () => {
    jest.useFakeTimers();
    g.requestIdleCallback = undefined;
    let frame: (() => void) | undefined;
    g.requestAnimationFrame = jest.fn((cb: () => void) => { frame = cb; return 3; });
    g.cancelAnimationFrame = jest.fn();
    const start = jest.fn();
    scheduleObservabilityStart(start, true);
    expect(start).not.toHaveBeenCalled();
    frame?.();
    jest.runAllTimers();
    expect(start).toHaveBeenCalledTimes(1);
  });
});
