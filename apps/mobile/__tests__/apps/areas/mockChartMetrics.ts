import { jest } from "@jest/globals";

const mockMetrics = [{ path: "data/metrics/weekly-deploys.md", slug: "weekly-deploys", name: "Weekly deploys", short: "Deploys", formula: "count(github/runs.sha)", every: "7 days", parsed: { ok: false, message: "" } }];
jest.mock("../../../features/console/files/folderPage/areas/useWorkspaceMetrics", () => ({
  trackedMetrics: () => [],
  useWorkspaceMetrics: () => ({ metrics: { known: true, metrics: mockMetrics, readings: new Map(), worked: new Map(), uses: new Map(), newest: new Map(), sources: [], settled: true } }),
}));
jest.mock("../../../features/console/files/folderPage/areas/useReadings", () => ({ useReadings: () => new Map() }));
