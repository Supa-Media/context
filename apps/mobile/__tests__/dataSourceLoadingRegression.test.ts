/**
 * @jest-environment jsdom
 */

/** A slow source read must not show the source as unsynced. This test also runs on main. */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement as h, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
}));

const mockConsole = { demo: false, slug: "acme" as string | null };
const mockMint = async () => ({ accessToken: "t" });
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
jest.mock("../features/console/ConsoleDataContext", () => ({
  ...(jest.requireActual("../features/console/ConsoleDataContext") as object),
  useOptionalConsoleData: () => ({ demo: mockConsole.demo }),
}));
jest.mock("../features/console/types", () => ({
  ...(jest.requireActual("../features/console/types") as object),
  selectedContext: () => ({ id: "w1", role: "owner", kind: "shared", slug: mockConsole.slug }),
}));

import { ThemeProvider } from "../features/design/theme";
import { DataFolderPage } from "../features/console/files/data/DataFolderPage";
import { setJobFoldersNow } from "../features/console/files/jobIcons/jobFoldersNow";
import type { FolderListSource, ListNote, ListSource } from "../features/console/files/listBlock/model";
import type { FileEntry, FolderListing } from "../features/console/files/types";
import type { FolderPageHost } from "../features/console/files/folderPage/useFolderPage";
import type { RowNesting } from "../features/console/files/NestedRows";

const USAGE = "data/usage";
const ABOUT = `${USAGE}/about.md`;
const NOTE: ListNote = { path: ABOUT, properties: { source: "usage" } };

function entry(path: string, kind: "file" | "folder" = "file"): FileEntry {
  return { kind, path, name: path.slice(path.lastIndexOf("/") + 1), visibility: "team", inherited: "team", exception: false, readOnly: false } as FileEntry;
}
function listing(path: string, entries: FileEntry[]): FolderListing {
  return { path, folderDefault: "team", truncated: false, manifestUsable: true, entries } as unknown as FolderListing;
}
const LISTINGS: Record<string, FolderListing> = {
  data: listing("data", [entry(USAGE, "folder")]),
  [USAGE]: listing(USAGE, [entry(ABOUT), entry(`${USAGE}/daily.csv`)]),
};

/** The answer to each read of the data folder in turn, the last one repeated. */
type Answer = ListSource | Error | "never";
const whole = (notes: ListNote[]): ListSource => ({ notes, complete: true });
const NO_ANSWER: ListSource = { notes: [], complete: false };

function world(answers: Answer[], { entries = LISTINGS[USAGE]!.entries, csv = null as string | null } = {}) {
  let changed: () => void = () => {};
  let reads = 0;
  const source = {
    load: async (folder: string) => {
      if (folder !== "data") return whole([]);
      const answer = answers[Math.min(reads, answers.length - 1)]!;
      reads += 1;
      if (answer === "never") return new Promise<never>(() => {});
      if (answer instanceof Error) throw answer;
      return answer;
    },
    loadFront: async () => [],
    readBody: async () => (csv === null ? null : { text: csv, encrypted: false }),
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => {};
    },
  } as unknown as FolderListSource;
  return { source, listings: { ...LISTINGS, [USAGE]: listing(USAGE, entries) } as Record<string, FolderListing>, change: () => changed(), reads: () => reads };
}

const json = (body: unknown, status = 200) => ({ status, json: async () => body }) as unknown as Response;
const synced = { about: ABOUT, armed: true, last: { at: Date.now(), outcome: "ok", rows: 12 } };
const neverRun = { about: ABOUT, armed: true, last: null };
const fetchMock = jest.fn<() => Promise<Response>>();
const realFetch = globalThis.fetch;

let roots: { root: Root; node: HTMLElement }[] = [];
const envOn = (on: boolean) => ((globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = on);
const { setImmediate: realSetImmediate } = require("node:timers") as typeof import("node:timers");

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask", "requestAnimationFrame", "Date"] });
  mockConsole.demo = false;
  mockConsole.slug = "acme";
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => json({ sources: [synced] }));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  setJobFoldersNow({ inbox: "inbox", archive: "archive", areas: "areas", data: "data" });
  envOn(false);
});
afterEach(() => {
  for (const { root, node } of roots) {
    root.unmount();
    node.remove();
  }
  roots = [];
  globalThis.fetch = realFetch;
  jest.useRealTimers();
  envOn(true);
});

/** Lets `ms` of the page's own timers pass, and everything they started land. */
async function pass(ms = 0) {
  for (let i = 0; i < 8; i += 1) {
    await jest.advanceTimersByTimeAsync(i === 0 ? ms : 0);
    await new Promise<void>((done) => realSetImmediate(done));
  }
}

const opened: string[] = [];
async function open(w: ReturnType<typeof world>, folder = USAGE): Promise<void> {
  opened.length = 0;
  const nesting = { listingOf: (path: string) => w.listings[path], loadListing: () => {} } as unknown as RowNesting;
  const host = { source: w.source, workspaceId: "w1", people: [] } as unknown as FolderPageHost;
  const page: ReactElement = h(DataFolderPage, { folder, host, nesting, compact: false, pageWidth: 1000, onSelect: (path: string) => (opened.push(path), true) });
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  roots.push({ root, node });
  root.render(h(ThemeProvider, { scheme: "light", children: page }));
  await pass();
}
const find = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const text = () => document.body.textContent ?? "";
const press = (id: string) => find(id)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

/** What the page said before it knew, on main. */
function claimsNothing() {
  neverSaysNotSynced();
  expect(text()).not.toContain("Settings");
}
function neverSaysNotSynced() {
  expect(text()).not.toContain("Not synced yet");
}

describe("before the notes arrive", () => {
  test("the page is loading, and claims nothing of the source", async () => {
    const w = world(["never"]);
    await open(w);
    // However long it takes: a slow read is not a failed one, and is not asked again.
    await pass(10_000);
    expect(w.reads()).toBe(1);
    expect(find("data-source-loading")).not.toBeNull();
    expect(find("data-source-page")).toBeNull();
    claimsNothing();
  });

});
