/**
 * Copies of opened pages that outlived what should have cleared them (independent check of #1463, 2026-12-24):
 *
 * - a refusal that lands after the reader left the page, or on a read no page is waiting for;
 * - a folder made owners-only, which the server answers with no notes rather than a refusal;
 * - a save made in another tab after a sign-out in this one.
 *
 * Two tabs are two copies of the app's modules over one store, as in a browser: nothing in memory is shared.
 */

import { beforeEach, describe, expect, jest, test, afterEach } from "@jest/globals";
import type { PageCopyStore } from "../features/offline/pageCopyStore";
import type { FolderListSource, ListSource } from "../features/console/files/listBlock/model";
import { cachedFolder, folderIsSaved } from "../features/console/files/folderPage/pageCache";
import { openSavedPage } from "../features/console/files/folderPage/savedPageEntry";
import { pageStore } from "./pageCopies/pageStore";

let mockStore: PageCopyStore | null = null;
jest.mock("../features/offline/pageCopyStore", () => ({ openPageCopyStore: async () => mockStore }));

const FOLDER = "projects/pulse-launch";
const ABOUT = `${FOLDER}/about.md`;
const WHOLE: ListSource = { notes: [{ path: ABOUT, properties: {}, updatedAt: 1 }], complete: true };

function tab() {
  let made: {
    cache: typeof import("../features/console/files/folderPage/pageCache");
    saved: typeof import("../features/console/files/folderPage/savedPage");
    copies: typeof import("../features/offline/pageCopies");
    kept: typeof import("../features/offline/pageCopiesKept");
    errors: typeof import("../features/console/files/browser/errors");
    tab: typeof import("../features/console/files/folderPage/pageCacheTab");
    epoch: typeof import("../features/offline/epoch");
    forget: typeof import("../features/offline/forget");
    /** A server's refusal, of the class this tab's own modules know. */
    refusal: (code?: string) => Error;
  };
  /* eslint-disable @typescript-eslint/no-require-imports */
  jest.isolateModules(() => {
    const { ConvexError } = require("convex/values") as typeof import("convex/values");
    made = {
      cache: require("../features/console/files/folderPage/pageCache"),
      saved: require("../features/console/files/folderPage/savedPage"),
      copies: require("../features/offline/pageCopies"),
      kept: require("../features/offline/pageCopiesKept"),
      errors: require("../features/console/files/browser/errors"),
      tab: require("../features/console/files/folderPage/pageCacheTab"),
      epoch: require("../features/offline/epoch"),
      forget: require("../features/offline/forget"),
      refusal: (code = "FORBIDDEN") => new ConvexError({ code, message: "Access denied" }),
    };
  });
  /* eslint-enable @typescript-eslint/no-require-imports */
  return made!;
}

type Reads = Partial<Pick<FolderListSource, "load" | "loadFront" | "readBody" | "queryNotes">>;
const sourceOf = (reads: Reads = {}, workspace = "ws_a"): FolderListSource => ({
  tabKey: `private:${workspace}`,
  load: async (folder: string, subfolders?: boolean) => {
    if (folder === "areas") return { notes: [{ path: "areas/ops/about.md", properties: {}, updatedAt: 1 }], complete: true };
    if (folder === FOLDER) return WHOLE;
    if (folder !== "" && subfolders) return { notes: [{ path: `${folder}/about.md`, properties: {}, updatedAt: 1 }], complete: true };
    return { notes: [], complete: true };
  },
  ...reads,
});

const pages = async () => (await mockStore!.keys()).filter((name) => name.startsWith("page.v1:")).map((name) => JSON.parse(name.slice(8))[2] as string);
const later = (ms: number) => jest.advanceTimersByTimeAsync(ms);

/** Open a folder in `at`, as the page does, and leave its save waiting. */
async function openIn(at: ReturnType<typeof tab>, source: FolderListSource, folder = FOLDER) {
  await at.saved.drawSavedPage(source, folder);
  await at.cache.readFolder(source, folder);
  at.saved.keepOpenedPage(source, folder);
}

beforeEach(() => {
  jest.useFakeTimers();
  mockStore = pageStore();
});
afterEach(() => {
  jest.useRealTimers();
});

