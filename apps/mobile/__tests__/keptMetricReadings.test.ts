/**
 * @jest-environment jsdom
 */

/**
 * A metric's last reading is drawn while a new one is asked for, and an open page asks again by itself (Seyi,
 * 2026-12-25: "will the metrics load fast btw?", "theres no way to have live metrics?").
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MetricNote } from "../features/console/files/data/metrics";
import type { GatewayReading } from "../features/console/files/folderPage/areas/gatewayReadings";

const DEPLOYS = { path: "data/metrics/deploys.md", name: "Weekly deploys", formula: "count(github/runs.sha)", every: "7 days", on: "", format: "0" } as unknown as MetricNote;
let mockElsewhere: readonly MetricNote[] = [DEPLOYS];
const mockWaiting: ((answer: Map<string, GatewayReading | null> | null) => void)[] = [];
const mockMint = async () => ({ accessToken: "t" });
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
jest.mock("../features/console/files/jobIcons/jobFoldersNow", () => ({ dataFolderNow: () => "data", areasFolderNow: () => "areas" }));
const mockNone = new Map();
jest.mock("../features/console/files/data/useDataWorkspace", () => ({
  useDataWorkspace: () => ({ sources: [], metrics: mockElsewhere, uses: mockNone, sheets: mockNone, worked: mockNone, settled: true, notes: [], elsewhere: mockElsewhere }),
}));
jest.mock("../features/console/files/folderPage/areas/gatewayReadings", () => ({
  ...(jest.requireActual("../features/console/files/folderPage/areas/gatewayReadings") as object),
  metricsUrl: () => "https://gateway.test/files/metrics",
  askEveryReading: () => new Promise((done) => mockWaiting.push(done as never)),
}));

import { forgetReadings, keptReadings } from "../features/console/files/folderPage/areas/keptReadings";
import { READ_AGAIN_MS } from "../features/console/files/folderPage/areas/useReadAgain";
import { useWorkspaceMetrics } from "../features/console/files/folderPage/areas/useWorkspaceMetrics";

const ONLY = new Set(["weekly deploys"]);
const reading = (value: number) => new Map([[DEPLOYS.path, { latest: { value, status: "ok" }, now: false, periods: [], newest: null } as GatewayReading]]);

let root: Root | null = null;
let shown: { value: number | null | undefined; settled: boolean };
async function open(workspaceId = "w1"): Promise<void> {
  function Probe() {
    const { metrics } = useWorkspaceMetrics({} as never, { listingOf: () => undefined, loadListing: () => {} }, ONLY, workspaceId);
    shown = { value: metrics.worked.get(DEPLOYS.path)?.latest.value, settled: metrics.settled };
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(createElement(Probe)));
}
const close = () => act(() => root?.unmount());
const answer = (value: Map<string, GatewayReading | null> | null) => act(async () => mockWaiting.shift()!(value));

beforeEach(() => {
  jest.useFakeTimers();
  mockWaiting.length = 0;
  mockElsewhere = [DEPLOYS];
  forgetReadings();
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

test("a page opened again draws the last reading until the new one comes", async () => {
  await open();
  expect(shown).toEqual({ value: undefined, settled: false });
  await answer(reading(5));
  expect(shown).toEqual({ value: 5, settled: true });
  close();
  await open();
  expect(shown).toEqual({ value: 5, settled: false });
  await answer(reading(6));
  expect(shown).toEqual({ value: 6, settled: true });
});

test("another workspace, and a metric worked out another way since, draw nothing kept", async () => {
  await open();
  await answer(reading(5));
  close();
  await open("w2");
  expect(shown.value).toBeUndefined();
  close();
  mockElsewhere = [{ ...DEPLOYS, formula: "count(github/deploys.sha)" }];
  await open();
  expect(shown.value).toBeUndefined();
});

test("an open page asks again, and an ask that does not come leaves what is drawn", async () => {
  await open();
  await answer(reading(5));
  expect(mockWaiting).toHaveLength(0);
  await act(async () => void jest.advanceTimersByTime(READ_AGAIN_MS));
  expect(mockWaiting).toHaveLength(1);
  expect(shown).toEqual({ value: 5, settled: true });
  await answer(null);
  expect(shown).toEqual({ value: 5, settled: true });
  await act(async () => void jest.advanceTimersByTime(READ_AGAIN_MS));
  await answer(reading(7));
  expect(shown.value).toBe(7);
});

test("signing out forgets them, and an answer that comes after is not kept", async () => {
  await open();
  forgetReadings();
  await answer(reading(5));
  expect(keptReadings("w1", [DEPLOYS])).toBeNull();
});
