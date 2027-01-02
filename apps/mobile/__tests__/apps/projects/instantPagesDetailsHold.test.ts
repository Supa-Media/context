/**
 * @jest-environment jsdom
 */
/**
 * Instant pages A4 (SUPA-272): a Projects List holds its place until each row's lifecycle and the outside projects
 * are in, so rows are drawn once in their final group; capped so a slow read never strands the page.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { FolderPage } from "../../../features/console/files/folderPage/FolderPage";
import { folderItems, type FolderItem } from "../../../features/console/files/folderPage/model";
import { forgetPageCache } from "../../../features/console/files/folderPage/pageCache";
import { DETAILS_WAIT_MS, holdsForDetails, useDetailsHold } from "../../../features/console/files/folderPage/detailsHold";
import { useDerivedProjectItemsState } from "@context/projects/screens/logic/useDerivedProjectItems";
import { useOutsideProjectsState } from "@context/projects/screens/logic/useOutsideProjects";
import { projectsLook, setProjectsRedesign } from "../../../features/console/files/folderPage/projectsLook";
import type { FolderPageHost } from "../../../features/console/files/folderPage/useFolderPage";
import type { FolderListSource, ListNote } from "../../../features/console/files/listBlock/model";
import type { FileEntry } from "../../../features/console/files/types";

const NOW = new Date(2026, 11, 21, 12).getTime();
const SHEET_DONE = "id,step,type,owner,approvers,state,by,at,approved,note,due\ncode,Code,blocking,Ada,,done,,,,,\nlive,Live,blocking,Ada,,done,,,,,";

const entry = (slug: string): FileEntry => ({
  kind: "folder",
  path: `projects/${slug}`,
  name: slug,
  visibility: "team",
  inherited: "team",
  exception: false,
  readOnly: false,
});

const about = (slug: string, id: string): ListNote => ({
  path: `projects/${slug}/about.md`,
  properties: { id, status: "in progress", priority: "p1" },
  updatedAt: NOW,
  heading: slug,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const roots: (() => void)[] = [];
function mount(node: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => root.render(node));
  return container;
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

beforeEach(() => forgetPageCache());
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  forgetPageCache();
  jest.useRealTimers();
});

describe("holdsForDetails", () => {
  test("holds only while on, unknown and inside the cap", () => {
    expect(holdsForDetails(true, false, false)).toBe(true);
    expect(holdsForDetails(false, false, false)).toBe(false);
    expect(holdsForDetails(true, true, false)).toBe(false);
    expect(holdsForDetails(true, false, true)).toBe(false);
  });
});

describe("useDetailsHold", () => {
  // One component type for every render, so React keeps its state between them as a page does.
  function Probe({ page, on, known, out }: { page: string; on: boolean; known: boolean; out: { holding?: boolean } }) {
    out.holding = useDetailsHold(page, on, known, 100);
    return null;
  }
  function probe(page: string, on: boolean, known: boolean, out: { holding?: boolean }) {
    return createElement(Probe, { page, on, known, out });
  }

  test("lets go after the cap, and starts again for another page", () => {
    jest.useFakeTimers();
    const out: { holding?: boolean } = {};
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    act(() => root.render(probe("projects", true, false, out)));
    expect(out.holding).toBe(true);
    act(() => jest.advanceTimersByTime(99));
    expect(out.holding).toBe(true);
    act(() => jest.advanceTimersByTime(2));
    expect(out.holding).toBe(false);
    act(() => root.render(probe("projects/sub", true, false, out)));
    expect(out.holding).toBe(true);
    act(() => root.render(probe("projects/sub", true, true, out)));
    expect(out.holding).toBe(false);
  });

  test("once a page has drawn, a later unknown detail never puts it back behind the loading place", () => {
    const out: { holding?: boolean } = {};
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    act(() => root.render(probe("projects", true, false, out)));
    expect(out.holding).toBe(true);
    act(() => root.render(probe("projects", true, true, out)));
    expect(out.holding).toBe(false);
    // A task made a folder: its sheet path is new and unread, but the page is already drawn.
    act(() => root.render(probe("projects", true, false, out)));
    expect(out.holding).toBe(false);
  });

  test("never holds with the switch off", () => {
    const out: { holding?: boolean } = {};
    mount(probe("projects", false, false, out));
    expect(out.holding).toBe(false);
  });

  test("the default cap is short enough that a page never waits long", () => {
    expect(DETAILS_WAIT_MS).toBeLessThanOrEqual(3000);
  });
});

describe("known flags", () => {
  test("useDerivedProjectItemsState is known only once every own lifecycle.csv answered", async () => {
    const read = deferred<{ text: string; encrypted: boolean } | null>();
    const source: FolderListSource = { load: async () => null, readBody: () => read.promise };
    const items: readonly FolderItem[] = folderItems("projects", [entry("alpha")], [about("alpha", "SUPA-1")]).items;
    const out: { known?: boolean; status?: string } = {};
    function Probe() {
      const state = useDerivedProjectItemsState(items, source);
      out.known = state.known;
      out.status = state.items[0]?.status;
      return null;
    }
    mount(createElement(Probe));
    await flush();
    expect(out.known).toBe(false);
    read.resolve({ text: SHEET_DONE, encrypted: false });
    await flush();
    expect(out.known).toBe(true);
    expect(out.status).toBe("finished");
  });

  test("a source that cannot read bodies is known at once", () => {
    const items = folderItems("projects", [entry("alpha")], [about("alpha", "SUPA-1")]).items;
    const out: { known?: boolean } = {};
    function Probe() {
      out.known = useDerivedProjectItemsState(items, { load: async () => null }).known;
      return null;
    }
    mount(createElement(Probe));
    expect(out.known).toBe(true);
  });

  test("useOutsideProjectsState is known once the first read answers, a refusal included", async () => {
    const load = deferred<readonly ListNote[] | null>();
    const source: FolderListSource = { load: async () => null, loadProjects: () => load.promise };
    const out: { known?: boolean } = {};
    function Probe() {
      out.known = useOutsideProjectsState(source, true).known;
      return null;
    }
    mount(createElement(Probe));
    expect(out.known).toBe(false);
    load.reject(new Error("refused"));
    await flush();
    expect(out.known).toBe(true);
  });

  test("useOutsideProjectsState is known at once where it is off", () => {
    const out: { known?: boolean } = {};
    function Probe() {
      out.known = useOutsideProjectsState({ load: async () => null, loadProjects: async () => [] }, false).known;
      return null;
    }
    mount(createElement(Probe));
    expect(out.known).toBe(true);
  });
});

describe("FolderPage Projects List draws once its rows' details are in", () => {
  beforeEach(() => {
    setProjectsRedesign(true);
    Object.defineProperty(document.documentElement, "clientWidth", { value: 390, configurable: true });
    Object.defineProperty(document.documentElement, "clientHeight", { value: 844, configurable: true });
    window.dispatchEvent(new Event("resize"));
  });
  afterEach(() => {
    setProjectsRedesign(null as unknown as boolean);
    projectsLook.redesign = false;
  });

  function page(source: FolderListSource) {
    const host: FolderPageHost = { source, workspaceId: "ws_test", people: [] };
    return mount(
      createElement(SafeAreaProvider, {
        initialMetrics: { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } },
        children: createElement(FolderPage, {
          folder: "projects",
          rows: [entry("alpha"), entry("beta")],
          listingLoading: false,
          host,
          fallbackTitle: "Projects",
          compact: true,
          pageWidth: 390,
          onSelect: () => undefined,
          rule: null,
          files: null,
        }),
      }),
    );
  }

  const notes = { notes: [about("alpha", "SUPA-1"), about("beta", "SUPA-2")], complete: true };

  test("holds the place while a lifecycle sheet and the outside projects are on their way, then draws final groups", async () => {
    const sheet = deferred<{ text: string; encrypted: boolean } | null>();
    const outside = deferred<readonly ListNote[] | null>();
    const source: FolderListSource = {
      load: async () => notes,
      readBody: async (path: string) => (path === "projects/alpha/lifecycle.csv" ? await sheet.promise : null),
      loadProjects: () => outside.promise,
    };
    const container = page(source);
    await flush();
    // The notes are in, but alpha's sheet is not: drawing now would show it In progress, then move it.
    expect(container.querySelector('[data-testid="folder-page-loading"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="projects-ranked"]')).toBeNull();
    sheet.resolve({ text: SHEET_DONE, encrypted: false });
    await flush();
    expect(container.querySelector('[data-testid="folder-page-loading"]')).not.toBeNull();
    outside.resolve([]);
    await flush();
    expect(container.querySelector('[data-testid="folder-page-loading"]')).toBeNull();
    // Drawn once, with alpha already counted as finished: only beta is active.
    expect(container.querySelector('[data-testid="projects-counts"]')?.textContent).toContain("1 active");
  }, 60_000);

  test("a read that never answers holds no longer than the cap", async () => {
    jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick"] });
    const source: FolderListSource = {
      load: async () => notes,
      readBody: () => new Promise<{ text: string; encrypted: boolean } | null>(() => {}),
      loadProjects: async () => [],
    };
    const container = page(source);
    await flush();
    expect(container.querySelector('[data-testid="folder-page-loading"]')).not.toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(DETAILS_WAIT_MS + 10);
    });
    await flush();
    expect(container.querySelector('[data-testid="folder-page-loading"]')).toBeNull();
    expect(container.querySelector('[data-testid="projects-counts"]')?.textContent).toContain("2 active");
  }, 60_000);
});