describe("a refusal nobody is on the page for", () => {
  const kept = async () => {
    const at = tab();
    await openIn(at, sourceOf());
    await openIn(at, sourceOf({}, "ws_other"), "projects/other");
    await later(5000);
    expect((await pages()).sort()).toEqual(["projects/other", FOLDER].sort());
    at.cache.forgetPageCache();
    return at;
  };

  test("a folder read ahead and refused takes the workspace's copies, and only that workspace's", async () => {
    const at = await kept();
    let refuse = () => {};
    const source = sourceOf({ load: () => new Promise((_, reject) => (refuse = () => reject(at.refusal()))) });
    // As a phone does while the page on screen waits: the read starts, the copy is drawn, then the answer lands.
    at.cache.preloadFolderPage(source, FOLDER);
    await at.saved.drawSavedPage(source, FOLDER);
    expect(at.cache.cachedFolder(source, FOLDER)).toBeDefined();
    refuse();
    await later(0);
    expect(at.cache.cachedFolder(source, FOLDER)).toBeUndefined();
    expect(await pages()).toEqual(["projects/other"]);
  });

  test("a refusal clear in one tab stops the other tab's pending save of that workspace", async () => {
    const [first, second] = [tab(), tab()];
    await openIn(second, sourceOf());
    // The second tab noted the session mark before the first cleared it.
    await later(0);
    await first.cache.readFolder(sourceOf({ load: async () => Promise.reject(first.refusal()) }), FOLDER).catch(() => {});
    await later(0);
    expect(await pages()).toEqual([]);
    await later(5000);
    expect(await pages()).toEqual([]);
  });

  test("a refusal clear retries a failed delete and leaves no copy of that workspace", async () => {
    const at = await kept();
    const inner = mockStore!;
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    let failed = false;
    mockStore = {
      ...inner,
      remove: async (key) => {
        if (!failed && key.startsWith("page.v1:")) {
          failed = true;
          throw new Error("delete failed");
        }
        return inner.remove(key);
      },
    };
    await at.cache.readFolder(sourceOf({ load: async () => Promise.reject(at.refusal()) }), FOLDER).catch(() => {});
    await later(0);
    expect(await pages()).toEqual(["projects/other"]);
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("refusal clear"));
    warn.mockRestore();
  });

  test("so do refused front notes, even where the listing never answers", async () => {
    const at = await kept();
    const source = sourceOf({ load: () => new Promise(() => {}), loadFront: async () => Promise.reject(at.refusal()) });
    await at.saved.drawSavedPage(source, FOLDER);
    at.cache.preloadFronts(source, [FOLDER]);
    await later(0);
    expect(await pages()).toEqual(["projects/other"]);
  });

  test("and words the copy still held: refused, they are not drawn again", async () => {
    const at = tab();
    const source = sourceOf({ readBody: async () => ({ text: "Bring the launch forward.", encrypted: false }) });
    await at.cache.readAbout(source, ABOUT);
    await openIn(at, source);
    await later(5000);
    expect(await mockStore!.get((await mockStore!.keys()).find((name) => name.startsWith("page.v1:"))!)).toContain("Bring the launch");
    at.cache.forgetPageCache();
    const next = sourceOf({ readBody: async () => Promise.reject(at.refusal()) });
    await at.saved.drawSavedPage(next, FOLDER);
    expect((await at.cache.readAbout(next, ABOUT, true)).kind).toBe("missing");
    await later(0);
    expect(await pages()).toEqual([]);
  });

  test("a note that was never there clears nothing, and nor does a read that failed", async () => {
    const at = await kept();
    const source = sourceOf({
      load: async () => Promise.reject(new Error("offline")),
      readBody: async () => Promise.reject(at.refusal("NOT_FOUND")),
    });
    await at.cache.readAbout(source, `${FOLDER}/lifecycle.csv`);
    await at.cache.readFolder(source, FOLDER).catch(() => {});
    await later(0);
    expect((await pages()).length).toBe(2);
  });
});

