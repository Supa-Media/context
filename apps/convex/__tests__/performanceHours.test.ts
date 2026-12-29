import { expect, test } from "vitest";
import { performanceHours, performanceWindow } from "../functions/lib/performanceHours";

const now = Date.parse("2026-12-29T22:06:00Z");
const base = { timestamp: "2026-12-29 21:59:59", kind: "wait", name: "tap-frame", platform: "ios", state: "ok", weight: "2", ms: "200" };

test("closed hours count weighted hits, stops and frozen taps, with durations for successes only", () => {
  const points = [base, { ...base, weight: 1, ms: 501 }, { ...base, state: "stopped" }, { ...base, state: "left" },
    { ...base, timestamp: "2026-12-29 22:00:00" }, { ...base, platform: "unexpected" }, { ...base, name: "private" }];
  const result = performanceHours(points, now);
  expect(result.rows).toHaveLength(2);
  expect(result.rows?.[1]).toMatchObject({ platform: "all", samples: 3, n: 5, hits: 2, failed: 2, frozen: 1, p50: "200", p95: "501" });
  expect(performanceHours(points.filter(p => p.timestamp === base.timestamp), now + 3600000)).toEqual(result);
  expect(performanceHours([], now)).toEqual({ rows: [] });
  expect(performanceHours("private", now).error).toBeTruthy();
  expect(performanceHours(Array(20001).fill(base), now).rows).toBeUndefined();
});

test("only fixed action names leave the deployment", () => {
  expect(performanceWindow(now, "staging").query).toContain("context_calls_staging");
  const result = performanceHours([{ ...base, kind: "open", name: "/note/private" }, { ...base, name: "mail-saved", state: "failed" }], now);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(result.rows?.[0]?.action).toBe("notes");
  expect(result.rows?.[2]).toMatchObject({ action: "saved", p95: "", hits: 0 });
});
