/**
 * @jest-environment jsdom
 */

/**
 * The browser copy of an opened project, bot or folder page (`app.browser-copy`, SUPA-272 option C), on the owner's two
 * terms: read-only until the current page arrives, and labeled when it can't refresh.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted: see the pull request.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import type { PageCopyStore } from "../features/offline/pageCopyStore";
import { pageStore } from "./pageCopies/pageStore";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockOn = true;
let mockStore: PageCopyStore | null = null;
let mockDataHost: FolderPageHost | undefined;
jest.mock("../features/offline/browserCopy", () => ({ useBrowserCopy: () => mockOn }));
jest.mock("../features/offline/pageCopyStore", () => ({ openPageCopyStore: async () => mockStore }));
jest.mock("../features/console/files/data/DataFolderPageEntry", () => ({
  DataFolderPage: (props: { host: FolderPageHost }) => {
    mockDataHost = props.host;
    return null;
  },
  isDataPage: (folder: string) => folder === "data" || folder.startsWith("data/"),
}));

import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { FolderView, type FolderDrag, type FolderMenu } from "../features/console/files/FolderView";
import { PhoneFolderButtons } from "../features/console/home/PhoneFolderHead";
import type { FolderPageHost } from "../features/console/files/folderPage/FolderPage";
import { cachedBody, cachedFolder, folderIsSaved, forgetPageCache, readFolder } from "../features/console/files/folderPage/pageCache";
import { pageParts } from "../features/console/files/folderPage/pageParts";
import { drawSavedPage, KEEP_AFTER_MS, readOnlyHost } from "../features/console/files/folderPage/savedPage";
import { usePageSaved } from "../features/console/files/folderPage/useSavedRows";
import { areasFolderNow } from "../features/console/files/jobIcons/jobFoldersNow";
import type { FolderListSource, ListNote, ListSource } from "../features/console/files/listBlock/model";
import type { RowNesting } from "../features/console/files/NestedRows";
import type { FolderListing } from "../features/console/files/types";
import { endSession } from "../features/offline/epoch";
import { forgetPageCopies, pageCopiesUnclear, pageCopySession, retryPageCopyClears } from "../features/offline/pageCopies";
import { getPageCopy, MAX_PAGE_BYTES, MAX_PAGES, putPageCopy as put } from "../features/offline/pageCopiesKept";
import { BODIES, CAFE, entry, host, LISTING, NOTES, unmountAll, windowOf, type Write } from "./projectPage/fixtures";

const KEY = { workspaceId: "ws_test", scope: "private", folder: CAFE };
const refusal = () => new ConvexError({ code: "FORBIDDEN", message: "Access denied" });

/** A save by a page opened in the session there is now. */
const putPageCopy = (key: Parameters<typeof put>[0], page: unknown, now?: number, open?: Parameters<typeof put>[4]) => put(key, page, pageCopySession(), now, open);
/** What is kept, without the session's mark. */
const kept = async () => (await mockStore!.keys()).filter((name) => name.startsWith("page.v1:"));

type Answer = ListSource | null | Error;

/** A writer's page over a server whose answers the test gives, one source per "page load". */
function served(writes: Write[] = []) {
  const waiting: ((answer: Answer) => void)[] = [];
  let bodies: "up" | "down" = "up";
  const base = host(writes, { files: [] });
  const source: FolderListSource = {
    ...base.source,
    tabKey: "private:ws_test",
    load: (folder: string) => new Promise((resolve, reject) => waiting.push((answer) => {
      if (answer instanceof Error) reject(answer);
      else if (folder === "areas") resolve({ notes: [{ path: "areas/ops/about.md", properties: {}, updatedAt: 1 }], complete: true });
      else resolve(answer);
    })),
    readBody: async (path) => (bodies === "down" || BODIES[path] === undefined ? null : { text: BODIES[path]!, encrypted: false }),
    setLede: async () => null,
  };
  return {
    page: { ...base, source } as FolderPageHost,
    source,
    bodies: (to: "up" | "down") => void (bodies = to),
    answer: async (answer: Answer) => {
      await act(async () => {
        for (const each of waiting.splice(0)) each(answer);
      });
      await act(async () => {});
    },
    asked: () => waiting.length,
  };
}

const mounted: (() => void)[] = [];