describe("a refusal from the gateway or the Projects query", () => {
  test("a gateway folder-notes refusal takes the workspace's copies", async () => {
    const at = tab();
    await openIn(at, sourceOf());
    await openIn(at, sourceOf({}, "ws_other"), "projects/other");
    await later(5000);
    expect((await pages()).length).toBe(2);
    at.cache.forgetPageCache();
    const source = sourceOf({ load: async () => Promise.reject(new at.errors.GatewayRefusalError("folder_notes_unavailable")) });
    await expect(at.cache.readFolder(source, FOLDER, true)).rejects.toThrow("folder_notes_unavailable");
    await later(0);
    expect(at.cache.cachedFolder(source, FOLDER)).toBeUndefined();
    expect(await pages()).toEqual(["projects/other"]);
  });
});

describe("the Projects directory query", () => {
  const PROJECTS = "projects";
  const ABOUT = `${PROJECTS}/about.md`;
  const row = (path: string) => ({ noteId: "p1", path, properties: { title: "Pulse" } });
  const note = (path: string) => ({ path, properties: {}, updatedAt: 1 });
  const files = [{ path: `${PROJECTS}/pulse/plan.md`, name: "plan.md", kind: "file" }] as unknown as Parameters<ReturnType<typeof tab>["cache"]["rememberRows"]>[2];

  async function keptPage() {
    const at = tab();
    let denied = false;
    const source = sourceOf({
      queryNotes: async () => {
        if (denied) throw new Error("folder_query_refused");
        return { kind: "noteQuery", rows: [row(`${PROJECTS}/pulse/about.md`)], nextCursor: null } as never;
      },
      loadFront: async () => [],
      readBody: async () => ({ text: "# Projects\n\nSecret copy.", encrypted: false }),
    });
    await at.saved.drawSavedPage(source, PROJECTS);
    await at.cache.readFolder(source, PROJECTS);
    await at.cache.readAbout(source, ABOUT);
    at.cache.rememberRows(source, PROJECTS, files);
    at.cache.rememberOutside(source, [note(`${PROJECTS}/outside.md`)]);
    at.saved.keepOpenedPage(source, PROJECTS);
    await later(5000);
    expect(await pages()).toContain(PROJECTS);
    expect(at.cache.cachedBody(source, ABOUT)?.kind).toBe("text");
    expect(at.cache.cachedRows(source, PROJECTS)).toBeDefined();
    expect(at.cache.cachedOutside(source)).toBeDefined();
    return { at, source, deny: () => { denied = true; } };
  }

  test("a refused query clears the source cache, rows, outside notes, tab copy and browser copy", async () => {
    const { at, source, deny } = await keptPage();
    deny();
    await expect(at.cache.readFolder(source, PROJECTS, true)).rejects.toThrow("folder_query_refused");
    await later(0);
    expect(at.cache.cachedFolder(source, PROJECTS)).toBeUndefined();
    expect(at.cache.cachedBody(source, ABOUT)).toBeUndefined();
    expect(at.cache.cachedRows(source, PROJECTS)).toBeUndefined();
    expect(at.cache.cachedOutside(source)).toBeUndefined();
    expect(at.tab.keptSection(source.tabKey!, "folders")).toBeUndefined();
    expect(await pages()).toEqual([]);
    const reload = tab();
    const next = sourceOf({ queryNotes: async () => ({ kind: "noteQuery", rows: [], nextCursor: null }) as never, loadFront: async () => [] });
    await reload.saved.drawSavedPage(next, PROJECTS);
    expect(reload.cache.cachedFolder(next, PROJECTS)).toBeUndefined();
  });

  test("a whole empty answer clears copies, words, rows and outside notes", async () => {
    const { at, source } = await keptPage();
    const emptied = sourceOf({
      queryNotes: async () => ({ kind: "noteQuery", rows: [], nextCursor: null }) as never,
      loadFront: async () => [],
      readBody: async () => ({ text: "# Projects\n\nSecret copy.", encrypted: false }),
    });
    await at.cache.readFolder(emptied, PROJECTS, true);
    await later(0);
    expect(at.cache.cachedFolder(emptied, PROJECTS)?.notes).toEqual([]);
    expect(at.cache.cachedBody(emptied, ABOUT)).toBeUndefined();
    expect(at.cache.cachedRows(emptied, PROJECTS)).toBeUndefined();
    expect(at.cache.cachedOutside(emptied)).toBeUndefined();
    expect(await pages()).toEqual([]);
    expect(source.tabKey).toBe(emptied.tabKey);
  });

  test("a failure while clearing copies stays owed across tabs and reloads", async () => {
    const first = tab();
    await openIn(first, sourceOf());
    await later(5000);
    expect(await pages()).toEqual([FOLDER]);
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
    const keyOf = (folder: string) => ({ workspaceId: "ws_a", scope: "private", folder });
    await first.cache.readFolder(sourceOf({ load: async () => Promise.reject(first.refusal()) }), FOLDER, true).catch(() => {});
    await later(0);
    expect(first.copies.pageCopiesUnclear()).toBe(true);
    const second = tab();
    expect(await second.kept.getPageCopy(keyOf(FOLDER))).toBeNull();
    await second.kept.putPageCopy(keyOf("projects/new"), { read: { notes: [], complete: true }, bodies: [] }, second.copies.pageCopySession());
    await later(0);
    expect(await pages()).toEqual([FOLDER]);
    const reload = tab();
    expect(await reload.kept.getPageCopy(keyOf(FOLDER))).toBeNull();
    broken = false;
    await reload.copies.retryPageCopyClears();
    await later(0);
    expect(await pages()).toEqual([]);
    await reload.kept.putPageCopy(keyOf("projects/new"), { read: { notes: [], complete: true }, bodies: [] }, reload.copies.pageCopySession());
    await later(0);
    expect(await pages()).toEqual(["projects/new"]);
    warn.mockRestore();
  });

  test("a read already in flight does not repopulate cache or tab storage after a refusal or emptied clear", async () => {
    const at = tab();
    let release = (_notes: import("../features/console/files/listBlock/model").ListNote[]) => {};
    const waiting = new Promise<import("../features/console/files/listBlock/model").ListNote[]>((resolve) => (release = resolve));
    const source = sourceOf({
      load: async (folder: string) => {
        if (folder === "a") throw at.refusal();
        if (folder === "b") return waiting.then((notes) => ({ notes, complete: true }));
        return { notes: [], complete: true };
      },
      loadFront: async () => waiting,
    });
    const pending = at.cache.readFronts(source, ["b"]);
    await expect(at.cache.readFolder(source, "a", true)).rejects.toThrow();
    release([{ path: "b/about.md", properties: {}, updatedAt: 1 }]);
    await pending;
    expect(at.cache.cachedFront(source, "b")).toBeUndefined();
    expect(at.tab.keptSection(source.tabKey!, "fronts")).toBeUndefined();

    const at2 = tab();
    let releaseFolder = (_result: ListSource) => {};
    const waitingFolder = new Promise<ListSource>((resolve) => (releaseFolder = resolve));
    const source2 = sourceOf({
      load: async (folder: string) => {
        if (folder === "a") return { notes: [], complete: true };
        if (folder === "b") return waitingFolder;
        return { notes: [], complete: true };
      },
    });
    const pendingFolder = at2.cache.readFolder(source2, "b");
    await at2.cache.readFolder(source2, "a", true);
    releaseFolder({ notes: [{ path: "b/about.md", properties: {}, updatedAt: 1 }], complete: true });
    await pendingFolder;
    expect(at2.cache.cachedFolder(source2, "b")).toBeUndefined();
  });
});

