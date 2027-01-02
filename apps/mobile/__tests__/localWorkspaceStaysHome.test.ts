/** @jest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any -- a console cut down to what these hooks read */
/** Everything beside a note that asks the cloud about it by path asks nothing for a workspace on a Mac (SUPA-544). */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let mockData: any;
const mockMint = jest.fn(async () => ({ accessToken: "t", scopes: [] }));
jest.mock("../features/console/ConsoleDataContext", () => ({ useOptionalConsoleData: () => mockData }));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
jest.mock("../features/console/files/useWriteNote", () => ({ useWriteNote: () => jest.fn() }));
import { cloudContext } from "../features/console/cloudId";
import { useMetricKeep } from "../features/console/files/data/useMetricKeep";
import { useSourceSyncs } from "../features/console/files/data/useSourceSync";
import { useAreaRoutineState } from "../features/console/files/folderPage/useAreaRoutineState";
import { useLeadChartRead } from "../features/console/files/folderPage/appHost/useLeadChartRead";

const fetched = jest.fn(async (..._args: unknown[]) => ({ ok: true, status: 200, json: async () => ({ sources: [] }) }));
const SOURCES = [{ path: "data/shop/about.md", slug: "shop", kind: "shopify", datasets: [] }] as any;
beforeEach(() => { fetched.mockClear(); mockMint.mockClear(); (globalThis as any).fetch = fetched; });

async function ask(hosting?: "local") {
  mockData = { selectedContextId: "w1", contexts: [{ id: "w1", slug: "cabin", role: "owner", kind: "shared", ...(hosting === undefined ? {} : { hosting }) }] };
  let lead: unknown;
  function Probe() {
    useMetricKeep("data/metrics/n.md", true);
    useSourceSyncs(SOURCES);
    useAreaRoutineState(true, "");
    lead = useLeadChartRead("w1", false);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => { root.render(createElement(Probe)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  act(() => root.unmount());
  return lead;
}

test("metrics, sources, routines and charts ask for a cloud workspace and never for a local one", async () => {
  expect(await ask()).toBeDefined();
  expect(fetched).toHaveBeenCalled();
  fetched.mockClear();
  mockMint.mockClear();
  expect(await ask("local")).toBeUndefined();
  expect(fetched).not.toHaveBeenCalled();
  expect(mockMint).not.toHaveBeenCalled();
  expect(cloudContext(mockData)).toBeNull();
});

/** Hooks a pane hands the open workspace to, each of which posts a path or a note's words to the gateway or Convex. */
const ASKS = /\buse(?:TaskHost|ProjectCommentsHost|ProjectLifecycleHost|LeadChartRead|SeatIO|BotRunIO|BotDirectory|NoteSubscription|FolderLists|OrgLiveIO)\(([^\n]*)/g;
test("a pane gives the cloud's hooks the cloud's id, not the open workspace's own", () => {
  const seen: string[] = [];
  for (const file of ["panes/BrowsePane.tsx", "panes/browsePane/BrowseDocument.tsx", "panes/browsePane/useFolderListing.ts", "layout/NoteActionsSheet.tsx", "../../../../packages/mail/screens/app/live/LivePage.tsx"]) {
    for (const [, args] of readFileSync(join(__dirname, "../features/console", file), "utf8").matchAll(ASKS)) {
      seen.push(file);
      expect(`${file}: ${args!}`).not.toMatch(/(?:current|here)\?\.id\b|data\.selectedContextId/);
    }
  }
  expect(new Set(seen).size).toBe(5);
});