async function open(
  page: FolderPageHost,
  listing: FolderListing | "loading" = LISTING,
  folder = CAFE,
  phoneButtons?: ReactNode,
  gestures?: { menu?: FolderMenu; drag?: FolderDrag },
  nesting?: RowNesting,
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  const draw = (given: FolderListing | undefined) =>
    act(async () => {
      root.render(
        createElement(SafeAreaProvider, {
          initialMetrics: { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } },
          children: createElement(FolderView, {
            entry: entry("folder", folder),
            listing: given,
            canSetVisibility: true,
            contextLabel: "@nora",
            onSelect: () => {},
            page,
            ...(phoneButtons === undefined ? {} : { phoneButtons }),
            ...(gestures?.menu === undefined ? {} : { menu: gestures.menu }),
            ...(gestures?.drag === undefined ? {} : { drag: gestures.drag }),
            ...(nesting === undefined ? {} : { nesting }),
          }),
        }),
      );
    });
  await draw(listing === "loading" ? undefined : listing);
  for (let i = 0; i < 6; i += 1) await act(async () => {});
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    act(() => root.unmount());
    container.remove();
  };
  mounted.push(close);
  return { container, draw, close, find: (id: string) => container.querySelector(`[data-testid="${id}"]`) };
}

const WHOLE: ListSource = { notes: NOTES, complete: true };
const tick = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

/** Open the page with the server answering, wait for it to be kept, and reload: an empty cache, the store kept. */
async function openedBefore(): Promise<void> {
  const server = served();
  const view = await open(server.page);
  await server.answer(WHOLE);
  await tick(KEEP_AFTER_MS * 2);
  view.close();
  forgetPageCache();
}

beforeEach(() => {
  jest.useFakeTimers();
  mockOn = true;
  mockStore = pageStore();
  forgetPageCache();
  windowOf(1280);
});

afterEach(() => {
  for (const close of mounted.splice(0)) close();
  unmountAll();
  jest.useRealTimers();
});