describe("a folder the server now answers with nothing", () => {
  // No about.md: nothing else on the page is refused, so the empty answer is all that says it.
  const PLAN = `${FOLDER}/plan.md`;
  const OTHER = "projects/other/notes.md";
  const note = (path: string) => ({ path, properties: { title: `Title of ${path}` }, updatedAt: 1 });
  const NOTHING: ListSource = { notes: [], complete: true };
  const row = { path: PLAN, name: "plan.md", kind: "file" } as unknown as Parameters<ReturnType<typeof tab>["cache"]["rememberRows"]>[2][number];
  const held = async () => (await Promise.all((await mockStore!.keys()).map((name) => mockStore!.get(name)))).join("\n");

  /** The folder, the page above it, one inside it and an unrelated one, all opened and kept; then a reload. */
  const kept = async () => {
    const at = tab();
    const answers: Record<string, ListSource> = {
      [FOLDER]: { notes: [note(PLAN), note(`${FOLDER}/art/logo.md`)], complete: true },
      [`${FOLDER}/art`]: { notes: [note(`${FOLDER}/art/logo.md`)], complete: true },
      projects: { notes: [note(PLAN), note(OTHER)], complete: true },
      "projects/other": { notes: [note(OTHER)], complete: true },
    };
    const source = sourceOf({ load: async (folder, subfolders) => (subfolders ? answers[folder] : undefined) ?? NOTHING });
    at.cache.rememberRows(source, FOLDER, [row]);
    for (const folder of Object.keys(answers)) await openIn(at, source, folder);
    await later(5000);
    expect((await pages()).length).toBe(4);
    at.cache.forgetPageCache();
    return at;
  };

  test("the page left before the answer: its copy goes, and every copy that holds its notes", async () => {
    const at = await kept();
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const source = sourceOf({ load: () => answered.then(() => NOTHING) });
    await at.saved.drawSavedPage(source, FOLDER);
    expect(at.cache.cachedFolder(source, FOLDER)?.notes.length).toBe(2);
    const reading = at.cache.readFolder(source, FOLDER);
    await later(0);
    answer();
    await reading;
    await later(5000);
    expect(await pages()).toEqual(["projects/other"]);
    expect(await held()).not.toContain("pulse-launch");
    // A reload: a new tab's memory, the same browser.
    const again = tab();
    const next = sourceOf({ load: () => new Promise(() => {}) });
    await again.saved.drawSavedPage(next, FOLDER);
    expect(again.cache.cachedFolder(next, FOLDER)).toBeUndefined();
    expect(again.cache.cachedRows(next, FOLDER)).toBeUndefined();
  });

  test("the page still open: what is kept again holds none of what it had", async () => {
    const at = await kept();
    const source = sourceOf({ load: async () => NOTHING });
    await at.saved.drawSavedPage(source, "projects");
    await openIn(at, source);
    // The page above, drawn a moment ago, must not be handed the notes back either.
    expect(at.cache.cachedFolder(source, "projects")?.notes.map((each) => each.path)).toEqual([OTHER]);
    expect(at.cache.cachedRows(source, FOLDER)).toBeUndefined();
    await later(5000);
    expect((await pages()).sort()).toEqual(["projects/other", FOLDER].sort());
    expect(await held()).not.toContain("plan.md");
  });

  test("an emptied folder clear in one tab stops the other tab's pending save of it", async () => {
    const [first, second] = [tab(), tab()];
    await openIn(second, sourceOf());
    await later(0);
    await first.cache.readFolder(sourceOf({ load: async () => NOTHING }), FOLDER);
    await later(0);
    await later(5000);
    expect(await pages()).toEqual([]);
  });

  test("an emptied-folder clear retries a failed delete and leaves none of the folder's copies", async () => {
    const at = await kept();
    const inner = mockStore!;
    let failed = false;
    mockStore = {
      ...inner,
      remove: async (key) => {
        if (!failed && key.includes("pulse-launch")) {
          failed = true;
          throw new Error("delete failed");
        }
        return inner.remove(key);
      },
    };
    await at.cache.readFolder(sourceOf({ load: async () => NOTHING }), FOLDER);
    await later(0);
    expect(await pages()).toEqual(["projects/other"]);
  });

  test("a clear that keeps failing is reported and blocks saved copies until a retry succeeds", async () => {
    const at = await kept();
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
    await at.cache.readFolder(sourceOf({ load: async () => NOTHING }), FOLDER);
    await later(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("emptied-folder clear"));
    expect(at.copies.pageCopiesUnclear()).toBe(true);
    // Nothing is drawn from the copies while the clear is owed.
    at.cache.forgetPageCache();
    const reader = sourceOf({ load: () => new Promise(() => {}) });
    await at.saved.drawSavedPage(reader, FOLDER);
    expect(at.cache.cachedFolder(reader, FOLDER)).toBeUndefined();
    // Once the store works again, the retry finishes the clear.
    broken = false;
    await at.copies.retryPageCopyClears();
    expect(at.copies.pageCopiesUnclear()).toBe(false);
    expect(await pages()).toEqual(["projects/other"]);
    warn.mockRestore();
  });

  test("a failed read while matching copies fails the clear, keeps it owed, and leaves none after retry", async () => {
    const at = await kept();
    const inner = mockStore!;
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    let broken = true;
    mockStore = {
      ...inner,
      getOrThrow: async (key: string) => {
        if (broken && key.includes('"projects"')) throw new Error("read failed");
        return inner.getOrThrow !== undefined ? inner.getOrThrow(key) : inner.get(key);
      },
    };
    await expect(at.copies.forgetFolderCopies("ws_a", FOLDER)).rejects.toThrow();
    await later(0);
    expect(at.copies.pageCopiesUnclear()).toBe(true);
    expect(await pages()).toContain("projects");
    broken = false;
    await at.copies.retryPageCopyClears();
    expect(at.copies.pageCopiesUnclear()).toBe(false);
    expect(await pages()).toEqual(["projects/other"]);
    warn.mockRestore();
  });

  test("an answer that is not whole, or a folder that only shares its name's start, clears nothing", async () => {
    const at = await kept();
    await at.cache.readFolder(sourceOf({ load: async () => ({ notes: [], complete: false }) }), FOLDER);
    await at.cache.readFolder(sourceOf({ load: async () => null }), FOLDER);
    await at.cache.readFolder(sourceOf({ load: async () => NOTHING }), "projects/pulse");
    await later(0);
    expect((await pages()).length).toBe(4);
  });
});

