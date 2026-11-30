/**
 * @jest-environment jsdom
 */

/**
 * A brand-new workspace has no data folder, and the Data page must still
 * stay put: `?note=data` and "Connect a source" draw it before there is one
 * (`features/console/files/data/absentDataFolder.ts`, `DataFolderPage.tsx`).
 *
 * The properties with teeth: the absent data folder is drawn as the Data page
 * and not as a vanished selection; asking for its listing happens once, not on
 * every change of the listings (the loop that redrew the page forever); and
 * choosing a source makes `data/` and `data/metrics/` before the source's own
 * files, so they are not written into a folder that is not there.
 *
 * SABOTAGE (confirmed, reverted): ask on every listings change in
 * `useDataWorkspace.ts` (drop the `askOnce` guard) → "stays on screen, asks for
 * its listing once, and makes the folder before the first source" fails at
 * "asks for its listing once" (6 asks, not 1); remove the `ensure()` call in
 * `shopify.begin` in `useDataMaking.tsx` → the same test fails at the
 * `makeFolder("data")` check, before the ordering comparison runs.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement as h, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
}));

// The sync calls and the console's context are replaced: this test is about the page, not the gateway.
jest.mock("../features/console/files/data/useSourceSync", () => {
  const syncs = {
    syncOf: () => undefined,
    refresh: () => {},
    shopify: {
      start: jest.fn(async () => ({ url: "https://your-store.myshopify.com/admin/oauth/authorize?x" })),
      finish: jest.fn(async () => null),
    },
    connect: jest.fn(async () => null),
  };
  return { ...(jest.requireActual("../features/console/files/data/useSourceSync") as object), useSourceSyncs: () => syncs };
});
jest.mock("../features/console/ConsoleDataContext", () => ({
  ...(jest.requireActual("../features/console/ConsoleDataContext") as object),
  useOptionalConsoleData: () => ({ demo: false }),
}));
jest.mock("../features/console/types", () => ({
  ...(jest.requireActual("../features/console/types") as object),
  selectedContext: () => ({ id: "w1", role: "owner", kind: "personal", slug: "fresh" }),
}));
jest.mock("../features/console/files/data/shopifySync", () => ({
  ...(jest.requireActual("../features/console/files/data/shopifySync") as object),
  openShopifyApproval: async () => "closed",
}));

import { ThemeProvider } from "../features/design/theme";
import { DataFolderPage } from "../features/console/files/data/DataFolderPage";
import { absentDataFolderEntry, dataFolderAbsent } from "../features/console/files/data/absentDataFolder";
import { setJobFoldersNow } from "../features/console/files/jobIcons/jobFoldersNow";
import type { FolderListSource } from "../features/console/files/listBlock/model";
import type { FileEntry, FolderListing } from "../features/console/files/types";
import type { FolderPageHost } from "../features/console/files/folderPage/useFolderPage";
import type { RowNesting } from "../features/console/files/NestedRows";

let roots: { root: Root; node: HTMLElement }[] = [];
afterEach(() => {
  for (const { root, node } of roots) {
    act(() => root.unmount());
    node.remove();
  }
  roots = [];
});

async function mount(element: ReactElement): Promise<{ node: HTMLElement; root: Root }> {
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  roots.push({ root, node });
  await act(async () => {
    root.render(h(ThemeProvider, { scheme: "light", children: element }));
  });
  return { node, root };
}
const find = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
async function press(id: string) {
  const element = find(id);
  if (element === null) throw new Error(`no ${id}`);
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}
function type(id: string, text: string) {
  const at = find(id);
  const field = (at instanceof HTMLInputElement ? at : (at?.querySelector("input") ?? null)) as HTMLInputElement | null;
  if (field === null) throw new Error(`no field ${id}`);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** Lets the page's reads and the flow's awaited calls land. */
async function settle() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0));
    });
  }
}

function entry(path: string, kind: "file" | "folder" = "file", over: Partial<FileEntry> = {}): FileEntry {
  return { kind, path, name: path.slice(path.lastIndexOf("/") + 1), visibility: "team", inherited: "team", exception: false, readOnly: false, ...over };
}
function listing(path: string, entries: FileEntry[]): FolderListing {
  return { path, folderDefault: "team", truncated: false, manifestUsable: true, entries } as unknown as FolderListing;
}

// A workspace with an inbox and no data folder.
const ROOT_NO_DATA = listing("", [entry("inbox", "folder")]);