describe("a page opened before", () => {
  test("is drawn from the browser's copy before the server answers, read-only, and editable once it has", async () => {
    await openedBefore();
    const writes: Write[] = [];
    const server = served(writes);
    const view = await open(server.page);
    expect(server.asked()).toBeGreaterThan(0);
    expect(view.container.textContent).toContain("Café opening");
    expect(folderIsSaved(server.source, CAFE)).toBe(true);
    // Nothing that writes, and nothing said yet: the current page is on its way.
    expect(view.container.querySelectorAll('[aria-haspopup="menu"], [aria-haspopup="listbox"]').length).toBe(0);
    expect(view.find("folder-cached-copy")).toBeNull();
    const said = view.container.textContent;
    await server.answer(WHOLE);
    // The same words before and after, so nothing moves as it lands.
    expect(view.container.textContent).toBe(said);
    expect(folderIsSaved(server.source, CAFE)).toBe(false);
    expect(view.container.querySelectorAll('[aria-haspopup="menu"], [aria-haspopup="listbox"]').length).toBeGreaterThan(0);
    expect(writes).toEqual([]);
  });

  test("says it is a cached copy when the read fails, stays read-only, and Try again brings the current page", async () => {
    await openedBefore();
    const server = served();
    const view = await open(server.page);
    await server.answer(new Error("offline"));
    expect(view.find("folder-cached-copy")?.textContent).toContain("Cached copy");
    expect(view.container.textContent).toContain("Café opening");
    // Every retry fails too: the copy stays, labeled, rather than an error page.
    for (const wait of [1000, 3000, 10_000]) {
      await tick(wait);
      await server.answer(new Error("offline"));
    }
    expect(view.find("folder-load-failed")).toBeNull();
    expect(view.find("folder-cached-copy")).not.toBeNull();
    await act(async () => (view.find("folder-cached-retry") as HTMLElement).click());
    await server.answer(WHOLE);
    await tick(1000);
    expect(view.find("folder-cached-copy")).toBeNull();
    expect(folderIsSaved(server.source, CAFE)).toBe(false);
  });

  test("part of the folder, or a server that is not ready, never replaces the whole copy or passes as current", async () => {
    await openedBefore();
    const server = served();
    const view = await open(server.page);
    await server.answer({ notes: NOTES.slice(0, 2), complete: false });
    expect(cachedFolder(server.source, CAFE)?.notes.length).toBe(NOTES.length);
    expect(folderIsSaved(server.source, CAFE)).toBe(true);
    expect(view.find("folder-cached-copy")).not.toBeNull();
  });

  test("words that could not be read again keep the page a labeled copy", async () => {
    // A plain folder: the ranked Projects List draws no description.
    const folder = "resources/menus";
    const about = `${folder}/about.md`;
    const rows: FolderListing = { ...LISTING, path: folder, entries: [entry("file", about)] };
    const notes: ListNote[] = [{ path: about, properties: {}, updatedAt: 1 }];
    await putPageCopy({ ...KEY, folder }, { read: { notes, complete: true }, bodies: [[about, { kind: "text", text: "Saved words." }]] });
    const server = served();
    server.bodies("down");
    const view = await open(server.page, rows, folder);
    expect(view.container.textContent).toContain("Saved words.");
    await server.answer({ notes, complete: true });
    await tick(0);
    expect(view.container.textContent).toContain("Saved words.");
    expect(view.find("folder-cached-copy")).not.toBeNull();
  });

  test("a refusal takes the page off the screen and every page of the workspace out of the browser", async () => {
    await openedBefore();
    await putPageCopy({ ...KEY, folder: "projects" }, { read: WHOLE, bodies: [] });
    await putPageCopy({ ...KEY, workspaceId: "ws_other" }, { read: WHOLE, bodies: [] });
    const server = served();
    const view = await open(server.page, "loading");
    expect(view.container.textContent).toContain("Café opening");
    await server.answer(refusal());
    await tick(0);
    expect(view.container.textContent).not.toContain("Café opening");
    expect(view.container.textContent).not.toContain("lease");
    expect(await getPageCopy(KEY)).toBeNull();
    expect(await getPageCopy({ ...KEY, folder: "projects" })).toBeNull();
    expect(await getPageCopy({ ...KEY, workspaceId: "ws_other" })).not.toBeNull();
    await tick(KEEP_AFTER_MS * 2);
    expect(await getPageCopy(KEY)).toBeNull();
  });

  test("a refusal that lands after the reader has left the page still takes the copies out of the browser", async () => {
    await openedBefore();
    await putPageCopy({ ...KEY, folder: "projects" }, { read: WHOLE, bodies: [] });
    const server = served();
    const view = await open(server.page, "loading");
    expect(view.container.textContent).toContain("Café opening");
    view.close();
    await server.answer(refusal());
    await tick(0);
    expect(await getPageCopy(KEY)).toBeNull();
    expect(await getPageCopy({ ...KEY, folder: "projects" })).toBeNull();
    // Opened again, with the server silent: none of the refused words.
    const again = await open(served().page, "loading");
    expect(again.container.textContent).not.toContain("Café opening");
  });

  test("a plain folder's rows come from the copy while its listing loads, with nothing to act on them", async () => {
    const folder = "resources/menus";
    const rows: FolderListing = { ...LISTING, path: folder, entries: [entry("file", `${folder}/spring.md`)] };
    const notes: ListNote[] = [{ path: `${folder}/spring.md`, properties: {}, updatedAt: 1 }];
    const first = served();
    const before = await open(first.page, rows, folder);
    await first.answer({ notes, complete: true });
    await tick(KEEP_AFTER_MS * 2);
    before.close();
    forgetPageCache();
    const server = served();
    const view = await open(server.page, "loading", folder);
    expect(view.container.textContent).toContain("spring");
    expect(view.container.textContent).not.toContain("Loading…");
    // The notes are current, the listing is not: still a copy, said so once the listing is late.
    await server.answer({ notes, complete: true });
    expect(view.find("folder-cached-copy")).toBeNull();
    await tick(10_000);
    expect(view.find("folder-cached-copy")).not.toBeNull();
    await view.draw(rows);
    await tick(1000);
    expect(view.find("folder-cached-copy")).toBeNull();
  });

  test("on a phone, saved rows hide the folder's New folder and actions until the listing lands", async () => {
    windowOf(390, 844);
    const phoneButtons = createElement(PhoneFolderButtons, { onNewFolder: () => {}, onActions: () => {} });
    const folder = "resources/menus";
    const rows: FolderListing = { ...LISTING, path: folder, entries: [entry("file", `${folder}/spring.md`)] };
    const notes: ListNote[] = [{ path: `${folder}/spring.md`, properties: {}, updatedAt: 1 }];
    const first = served();
    const before = await open(first.page, rows, folder, phoneButtons);
    await first.answer({ notes, complete: true });
    await tick(KEEP_AFTER_MS * 2);
    before.close();
    forgetPageCache();
    const server = served();
    const view = await open(server.page, "loading", folder, phoneButtons);
    expect(view.container.textContent).toContain("spring");
    expect(view.find("phone-folder-new-folder")).toBeNull();
    expect(view.find("phone-folder-actions")).toBeNull();
    await server.answer({ notes, complete: true });
    // The current notes are here, but the listing itself has not landed yet.
    expect(view.find("phone-folder-new-folder")).toBeNull();
    await view.draw(rows);
    await tick(1000);
    expect(view.find("phone-folder-new-folder")).not.toBeNull();
    expect(view.find("phone-folder-actions")).not.toBeNull();
  });

  test("rows stay read-only when the current listing lands before the page's notes copy", async () => {
    await openedBefore();
    const server = served();
    const seen: string[] = [];
    const menu: FolderMenu = { onRow: (row) => (seen.push(row.path), true), onBackground: () => true, onSelection: () => true };
    const drag: FolderDrag = {
      canDrag: () => true,
      canDrop: () => false,
      onDragStart: () => {},
      onDragOver: () => {},
      onDragLeave: () => {},
      onDrop: () => {},
      onDragEnd: () => {},
      target: null,
    };
    const view = await open(server.page, "loading", CAFE, undefined, { menu, drag });
    const row = () => view.container.querySelector<HTMLElement>(`[data-row-path="${CAFE}/lease.md"]`)!;
    const rightClick = () => act(() => {
      row().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    expect(row()).not.toBeNull();
    expect(row().getAttribute("draggable")).toBe("false");
    rightClick();
    expect(seen).toEqual([]);
    // The listing is current, but the folder's notes are still drawn from the saved copy.
    await view.draw(LISTING);
    expect(folderIsSaved(server.source, CAFE)).toBe(true);
    expect(row().getAttribute("draggable")).toBe("false");
    rightClick();
    expect(seen).toEqual([]);
    await server.answer(WHOLE);
    await tick(1000);
    expect(folderIsSaved(server.source, CAFE)).toBe(false);
    expect(row().getAttribute("draggable")).toBe("true");
    rightClick();
    expect(seen).toEqual([`${CAFE}/lease.md`]);
  });

  test("a bots page reads as saved while the Areas-root copy is active, then current once it lands", async () => {
    const area = areasFolderNow();
    await putPageCopy(
      { workspaceId: "ws_test", scope: "private", folder: area },
      { read: { notes: [{ path: `${area}/ops/about.md`, properties: {}, updatedAt: 1 }], complete: true }, bodies: [] },
    );
    const base = host([], { files: [] });
    const source: FolderListSource = { ...base.source, tabKey: "private:ws_test" };
    await drawSavedPage(source, area);
    expect(folderIsSaved(source, area)).toBe(true);
    let seen: boolean | undefined;
    function Probe() {
      seen = usePageSaved(source, "bots", { ...base, source } as FolderPageHost);
      return null;
    }
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(Probe));
    });
    expect(seen).toBe(true);
    await act(async () => {
      await readFolder(source, area);
    });
    expect(seen).toBe(false);
    act(() => root.unmount());
  });

  test("a data page stays read-only while its saved copy is active", async () => {
    mockDataHost = undefined;
    await putPageCopy(
      { workspaceId: "ws_test", scope: "private", folder: "data" },
      { read: { notes: [{ path: "data/about.md", properties: {}, updatedAt: 1 }], complete: true }, bodies: [] },
    );
    const server = served();
    await drawSavedPage(server.source, "data");
    expect(folderIsSaved(server.source, "data")).toBe(true);
    const listing: FolderListing = { path: "data", folderDefault: "team", entries: [], truncated: false, manifestUsable: true };
    const view = await open(server.page, listing, "data", undefined, undefined, { listingOf: () => undefined, loadListing: () => {} });
    expect(mockDataHost).toBeDefined();
    expect(mockDataHost!.source.setProperty).toBeUndefined();
    expect(mockDataHost!.editing).toBeUndefined();
    view.close();
  });

  test("with the flag off nothing is kept or drawn", async () => {
    await openedBefore();
    mockOn = false;
    const server = served();
    const view = await open(server.page, "loading");
    expect(cachedFolder(server.source, CAFE)).toBeUndefined();
    expect(view.container.textContent).not.toContain("Café opening");
    mockStore = pageStore();
    await server.answer(WHOLE);
    await tick(KEEP_AFTER_MS * 2);
    expect(await kept()).toEqual([]);
  });
});