describe("signing out with a second tab open", () => {
  test("a page the second tab opened just before is not saved after it", async () => {
    const [first, second] = [tab(), tab()];
    await openIn(first, sourceOf());
    await later(5000);
    await openIn(second, sourceOf(), "projects");
    await later(500);
    expect((await first.forget.forgetLocalCopies()).verdict).not.toBe("left-behind");
    expect(await pages()).toEqual([]);
    await later(10_000);
    expect(await pages()).toEqual([]);
  });

  test("nor is one it goes on to open before it learns of the sign-out", async () => {
    const [first, second] = [tab(), tab()];
    const source = sourceOf();
    await openIn(second, source, "projects");
    await first.forget.forgetLocalCopies();
    await openIn(second, source, "areas");
    await later(10_000);
    expect(await pages()).toEqual([]);
  });

  test("a save already being written when the sign-out clears is not left", async () => {
    const [first, second] = [tab(), tab()];
    await openIn(second, sourceOf());
    // The save's own write is held until the clear is over.
    const inner = mockStore!;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    mockStore = { ...inner, set: async (key, value) => (key.startsWith("page.v1:") ? held.then(() => inner.set(key, value)) : inner.set(key, value)), setWhile: async (...args) => held.then(() => inner.setWhile(...args)) };
    await later(3000);
    await first.forget.forgetLocalCopies();
    release();
    await later(1000);
    expect(await pages()).toEqual([]);
  });

  test("the next session keeps its pages, in either tab", async () => {
    const [first, second] = [tab(), tab()];
    await openIn(second, sourceOf());
    await first.forget.forgetLocalCopies();
    await openIn(first, sourceOf(), "projects");
    await openIn(second, sourceOf(), "areas");
    await later(5000);
    expect((await pages()).sort()).toEqual(["areas", "projects"]);
  });

  test("a tab that finds itself signed out drops what it holds and what it saved meanwhile", async () => {
    const [first, second] = [tab(), tab()];
    await first.forget.forgetLocalCopies();
    // Opened after the clear, while the sign-out was still on its way to the server.
    const source = sourceOf();
    await openIn(second, source);
    await later(5000);
    await openIn(second, source, "projects");
    await second.forget.forgetOpenedPages();
    expect(second.cache.cachedFolder(source, FOLDER)).toBeUndefined();
    await later(5000);
    expect(await pages()).toEqual([]);
  });
});

test("the first load's way in draws the saved page, once the code that draws it is here", async () => {
  const at = tab();
  await openIn(at, sourceOf());
  await later(5000);
  // The reloaded tab is the test's own modules, not `tab()`: the drawing code is asked for later, after `isolateModules`.
  const next = sourceOf();
  await openSavedPage(next, FOLDER);
  expect(folderIsSaved(next, FOLDER)).toBe(true);
  expect(cachedFolder(next, FOLDER)?.notes.map((note) => note.path)).toEqual([ABOUT]);
});
