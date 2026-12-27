/**
 * @jest-environment jsdom
 */

/**
 * The org chart behind the Projects page's Leads and Areas, as it is read, kept and forgotten
 * (`projects/useLeadChart.ts`). What the page makes of it is in `projectFocus.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { forgetPageCache } from "../features/console/files/folderPage/pageCache";
import type { LeadChart } from "../features/console/files/folderPage/projects/projectLeads";
import { CHART_FRESH_MS, CHART_WAIT_MS, forgetLeadCharts, useLeadChart, type LeadChartRead } from "../features/console/files/folderPage/projects/useLeadChart";

const CHART: LeadChart = { root: "company/areas", positions: [{ id: "pos-1", title: "Head", parent: null, actor: "ada", kind: "bot", areas: [""] }] };

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  forgetLeadCharts();
});

async function render(node: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(() => act(() => root.unmount()));
  await act(async () => root.render(node));
}

describe("reading the chart", () => {
  const seen: string[] = [];
  function Probe({ read, workspaceId, enabled = true }: { read?: LeadChartRead; workspaceId: string; enabled?: boolean }) {
    const { chart, known } = useLeadChart(read, workspaceId, enabled);
    seen.push(`${known ? "known" : "asking"}:${chart?.root ?? "none"}`);
    return null;
  }
  beforeEach(() => void (seen.length = 0));

  // Sabotage: keep one chart for every workspace and the second starts from the first's.
  test("kept for its own workspace", async () => {
    const read: LeadChartRead = async () => CHART;
    await render(createElement(Probe, { read, workspaceId: "w1" }));
    expect([seen[0], seen.at(-1)]).toEqual(["asking:none", "known:company/areas"]);
    seen.length = 0;
    await render(createElement(Probe, { read, workspaceId: "w1" }));
    expect(seen[0]).toBe("known:company/areas");
    seen.length = 0;
    await render(createElement(Probe, { read: () => new Promise<LeadChart>(() => {}), workspaceId: "w2" }));
    expect(seen).toEqual(["asking:none"]);
  });

  test("a refused read leaves the list whole, and a page that isn't the Projects List asks nothing", async () => {
    await render(createElement(Probe, { read: async () => Promise.reject(new Error("no")), workspaceId: "w1" }));
    expect(seen.at(-1)).toBe("known:none");
    let asked = 0;
    await render(createElement(Probe, { read: async () => ((asked += 1), CHART), workspaceId: "w1", enabled: false }));
    expect(asked).toBe(0);
  });

  // Sabotage: key what is kept by workspace alone and the second account sees the first one's chart.
  test("signing out forgets it: the next account, refused, has no chart", async () => {
    await render(createElement(Probe, { read: async () => CHART, workspaceId: "w1" }));
    expect(seen.at(-1)).toBe("known:company/areas");
    roots.pop()!();
    forgetPageCache();
    seen.length = 0;
    await render(createElement(Probe, { read: async () => Promise.reject(new Error("refused")), workspaceId: "w1" }));
    expect(seen[0]).toBe("asking:none");
    expect(seen.at(-1)).toBe("known:none");
    expect(seen.join()).not.toContain("company/areas");
  });

  // Sabotage: keep an answer whatever has been forgotten since it was asked for.
  test("an answer that lands after signing out is dropped", async () => {
    let answer: (chart: LeadChart) => void = () => undefined;
    await render(createElement(Probe, { read: () => new Promise<LeadChart>((done) => (answer = done)), workspaceId: "w1" }));
    forgetPageCache();
    await act(async () => answer(CHART));
    seen.length = 0;
    await render(createElement(Probe, { read: async () => Promise.reject(new Error("refused")), workspaceId: "w1" }));
    expect(seen.join()).not.toContain("company/areas");
  });

  describe("on the clock", () => {
    beforeEach(() => void jest.useFakeTimers());
    afterEach(() => void jest.useRealTimers());
    const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

    // Sabotage: wait for the answer alone and a read that never answers hides every project.
    test("a slow read holds the list for a moment only, and still counts when it lands", async () => {
      let answer: (chart: LeadChart) => void = () => undefined;
      await render(createElement(Probe, { read: () => new Promise<LeadChart>((done) => (answer = done)), workspaceId: "w1" }));
      await pass(CHART_WAIT_MS - 1);
      expect(seen.at(-1)).toBe("asking:none");
      await pass(1);
      expect(seen.at(-1)).toBe("known:none");
      await act(async () => answer(CHART));
      expect(seen.at(-1)).toBe("known:company/areas");
    });

    // Sabotage: ask on every opening and the gateway reads the whole chart each time.
    test("a recent chart is not asked for again; an old one is", async () => {
      let asked = 0;
      const read: LeadChartRead = async () => ((asked += 1), CHART);
      const open = async () => {
        await render(createElement(Probe, { read, workspaceId: "w1" }));
        roots.pop()!();
      };
      await open();
      await pass(CHART_FRESH_MS - 1);
      await open();
      expect(asked).toBe(1);
      await pass(1);
      await open();
      expect(asked).toBe(2);
    });
  });
});