describe("the data folder before there is one", () => {
  test("its entry is drawn only while the top level is listed and has no data folder", () => {
    const listings: Record<string, FolderListing | undefined> = { "": ROOT_NO_DATA };
    expect(absentDataFolderEntry(listings, "data")).toMatchObject({ kind: "folder", path: "data", name: "data", visibility: "team" });
    expect(dataFolderAbsent((at) => listings[at], "data")).toBe(true);
    // Not listed yet is not absent: nothing is drawn for a root nobody has listed.
    expect(absentDataFolderEntry({}, "data")).toBeNull();
    expect(dataFolderAbsent(() => undefined, "data")).toBe(false);
    // A data folder at the top level is there.
    const withData = { "": listing("", [entry("inbox", "folder"), entry("data", "folder")]) };
    expect(absentDataFolderEntry(withData, "data")).toBeNull();
    // A folder doing the Data job under another name is there too.
    const renamed: Record<string, FolderListing | undefined> = { "": listing("", [entry("Numbers", "folder", { role: "data" })]) };
    expect(absentDataFolderEntry(renamed, "data")).toBeNull();
    // Its own path is not the default name, so it is never "not there yet" by this check.
    expect(dataFolderAbsent((at) => renamed[at], "Numbers")).toBe(false);
    // Only the data folder's path is ever drawn this way.
    expect(absentDataFolderEntry(listings, "inbox")).toBeNull();
  });
});

describe("the Data page with no data folder", () => {
  test("stays on screen, asks for its listing once, and makes the folder before the first source", async () => {
    setJobFoldersNow({ inbox: "inbox", archive: "archive", data: "data" });
    const listings: Record<string, FolderListing | undefined> = { "": ROOT_NO_DATA };
    const asked: string[] = [];
    // A new nesting object on every render, as `useListings` hands one out when any listing lands.
    const nestingFor = (): RowNesting =>
      ({ listingOf: (path: string) => listings[path], loadListing: (path: string) => void asked.push(path) }) as unknown as RowNesting;
    const source: FolderListSource = { load: async () => ({ notes: [], complete: true }), readBody: async () => null };
    const makeFolder = jest.fn(async () => ({}));
    const create = jest.fn<(path: string, text: string) => Promise<unknown>>(async () => ({}));
    const host = {
      source,
      workspaceId: "w1",
      people: [],
      tasks: {
        io: { create, move: jest.fn(), setProperties: jest.fn(async () => null), makeFolder },
        say: jest.fn(),
        refresh: jest.fn(),
      },
    } as unknown as FolderPageHost;
    const pageFor = (nesting: RowNesting) =>
      h(DataFolderPage, { folder: "data", host, nesting, compact: false, pageWidth: 1000, onSelect: () => true });

    const { root } = await mount(pageFor(nestingFor()));
    await settle();
    expect(find("data-page")).not.toBeNull();
    expect(find("data-page-empty")).not.toBeNull();
    expect(document.body.textContent).toContain("No sources or metrics yet");

    // The loop regression: each new listings identity used to ask for the data folder again.
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        root.render(h(ThemeProvider, { scheme: "light", children: pageFor(nestingFor()) }));
      });
    }
    await settle();
    expect(asked.filter((path) => path === "data")).toHaveLength(1);

    // Connect a source, then Shopify, then the store: the page stays and the folder comes first.
    await press("data-connect");
    expect(find("connect-app-shopify")).not.toBeNull();
    expect(find("data-page-empty")).not.toBeNull();
    await press("connect-app-shopify");
    expect(find("connect-shopify")).not.toBeNull();
    expect(find("data-page")).not.toBeNull();
    type("connect-shopify-store", "your-store.myshopify.com");
    await press("connect-shopify-make");
    await settle();

    expect(makeFolder).toHaveBeenCalledWith("data");
    expect(makeFolder).toHaveBeenCalledWith("data/metrics");
    const madeAt = Math.max(makeFolder.mock.invocationCallOrder[0] ?? Infinity, makeFolder.mock.invocationCallOrder[1] ?? Infinity);
    // `io.create(path, text)`: the Shopify source's files are made after the folder they sit in.
    const shopifyOrders = create.mock.calls.flatMap((call, i) => (String(call[0]).startsWith("data/shopify/") ? [create.mock.invocationCallOrder[i] ?? Infinity] : []));
    expect(shopifyOrders.length).toBeGreaterThan(0);
    for (const order of shopifyOrders) expect(madeAt).toBeLessThan(order);
    expect(find("data-page")).not.toBeNull();
  });
});
