/**
 * @jest-environment jsdom
 */
/**
 * The flat list and its side panel on the whole Areas page, over an in-memory workspace: the list and the panel read the
 * same notes, a second metric is read as the first is, and adding one writes one line more and loses nothing.
 *
 * Sabotage to try: Add a metric saving through `pickedEdit`, or `aboutOf` left out of either.
 */
import { afterEach, beforeAll, expect, jest, test } from "@jest/globals";
import { act, createElement, useCallback, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The Areas page's Connect a source asks the url sources' syncs with the console grant; no gateway here.
// The page reads the workspace's saved webhooks (`botHookList`); none here.
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../../../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No fixture gateway session");
  },
}));

import type { FolderListSource, ListNote } from "../../../features/console/files/listBlock/model";
import type { FileEntry, FolderListing } from "../../../features/console/files/types";
import type { FolderPageHost } from "../../../features/console/files/folderPage/useFolderPage";
import { AreasPage, type AreasPageProps } from "../../../features/console/files/folderPage/AreasPage";
import { setJobFoldersNow } from "../../../features/console/files/jobIcons/jobFoldersNow";
import { forgetPageCache } from "../../../features/console/files/folderPage/pageCache";
import { rebuiltAreas } from "../../../features/console/files/folderPage/areas/rebuiltAreas";
import { one, press, strip } from "../../projectPage/fixtures";

const today = new Date().toISOString().slice(0, 10);

function entry(path: string, kind: "file" | "folder" = "file"): FileEntry {
  return { kind, path, name: path.slice(path.lastIndexOf("/") + 1), visibility: "team", inherited: "team", exception: false, readOnly: false };
}
function listing(path: string, entries: FileEntry[]): FolderListing {
  return { path, folderDefault: "team", truncated: false, manifestUsable: true, entries } as unknown as FolderListing;
}
const note = (path: string, properties: ListNote["properties"] = {}): ListNote => ({ path, properties });

const LISTINGS: Record<string, FolderListing> = {
  data: listing("data", [entry("data/stripe", "folder"), entry("data/cloudflare", "folder"), entry("data/metrics", "folder")]),
  "data/stripe": listing("data/stripe", [entry("data/stripe/about.md"), entry("data/stripe/revenue.csv")]),
  "data/cloudflare": listing("data/cloudflare", [entry("data/cloudflare/about.md"), entry("data/cloudflare/ai-spend.csv")]),
  "data/metrics": listing("data/metrics", [entry("data/metrics/revenue-per-ai-dollar.md")]),
};

const NOTES: ListNote[] = [
  note("data/stripe/about.md", { source: "stripe" }),
  note("data/cloudflare/about.md", { source: "cloudflare" }),
  note("data/metrics/revenue-per-ai-dollar.md", {
    metric: "Revenue per AI dollar",
    formula: "sum(stripe/revenue.usd) / sum(cloudflare/ai-spend.usd)",
    every: "month",
    format: "$0.00",
  }),
  note("areas/about.md"),
  { ...note("areas/finance/about.md", { owner: "@dev", delegate: "Ledger", approvals: ["Spending over $20"], metrics: ["Invoices late · target at most 2", "Refunds"] }), lede: "Spending stays inside what we agreed." },
  note("areas/finance/payroll/about.md", { metrics: ["revenue per AI dollar · target over $5"] }),
];

const SHEETS: Record<string, string> = {
  "data/stripe/revenue.csv": `date:date,plan,usd:number\n${today},Team,94\n`,
  "data/cloudflare/ai-spend.csv": `date:date,model,usd:number\n${today},claude,10\n`,
};

type Change = readonly [string, unknown];

function world(hidden: readonly string[] = []) {
  const writes: { target: string; changes: readonly Change[] }[] = [];
  const toasts: string[] = [];
  const source: FolderListSource = {
    load: async (folder, subfolders) => ({
      notes: NOTES.filter((each) => {
        const prefix = folder === "" ? "" : `${folder}/`;
        return each.path.startsWith(prefix) && (subfolders || !each.path.slice(prefix.length).includes("/"));
      }),
      complete: true,
    }),
    readBody: async (path) => (SHEETS[path] === undefined || hidden.includes(path) ? null : { text: SHEETS[path]!, encrypted: false }),
  };
  const host: FolderPageHost = {
    source,
    workspaceId: "ws_test",
    people: [],
    tasks: {
      io: { create: async () => {}, move: async () => {}, setProperties: async () => null, remove: async () => {} },
      say: (message: string) => void toasts.push(message),
      refresh: () => {},
    } as unknown as NonNullable<FolderPageHost["tasks"]>,
  };
  return { source, host, writes, toasts };
}

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeAll(() => {
  setJobFoldersNow({ inbox: "inbox", archive: "archive", projects: "projects", areas: "areas", data: "data" });
});
afterEach(() => {
  if (root !== null) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  forgetPageCache();
  rebuiltAreas.forced = null;
  jest.restoreAllMocks();
});

