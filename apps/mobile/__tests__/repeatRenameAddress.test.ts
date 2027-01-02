/**
 * @jest-environment jsdom
 */

/**
 * A note renamed again and again in one sitting keeps its address (SUPA-377).
 *
 * The address holds a clean form of the name (`launch-plan.md` for
 * `Launch plan.md`), read back through the list of notes. A rename takes the
 * old name off that list before the address has moved, and only names the
 * server listed at the start of the visit outlived that. So the second rename
 * left an address nothing could read, and it was opened as a note of its own.
 *
 * This mounts the real route on the real file browser and tabs. The router is
 * a stack here, and each entry is a new screen, as the app's is.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockActions: Record<string, (args: never) => Promise<unknown>> = {};
const mockBound: Record<string, (args: never) => Promise<unknown>> = {};
let mockOverlay: string | null = null;
let mockHistory: string[] = [];
let mockMoved: () => void = () => {};
const mockRouter = {
  push: (href: string) => { mockHistory = [...mockHistory, href]; mockMoved(); },
  replace: (href: string) => {
    if (mockOverlay !== null) { mockOverlay = href; mockMoved(); return; }
    mockHistory = [...mockHistory.slice(0, -1), href];
    mockMoved();
  },
  setParams: () => {},
};

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    mockBound[name] ??= (args: never) => mockActions[name]!(args);
    return mockBound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});
const mockHere = () => mockHistory[mockHistory.length - 1]!;
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ slug: "nora", note: mockHere().split("/").slice(3).map(decodeURIComponent) }),
  usePathname: () => mockOverlay ?? mockHere(),
  useRouter: () => mockRouter,
  useNavigation: () => ({
    isFocused: () => mockOverlay === null,
    setParams: () => {},
    // The same screen at a corrected address (SUPA-439).
    replaceParams: ({ slug, note }: { slug: string; note: string[] }) => mockRouter.replace(`/console/${[slug, ...note].join("/")}`),
  }),
}));
jest.mock("../features/flags/useFlag", () => ({
  ...(jest.requireActual("../features/flags/useFlag") as object),
  useFlagOrDefaultWhereConnected: () => true,
}));
jest.mock("../features/console/BrowseScreen", () => ({ BrowseScreen: () => null }));

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useTabs } from "../features/console/files/useTabs";
import { resolveCleanNotePath, useCleanPathIndex, type CleanPathIndex } from "../features/urls/cleanUrls";

const { ConsoleDataProvider } =
  require("../features/console/ConsoleDataContext") as typeof import("../features/console/ConsoleDataContext");
const { ContextBrowseScreen } =
  require("../app/(app)/(workspace)/console/[slug]/index") as { ContextBrowseScreen: (props: { fromPath: boolean }) => ReactNode };

const FOLDER = "projects";
const FIRST = `${FOLDER}/First name.md`;
const CONTEXTS = [{ id: "w1", slug: "nora", displayName: "Nora", role: "owner", kind: "personal", status: "ok" }];
const access = { visibility: "private", inherited: "private", exception: false, readOnly: false } as const;

let files: Map<string, string>;
let browser: FileBrowser;
let releaseMove: () => void;
let refuseMove: () => void;
let reads: string[];
let unmount: () => void;

function Console(): ReactNode {
  const [, moved] = useState(0);
  mockMoved = () => moved((n) => n + 1);
  browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
  useTabs(browser, "w1");
  const data = { contexts: CONTEXTS, selectedContextId: "w1", files: browser } as never;
  return createElement(ConsoleDataProvider, {
    value: data,
    children: createElement(ContextBrowseScreen, { key: `${mockHistory.length} ${mockHere()}`, fromPath: true }),
  } as never);
}

const settle = () => act(async () => { for (let n = 0; n < 20; n += 1) await Promise.resolve(); });

beforeEach(async () => {
  mockOverlay = null;
  files = new Map([[FIRST, "words\n"], [`${FOLDER}/Other.md`, "other\n"]]);
  reads = [];
  mockHistory = ["/console/nora/projects"];
  mockActions["functions/files:listFiles"] = async (args: never) => {
    const { path } = args as { path: string };
    const entries = path === ""
      ? [{ kind: "folder", path: FOLDER, name: FOLDER, ...access }]
      : [...files.keys()].map((key) => ({ kind: "file", path: key, name: key.slice(FOLDER.length + 1), ...access }));
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries };
  };
  const listed = [...files.keys()];
  mockActions["functions/files:notePaths"] = async () => ({ paths: listed });
  mockActions["functions/files:readNote"] = async (args: never) => {
    const { path } = args as { path: string };
    reads.push(path);
    const text = files.get(path);
    if (text === undefined) throw new Error("That file does not exist.");
    return { path, text, etag: `etag:${path}`, ...access };
  };
  mockActions["functions/files:moveEntry"] = (args: never) =>
    new Promise((resolve, reject) => {
      const { from, to } = args as { from: string; to: string };
      refuseMove = () => reject(new Error("No."));
      releaseMove = () => {
        files.set(to, files.get(from)!);
        files.delete(from);
        resolve({ path: to });
      };
    });

  const root = createRoot(document.createElement("div"), { onUncaughtError: () => {}, onCaughtError: () => {} });
  await act(async () => root.render(createElement(Console)));
  unmount = () => act(() => root.unmount());
  await settle();
  await act(async () => void browser.select(FIRST));
  await settle();
  expect(mockHistory).toEqual(["/console/nora/projects", "/console/nora/projects/first-name.md"]);
});
afterEach(() => unmount());

async function rename(name: string) {
  const from = browser.selectedPath!;
  await act(async () => browser.rename(from, name));
  await settle();
  // Still on its way: the page stays on the note it is renaming.
  expect(browser.selectedPath).toBe(from);
  await act(async () => releaseMove());
  await settle();
}

test.each([
  ["to a new name each time", ["Second name", "Third name", "Fourth name"]],
  ["and back to an earlier name", ["Second name", "First name", "Second name"]],
])("a note renamed three times, %s, keeps its address and one step back to its folder", async (_, names) => {
  for (const name of names) {
    await rename(name);
    expect(browser.selectedPath).toBe(`${FOLDER}/${name}.md`);
    expect(browser.editor.path).toBe(`${FOLDER}/${name}.md`);
    expect(mockHistory).toEqual([
      "/console/nora/projects",
      `/console/nora/projects/${name.toLowerCase().replace(" ", "-")}.md`,
    ]);
  }
  expect(reads.filter((path) => /-name\.md$/.test(path))).toEqual([]);
});

test("a second rename the server refuses leaves the page and its address where they were", async () => {
  await rename("Second name");
  await act(async () => browser.rename(browser.selectedPath!, "Third name"));
  await settle();
  expect(browser.selectedPath).toBe(`${FOLDER}/Second name.md`);
  await act(async () => refuseMove());
  await settle();
  expect(browser.selectedPath).toBe(`${FOLDER}/Second name.md`);
  expect(browser.editor.path).toBe(`${FOLDER}/Second name.md`);
  expect(mockHistory).toEqual(["/console/nora/projects", "/console/nora/projects/second-name.md"]);
});

test("an old name gives way to a note that has it now, and is forgotten in another workspace", async () => {
  let index!: CleanPathIndex;
  function Probe({ contextId, listings, paths }: { contextId: string; listings: Record<string, { entries: { kind: string; path: string }[] }>; paths: string[] }) {
    index = useCleanPathIndex(contextId, listings, paths);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = (paths: string[], contextId = "w1") => act(async () => root.render(createElement(Probe, {
    contextId,
    listings: { "": { entries: paths.map((path) => ({ kind: "file", path })) } },
    paths,
  })));
  await show(["First name.md"]);
  await show(["Second name.md"]);
  expect(resolveCleanNotePath(index, "first-name.md")).toBe("First name.md");
  expect(index.toClean.has("First name.md")).toBe(false);
  await show(["Second name.md", "First  Name.md"]);
  expect(resolveCleanNotePath(index, "first-name.md")).toBe("First  Name.md");
  await show(["Other.md"], "w2");
  expect(resolveCleanNotePath(index, "first-name.md")).toBeNull();
  await act(async () => root.unmount());
});

test("Projects cannot replace New workspace while Browse remains mounted underneath", async () => {
  const previous = mockHere();
  await act(async () => {
    mockOverlay = "/workspace/new";
    mockMoved();
  });
  await settle();
  expect(mockOverlay).toBe("/workspace/new");
  await act(async () => {
    mockOverlay = null;
    mockMoved();
  });
  await settle();
  expect(mockHere()).toBe(previous);
  expect(browser.selectedPath).toBe(FIRST);
});

test("a folder listed again with the same names leaves the link targets as they were", async () => {
  const before = { paths: browser.linkPaths, listing: browser.listings[FOLDER] };
  await act(async () => browser.ensureListing(FOLDER, true));
  await settle();
  expect(browser.listings[FOLDER]).not.toBe(before.listing);
  expect(browser.linkPaths).toBe(before.paths);
});