describe("what a copy may offer", () => {
  test("a read-only host has no way to write, and reads through the same cache", async () => {
    const server = served();
    const lifecycle = { me: ["Nora"], io: { read: async () => ({ text: "", etag: "e" }), write: async () => null } };
    const full = { ...server.page, seat: {}, botRun: {}, editing: {}, comments: {}, lifecycle } as unknown as FolderPageHost;
    const read = readOnlyHost(full);
    for (const gone of ["tasks", "seat", "botRun", "editing", "comments"] as const) expect(read[gone]).toBeUndefined();
    for (const gone of ["setProperty", "setProperties", "setLede", "storePicture"] as const) expect(read.source[gone]).toBeUndefined();
    expect(read.lifecycle?.me).toEqual([]);
    await expect(read.lifecycle!.io.write("a", "b")).rejects.toThrow("read_only_copy");
    expect(readOnlyHost(full)).toBe(read);
    const reading = readFolder(server.source, CAFE);
    await server.answer(WHOLE);
    await reading;
    expect(cachedFolder(read.source, CAFE)).toBe(cachedFolder(server.source, CAFE));
  });

  test("a sheet the current read did not bring is dropped, never passed off as current", async () => {
    const sheet = `${CAFE}/kitchen/lifecycle.csv`;
    await putPageCopy(KEY, { read: WHOLE, bodies: [[sheet, { kind: "text", text: "id,state\ncode,done\n" }]] });
    const server = served();
    await drawSavedPage(server.source, CAFE);
    expect(cachedBody(server.source, sheet)?.kind).toBe("text");
    // A page still drawn from a copy is never kept again as if it had been read.
    expect(pageParts(server.source, CAFE)).toBeNull();
    const reading = readFolder(server.source, CAFE);
    await server.answer(WHOLE);
    await reading;
    expect(cachedBody(server.source, sheet)).toBeUndefined();
  });
});

