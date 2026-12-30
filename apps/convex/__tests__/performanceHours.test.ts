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

test("malformed analytics only degrades the performance report", async () => {
  const { usageTimings } = await import("../functions/lib/usagePeopleTimings");
  const timings = await usageTimings({ CLOUDFLARE_ANALYTICS_TOKEN: "test", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "a".repeat(32) }, now,
    async (_url, init) => Response.json({ data: String(init?.body).includes("context_calls") ? [null] : [] }), now);
  expect(timings.performance?.error).toBeTruthy();
  expect(timings.error).toBeNull();
});

test("release comparisons require sufficient adjacent samples and a version change, with no raw version exported", () => {
  const before = { ...base, timestamp: "2026-12-29 20:30:00", build: "a".repeat(36) };
  const after = { ...base, ms: 201, build: "b".repeat(36) };
  const points = [...Array(20).fill(before), ...Array(19).fill(after)];
  expect(performanceHours(points, now).rows?.some(r => r.action === "release")).toBe(false);
  const report = performanceHours([...points, after, { ...base, name: "page-root", state: "failed" }], now);
  expect(report.rows?.find(r => r.action === "release")).toMatchObject({ n: 1, failed: 1 });
  expect(report.rows?.find(r => r.action === "blank")).toMatchObject({ n: 2, failed: 2 });
  expect(JSON.stringify(report)).not.toContain(before.build);
});
