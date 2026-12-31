/**
 * The Areas page's readings from the gateway (`areas/gatewayReadings.ts`, `apps/mcp/src/live/metricsRoute.js`): the
 * page reads no sheet for a metric the gateway works out (Dev, 2026-12-01: the Areas page loads "super slow").
 *
 * SABOTAGE: drop the `version !== METRICS_VERSION` check in `readingsAnswer` → "another version is not read" fails;
 * make `askReadings` return the body on 409 → "a workspace not in its object" fails; let `useDataWorkspace` keep a
 * sheet-only metric with `elsewhere` → "a metric that reads only sheets is worked out elsewhere" fails.
 */

import { describe, expect, test } from "@jest/globals";
import { askEveryReading, askReadings, MAX_METRICS, METRICS_VERSION, readingsAnswer, workedOf } from "../../../features/console/files/folderPage/areas/gatewayReadings";
import { metricOf } from "../../../features/console/files/data/metrics";
import type { ListNote } from "../../../features/console/files/listBlock/model";

const REVENUE = metricOf({ path: "data/metrics/revenue.md", properties: { metric: "Revenue", formula: "sum(stripe/revenue.amount)", format: "$0.00" } } as ListNote);
const answer = {
  kind: "metricReadings",
  version: METRICS_VERSION,
  complete: true,
  readings: [
    { path: "data/metrics/revenue.md", found: true, latest: { value: 612, status: "ok" }, now: false, periods: [{ from: "2026-11-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z", value: 612, status: "ok" }], newest: 1_764_000_000_000 },
    { path: "data/metrics/held.md", found: true, latest: { value: null, status: "hidden" }, now: false, periods: [], newest: null },
    { path: "data/metrics/gone.md", found: false },
  ],
};

describe("the gateway's metric readings", () => {
  test("each reading is read as the page draws it, a hidden one and a missing one as Hidden", () => {
    const readings = readingsAnswer(answer)!;
    expect(workedOf(REVENUE, readings.get("data/metrics/revenue.md")!)).toEqual({ latest: { value: 612, status: "ok" }, now: false, periods: answer.readings[0]!.periods, shown: "$612.00" });
    expect(readings.get("data/metrics/revenue.md")?.newest).toBe(1_764_000_000_000);
    expect(workedOf(REVENUE, readings.get("data/metrics/held.md")!).shown).toBe("Hidden");
    expect(readings.get("data/metrics/gone.md")).toBeNull();
    expect(workedOf(REVENUE, null).latest.status).toBe("hidden");
  });

  test("every metric is asked for, however many there are, and none where one batch does not come", async () => {
    const paths = Array.from({ length: MAX_METRICS + 16 }, (_, n) => `data/metrics/m${n}.md`);
    const asked: number[] = [];
    let refuse = false;
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      const { metrics } = JSON.parse(init.body) as { metrics: string[] };
      asked.push(metrics.length);
      if (refuse && metrics.length < MAX_METRICS) return { status: 503, json: async () => ({}) };
      return { status: 200, json: async () => ({ ...answer, readings: metrics.map((path) => ({ path, found: false })) }) };
    }) as unknown as typeof fetch;
    const ask = () => askEveryReading({ url: "https://gateway.test/files/metrics", paths, token: async () => "t", fetchImpl, busyWaitMs: 0 });
    expect([...((await ask()) as Map<string, unknown>).keys()]).toEqual(paths);
    expect(asked).toEqual([MAX_METRICS, 16]);
    refuse = true;
    expect(await ask()).toBeNull();
  });

  test("another version is not read", () => {
    expect(readingsAnswer({ ...answer, version: METRICS_VERSION + 1 })).toBeNull();
    expect(readingsAnswer({ ...answer, kind: "mailNotes" })).toBeNull();
  });

  test("an ask names the paths and version; a refused token is minted again once", async () => {
    const sent: unknown[] = [];
    let calls = 0;
    const fetchImpl = (async (_url: string, init: { body: string; headers: Record<string, string> }) => {
      calls += 1;
      sent.push(JSON.parse(init.body));
      if (init.headers.authorization === "Bearer old") return { status: 401, json: async () => ({}) };
      return { status: 200, json: async () => answer };
    }) as unknown as typeof fetch;
    const token = async (refresh: false | { rejected: string }) => (refresh === false ? "old" : "new");
    const readings = await askReadings({ url: "https://gateway.test/files/metrics", paths: ["data/metrics/revenue.md"], token, fetchImpl });
    expect(readings instanceof Map && readings.size).toBe(3);
    expect(calls).toBe(2);
    expect(sent[0]).toEqual({ version: METRICS_VERSION, metrics: ["data/metrics/revenue.md"] });
  });

  // SABOTAGE: drop the 503 branch in `askReadings` → this fails.
  test("a busy workspace is asked once more, and no more than that", async () => {
    let calls = 0;
    let busy = 1;
    const fetchImpl = (async () => {
      calls += 1;
      return calls <= busy ? { status: 503, json: async () => ({ error: "workspace_busy" }) } : { status: 200, json: async () => answer };
    }) as unknown as typeof fetch;
    const ask = () => askReadings({ url: "https://gateway.test/files/metrics", paths: ["data/metrics/revenue.md"], token: async () => "t", fetchImpl, busyWaitMs: 0 });
    expect((await ask()) instanceof Map).toBe(true);
    expect(calls).toBe(2);
    calls = 0;
    busy = 9;
    expect(await ask()).toBeNull();
    expect(calls).toBe(2);
  });

  test("a workspace not in its object, and a failed ask, leave the page to work the metrics out itself", async () => {
    const token = async () => "t";
    const refused = (async () => ({ status: 409, json: async () => ({ error: "not_object" }) })) as unknown as typeof fetch;
    expect(await askReadings({ url: "https://gateway.test/files/metrics", paths: ["data/metrics/revenue.md"], token, fetchImpl: refused })).toBe("not_served");
    const broken = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await askReadings({ url: "https://gateway.test/files/metrics", paths: ["data/metrics/revenue.md"], token, fetchImpl: broken })).toBeNull();
  });
});
