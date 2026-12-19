/**
 * @jest-environment jsdom
 */

/**
 * Regression tests for Projects page slow loads on native mobile and fake
 * "0 active / P0 · 0" empty renders while data is still arriving:
 *
 * 1. `FolderPage` holds a loading placeholder (`projects-waiting`) instead of
 *    rendering fake `0 active / P0 · 0` while `notes` are still in flight.
 * 2. `FolderPage` draws projects immediately from loaded `notes` when the
 *    folder's listing (`rows`) is still loading (`listingLoading={true}`).
 * 3. `mirroredListNotes(..., depth)` filters by `depth` before reading file
 *    bodies from disk, avoiding full-subtree reads on native mobile.
 * 4. `folderListSource` coalesces concurrent `ask()` requests and never caches
 *    an empty incomplete (`available: false`) server response for 15s.
 * 5. `useDerivedProjectItems` reacts to `pageCache` bulk updates with zero
 *    per-row network calls and bounds fallback `readBody` concurrency.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { FolderPage } from "../features/console/files/folderPage/FolderPage";
import { folderItems, type FolderItem } from "../features/console/files/folderPage/model";
import { forgetPageCache, rememberBody } from "../features/console/files/folderPage/pageCache";
import { useDerivedProjectItems } from "../features/console/files/folderPage/projects/useDerivedProjectItems";
import { projectsLook, setProjectsRedesign } from "../features/console/files/folderPage/projectsLook";
import type { FolderPageHost } from "../features/console/files/folderPage/useFolderPage";
import type { FolderListSource, ListNote, ListSource } from "../features/console/files/listBlock/model";
import type { FileEntry } from "../features/console/files/types";
import { folderListSource } from "../features/offline/folderListSource";
import { currentEpoch } from "../features/offline/epoch";
import { putMirroredNotes } from "../features/offline/mirror";
import { forgetMirrorLists, mirroredListNotes } from "../features/offline/mirrorLists";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";

const NOW = new Date(2026, 11, 19, 12).getTime();

const makeEntry = (slug: string): FileEntry => ({
  kind: "folder",
  path: `projects/${slug}`,
  name: slug,
  visibility: "team",
  inherited: "team",
  exception: false,
  readOnly: false,
});

const makeProjectNote = (slug: string, id: string, status = "in progress", priority = "p0"): ListNote => ({
  path: `projects/${slug}/about.md`,
  properties: { id, status, priority },
  updatedAt: NOW,
  heading: slug,
});

describe("FolderPage Projects loading states (no fake 0 active / P0 · 0)", () => {
  const roots: (() => void)[] = [];

  beforeEach(() => {
    forgetPageCache();
    setProjectsRedesign(true);
    Object.defineProperty(document.documentElement, "clientWidth", { value: 390, configurable: true });
    Object.defineProperty(document.documentElement, "clientHeight", { value: 844, configurable: true });
    window.dispatchEvent(new Event("resize"));
  });

  afterEach(() => {
    while (roots.length > 0) roots.pop()!();
    document.body.innerHTML = "";
    forgetPageCache();
    setProjectsRedesign(null as unknown as boolean);
    projectsLook.redesign = false;
  });

  function mountFolderPage(props: {
    rows: readonly FileEntry[];
    listingLoading?: boolean;
    source: FolderListSource;
  }) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const host: FolderPageHost = {
      source: props.source,
      workspaceId: "ws_test",
      people: [],
    };
    act(() => {
      root.render(
        createElement(SafeAreaProvider, {
          initialMetrics: { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } },
          children: createElement(FolderPage, {
            folder: "projects",
            rows: props.rows,
            listingLoading: props.listingLoading,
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
    });
    return container;
  }

  test("shows projects-waiting instead of fake 0 active / P0 · 0 while notes are still loading", async () => {
    let resolveLoad!: (value: ListSource | null) => void;
    const pendingLoad = new Promise<ListSource | null>((resolve) => {
      resolveLoad = resolve;
    });
    const source: FolderListSource = {
      load: () => pendingLoad,
    };

    const container = mountFolderPage({
      rows: [makeEntry("alpha"), makeEntry("beta")],
      listingLoading: false,
      source,
    });

    // While notes have not landed, RankedList must NOT render fake 0 active / P0 · 0.
    expect(container.querySelector('[data-testid="projects-waiting"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="projects-ranked"]')).toBeNull();

    // Once notes land, RankedList renders with real active projects.
    await act(async () => {
      resolveLoad({
        notes: [makeProjectNote("alpha", "SUPA-1"), makeProjectNote("beta", "SUPA-2")],
        complete: true,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="projects-waiting"]')).toBeNull();
    const counts = container.querySelector('[data-testid="projects-counts"]');
    expect(counts?.textContent).toContain("2 active");
  });

  test("renders projects immediately from loaded notes when folder listing is still loading (rows=[])", async () => {
    const source: FolderListSource = {
      load: async () => ({
        notes: [makeProjectNote("alpha", "SUPA-1"), makeProjectNote("beta", "SUPA-2")],
        complete: true,
      }),
    };

    const container = mountFolderPage({
      rows: [],
      listingLoading: true,
      source,
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const counts = container.querySelector('[data-testid="projects-counts"]');
    expect(counts?.textContent).toContain("2 active");
  });
});

describe("mirroredListNotes depth filtering (native mobile)", () => {
  beforeEach(() => forgetMirrorLists());
  afterEach(() => forgetMirrorLists());

  test("skips reading deep subtree files from disk when depth is specified", async () => {
    const base = memoryMirrorStore();
    const readPaths: string[] = [];
    const store: MirrorStore = {
      ...base,
      readBody: async (scope, ws, slot, path) => {
        readPaths.push(path);
        return await base.readBody(scope, ws, slot, path);
      },
    };
    await putMirroredNotes(
      store,
      currentEpoch(),
      "team",
      "ws_depth",
      [
        { path: "projects/alpha/about.md", etag: "e1", updatedAt: NOW, visibility: "team", inherited: "team", exception: false, readOnly: false, text: "---\nid: SUPA-1\nstatus: in progress\n---\n# Alpha\n" },
        { path: "projects/alpha/sessions/2026/run.md", etag: "e2", updatedAt: NOW, visibility: "team", inherited: "team", exception: false, readOnly: false, text: "# Deep session log\n" },
        { path: "projects/alpha/deep/a/b/log.md", etag: "e3", updatedAt: NOW, visibility: "team", inherited: "team", exception: false, readOnly: false, text: "# Very deep log\n" },
      ],
      () => new Set<string>(),
      NOW,
    );
    readPaths.length = 0;

    const result = await mirroredListNotes(store, "team", "ws_depth", "projects", true, 2);
    expect(result).not.toBeNull();
    expect(result!.notes.map((n) => n.path)).toEqual(["projects/alpha/about.md"]);
    // Only the 1 depth-2 note must be read from disk; deep files must NEVER be read.
    expect(readPaths).toEqual(["projects/alpha/about.md"]);
  });
});

describe("folderListSource coalescing and unavailable-answer handling", () => {
  test("coalesces concurrent deviceFirst ask() calls and does not cache available:false empty answers", async () => {
    let calls = 0;
    let resolveFirst!: (value: { available: boolean; notes: { path: string; props: string }[]; cursor: null; missing: string[] }) => void;
    const first = new Promise<{ available: boolean; notes: { path: string; props: string }[]; cursor: null; missing: string[] }>((resolve) => {
      resolveFirst = resolve;
    });

    const source = folderListSource({
      workspaceId: "ws_coal",
      scope: "team",
      canEdit: false,
      deviceFirst: true,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        readNote: async () => {
          throw new Error("unused");
        },
        readNotes: async () => [],
        writeNote: async () => {
          throw new Error("unused");
        },
        folderNotes: async () => {
          calls += 1;
          if (calls === 1) return await first;
          return {
            available: true,
            notes: [{ path: "projects/alpha/about.md", props: JSON.stringify({ properties: { id: "SUPA-1" } }) }],
            cursor: null,
            missing: [],
          };
        },
      },
    });

    // Two concurrent loads must share ONE in-flight folderNotes call.
    const p1 = source.load("projects", true, 2);
    const p2 = source.load("projects", true, 2);
    resolveFirst({ available: false, notes: [], cursor: null, missing: [] });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(calls).toBe(1);
    expect(r1?.notes).toEqual([]);
    expect(r2?.notes).toEqual([]);

    // Because the first answer was available:false (empty & incomplete), the next load must ask again immediately.
    const r3 = await source.load("projects", true, 2);
    expect(calls).toBe(2);
    expect(r3?.notes.map((n) => n.path)).toEqual(["projects/alpha/about.md"]);
  });
});

describe("useDerivedProjectItems avoids N+1 storms and reacts to pageCache", () => {
  const roots: (() => void)[] = [];

  beforeEach(() => forgetPageCache());
  afterEach(() => {
    while (roots.length > 0) roots.pop()!();
    document.body.innerHTML = "";
    forgetPageCache();
  });

  test("derives synchronously from pageCache and re-derives on bulk rememberBody with zero readBody calls", async () => {
    const readBody = jest.fn(async () => null);
    const listeners = new Set<() => void>();
    const source: FolderListSource = {
      load: async () => null,
      readBody,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };

    const entries = [makeEntry("alpha")];
    const items = folderItems("projects", entries, [makeProjectNote("alpha", "SUPA-1", "in progress")]).items;
    rememberBody(source, "projects/alpha/lifecycle.csv", {
      kind: "text",
      text: "id,step,type,owner,approvers,state,by,at,approved,note,due\ncode,Code,blocking,Ada,,done,,,,,\nlive,Live,blocking,Ada,,waiting,,,,,",
    });

    let latest: FolderItem[] = [];
    function Probe() {
      latest = useDerivedProjectItems(items, source);
      return null;
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });

    await act(async () => {
      root.render(createElement(Probe));
      await Promise.resolve();
    });
    expect(latest[0]?.status).toBe("verifying");
    expect(readBody).toHaveBeenCalledTimes(0);

    // Firing source.subscribe must NOT trigger a fresh readBody storm; updating pageCache re-derives immediately.
    await act(async () => {
      for (const listener of listeners) listener();
      rememberBody(source, "projects/alpha/lifecycle.csv", {
        kind: "text",
        text: "id,step,type,owner,approvers,state,by,at,approved,note,due\ncode,Code,blocking,Ada,,done,,,,,\nlive,Live,blocking,Ada,,done,,,,,",
      });
      await Promise.resolve();
    });
    expect(latest[0]?.status).toBe("finished");
    expect(readBody).toHaveBeenCalledTimes(0);
  });

  test("bounds fallback readBody concurrency to at most 6 in flight at once", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const source: FolderListSource = {
      load: async () => null,
      readBody: async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        inFlight -= 1;
        return null;
      },
    };

    const slugs = Array.from({ length: 18 }, (_, i) => `proj-${i}`);
    const entries = slugs.map(makeEntry);
    const notes = slugs.map((slug, i) => makeProjectNote(slug, `SUPA-${i + 1}`));
    const items = folderItems("projects", entries, notes).items;

    function Probe() {
      useDerivedProjectItems(items, source);
      return null;
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });

    await act(async () => {
      root.render(createElement(Probe));
      await new Promise((resolve) => setTimeout(resolve, 80));
    });

    expect(maxInFlight).toBeGreaterThan(0);
    expect(maxInFlight).toBeLessThanOrEqual(6);
  });
});
