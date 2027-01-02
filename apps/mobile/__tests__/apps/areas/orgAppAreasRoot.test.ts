/**
 * @jest-environment jsdom
 */

/**
 * An Areas folder kept inside another folder is still found. The listings learn a folder's job from its parent's listing,
 * so with `organization/` never opened they answer `areas`: the chart drew every position with no area (2026-12-25).
 */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const CHART = {
  version: 1,
  chart: {
    positions: [
      { id: "pos-1", title: "Company lead", kind: "human", actor: "ada", parent: null, areas: [] },
      { id: "pos-2", title: "CTO", kind: "bot", actor: "bo", parent: "pos-1", areas: ["devops"] },
    ],
    links: [],
    rules: [],
    authorizedHumans: {},
  },
};
const mockMetrics = [{ path: "data/metrics/weekly-deploys.md", slug: "weekly-deploys", name: "Weekly deploys", short: "Deploys", formula: "count(github/runs.sha)", every: "7 days", parsed: { ok: false, message: "" } }];
let mockAnswer: Record<string, unknown> = CHART;
const mockMint = async () => ({ accessToken: "t" });
jest.mock("../../../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
jest.mock("../../../../../packages/organization/screens/office/useOrgLiveIO", () => ({ useOrgLiveIO: () => undefined }));
const mockPeople = new Map<string, string>();
jest.mock("../../../../../packages/organization/screens/page/peopleNames", () => ({ usePeopleNames: () => mockPeople }));
jest.mock("../../../../../packages/organization/screens/settings/projectAuthority", () => ({ ...(jest.requireActual("../../../../../packages/organization/screens/settings/projectAuthority") as object), requestAuthority: async () => mockAnswer }));
jest.mock("../../../features/console/files/folderPage/areas/useWorkspaceMetrics", () => ({
  trackedMetrics: () => [],
  useWorkspaceMetrics: () => ({ metrics: { known: true, metrics: mockMetrics, readings: new Map(), worked: new Map(), uses: new Map(), newest: new Map(), sources: [], settled: true } }),
}));
jest.mock("../../../features/console/files/folderPage/areas/useReadings", () => ({ useReadings: () => new Map() }));

import { useOrgData, type OrgData } from "../../../../../packages/organization/screens/app/useOrgData";

const note = (path: string, properties: Record<string, unknown>) => ({ path, name: "about.md", properties, lede: "" });
const NOTES = [note("organization/areas/about.md", { metrics: ["Active humans · target 100"] }), note("organization/areas/devops/about.md", { metrics: ["Weekly deploys · target 5"] })];
const host = { source: { load: async () => null, loadAbouts: async (folder: string) => ({ complete: true, notes: NOTES.filter(({ path }) => path.startsWith(`${folder}/`)) }) } } as never;

let root: Root | null = null;
afterEach(() => act(() => root?.unmount()));

async function read(): Promise<OrgData> {
  let last: OrgData | null = null;
  function Probe() {
    last = useOrgData({ id: "w", slug: "team" }, host, undefined);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(createElement(Probe)));
  await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
  return last!;
}

test("the chart's own answer says where the Areas folder is", async () => {
  mockAnswer = { ...CHART, areasRoot: "organization/areas" };
  const { read: got } = await read();
  if (got.kind !== "ready") throw new Error(got.kind);
  expect(got.model.root).toBe("organization/areas");
  expect(got.model.areas.map((area) => [area.id, area.seat, area.metrics.map((metric) => metric.name)])).toEqual([
    ["organization/areas", "pos-1", ["Active humans"]],
    ["organization/areas/devops", "pos-2", ["Weekly deploys"]],
  ]);
});

test("a metric carries what its own note says: its short name, its formula and where it is", async () => {
  mockAnswer = { ...CHART, areasRoot: "organization/areas" };
  const { read: got, metricNames, reading } = await read();
  if (got.kind !== "ready") throw new Error(got.kind);
  const [humans, deploys] = got.model.areas.map((area) => area.metrics[0]);
  expect(deploys).toMatchObject({ short: "Deploys", formula: "count(github/runs.sha)", every: "7 days", note: "data/metrics/weekly-deploys.md" });
  expect(humans).toMatchObject({ short: "", note: null });
  expect(metricNames).toEqual(["Weekly deploys"]);
  // Every card asks each time it is drawn, so a reading is worked out once.
  expect(reading(deploys!)).not.toBeNull();
  expect(reading(deploys!)).toBe(reading(deploys!));
});

test("an older gateway's answer falls back to what the listings say", async () => {
  mockAnswer = CHART;
  const { read: got } = await read();
  if (got.kind !== "ready") throw new Error(got.kind);
  expect(got.model.root).toBe("areas");
});