/** The page with its side panel beside it, as the folder page draws them. */
function Beside(props: AreasPageProps) {
  const [panel, setPanel] = useState<((width: number) => ReactNode) | null>(null);
  const onPanel = useCallback<NonNullable<AreasPageProps["onPanel"]>>((next) => setPanel(() => next), []);
  return createElement(SafeAreaProvider, { initialMetrics: METRICS }, createElement(AreasPage, { ...props, onPanel }), panel === null ? null : panel(320));
}
const METRICS = { frame: { x: 0, y: 0, width: 1440, height: 900 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

async function render(w: ReturnType<typeof world>, overrides: Partial<AreasPageProps> = {}) {
  rebuiltAreas.forced = true;
  const props: AreasPageProps = {
    folder: "areas",
    root: "areas",
    rootName: "Supa",
    notes: NOTES.filter((each) => each.path.startsWith("areas/")),
    view: "list",
    compact: false,
    canEdit: true,
    faceOf: (owner) => (owner === null ? { kind: "nobody" } : ({ kind: "person", name: owner } as never)),
    label: (owner) => owner.replace(/^@/, ""),
    isAgent: () => false,
    people: (async () => ({ people: [], agents: [], truncated: false })) as never,
    agents: [],
    chooseMany: async (target, changes) => {
      w.writes.push({ target, changes });
      return null;
    },
    onSelect: () => {},
    readBody: w.source.readBody!,
    listings: { listingOf: (path) => LISTINGS[path], loadListing: () => {} },
    host: w.host,
    ...overrides,
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  await act(async () => {
    root!.render(createElement(Beside, props));
  });
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0));
    });
  }
}

const written = (w: ReturnType<typeof world>) => w.writes.map(({ target, changes }) => [target, new Map(changes).get("metrics")]);
async function add() {
  await press(one("area-row-areas/finance"));
  await press(one("area-panel-metric-add"));
}

test("an area inside another is in the list, read and judged like the rest", async () => {
  await render(world());
  expect(strip(one("area-row-areas/finance/payroll").textContent)).toBe("Payrollrevenue per AI dollar $9.40, over $5On track");
});

test("the panel says what the area is for", async () => {
  await render(world());
  await press(one("area-row-areas/finance"));
  expect(strip(one("area-panel-about").textContent)).toBe("Spending stays inside what we agreed.");
});

test("a metric is added after those the area has, and everything else stays as it was", async () => {
  const w = world();
  await render(w);
  await add();
  expect(strip(one("metric-picker").textContent)).toContain("Pick a metric to save.");
  await press(one("metric-option-data/metrics/revenue-per-ai-dollar.md"));
  await act(async () => {
    const input = one("metric-target-value") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "$3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press(one("metric-picker-save"));
  expect(written(w)).toEqual([["areas/finance/about.md", ["Invoices late · target at most 2", "Refunds", "Revenue per AI dollar · target at least $3"]]]);
  const changes = new Map(w.writes[0]!.changes);
  expect([changes.get("owner"), changes.get("delegate"), changes.get("approvals")]).toEqual(["@dev", "Ledger", ["Spending over $20"]]);
});

test("Change still changes the main one, and keeps the others, after Add a metric was closed", async () => {
  const w = world();
  await render(w);
  await add();
  await press(one("metric-picker-cancel"));
  await press(one("area-panel-pick"));
  await press(one("metric-option-data/metrics/revenue-per-ai-dollar.md"));
  await press(one("metric-picker-save"));
  expect(written(w).map(([, lines]) => (lines as string[]).map((line) => line.split(" · ")[0]))).toEqual([["Revenue per AI dollar", "Refunds"]]);
});
