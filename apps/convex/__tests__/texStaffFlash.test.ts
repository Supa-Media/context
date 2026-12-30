import { expect, test } from "vitest";
import { writingCostMicroUsd } from "../functions/lib/jev/meter";

test("Tex staff Flash prices uncached, cached and output tokens separately", () => {
  const model = "deepseek/deepseek-v4.1-flash-1214";
  expect(writingCostMicroUsd({ model, input: 1_000_000, cacheRead: 1_000_000, output: 1_000_000 })).toBe(54_900 + 1_098 + 219_600);
});