describe("the pages a browser keeps", () => {
  const page = { read: WHOLE, bodies: [] };

  test("are filed by clearance and workspace", async () => {
    await putPageCopy(KEY, page);
    expect(await getPageCopy(KEY)).toEqual(page);
    expect(await getPageCopy({ ...KEY, scope: "team" })).toBeNull();
    expect(await getPageCopy({ ...KEY, workspaceId: "ws_other" })).toBeNull();
  });

  test("are bounded by count, size and age", async () => {
    for (let i = 0; i < MAX_PAGES + 3; i += 1) await putPageCopy({ ...KEY, folder: `f${i}` }, page, 1000 + i);
    expect((await kept()).length).toBe(MAX_PAGES);
    expect(await getPageCopy({ ...KEY, folder: "f0" }, 2000)).toBeNull();
    expect(await getPageCopy({ ...KEY, folder: "f9" }, 2000)).toEqual(page);
    expect(await getPageCopy({ ...KEY, folder: "f9" }, 1000 + 31 * 24 * 3600 * 1000)).toBeNull();
    await putPageCopy({ ...KEY, folder: "f9" }, "x".repeat(MAX_PAGE_BYTES), 2000);
    expect(await getPageCopy({ ...KEY, folder: "f9" }, 2000)).toBeNull();
  });

  test("a copy too large to keep that cannot be deleted is reported and blocks copies until it is cleared", async () => {
    await putPageCopy(KEY, page);
    const inner = mockStore!;
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    let broken = true;
    mockStore = {
      ...inner,
      remove: async (key) => {
        if (broken) throw new Error("delete failed");
        return inner.remove(key);
      },
    };
    await putPageCopy(KEY, "x".repeat(MAX_PAGE_BYTES));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("oversized"));
    expect(pageCopiesUnclear()).toBe(true);
    expect(await getPageCopy(KEY)).toBeNull();
    broken = false;
    await retryPageCopyClears();
    expect(pageCopiesUnclear()).toBe(false);
    expect(await kept()).toEqual([]);
    warn.mockRestore();
  });

  test("a page read before a sign-out is not filed after it", async () => {
    let release = () => {};
    const slow = () => new Promise<PageCopyStore | null>((resolve) => (release = () => resolve(mockStore)));
    const writing = putPageCopy(KEY, page, 1, slow);
    await Promise.resolve();
    endSession();
    release();
    await writing;
    expect(await kept()).toEqual([]);
  });

  test("forgetting one workspace leaves another's, and drops a read of it already on its way", async () => {
    await putPageCopy(KEY, page);
    await putPageCopy({ ...KEY, workspaceId: "ws_other" }, page);
    const reading = getPageCopy(KEY);
    const other = getPageCopy({ ...KEY, workspaceId: "ws_other" });
    expect(await forgetPageCopies((each) => each === "ws_test")).toBe(0);
    expect(await reading).toBeNull();
    expect(await other).toEqual(page);
    expect((await kept()).length).toBe(1);
    expect(await forgetPageCopies()).toBe(0);
    expect(await kept()).toEqual([]);
  });
});
