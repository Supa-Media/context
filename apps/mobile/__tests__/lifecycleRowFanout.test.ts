/**
 * @jest-environment jsdom
 */

/**
 * SUPA-203 (2026-12-23): a Projects page's rows each read their own lifecycle.csv by name on every change to the
 * device's notes, about 150 `/files/read` calls at once into one workspace object, which overloaded it. A change now
 * waits for the page's own folder re-read, which brings every sheet back in one call; a row reads by name only what
 * that read did not refresh, a bounded few at a time and once per path.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { forgetPageCache, readFolder } from "../features/console/files/folderPage/pageCache";
import { lifecycleCandidates } from "../features/console/files/folderPage/projects/lifecycle";
import {
  FRESH_READS,
  forgetFreshLifecycleReads,
  useNearestLifecycle,
  type NearestLifecycle,
} from "../features/console/files/folderPage/projects/useNearestLifecycle";
import type { FolderListSource, ListNote, ListSource } from "../features/console/files/listBlock/model";

const PROJECTS = 60;
const slugs = Array.from({ length: PROJECTS }, (_, at) => `p${at}`);
const sheetOf = (slug: string) => `projects/${slug}/lifecycle.csv`;
const sheetText = (slug: string, state: string) => `id,step,state\ncode,Code complete,${state}\n`;

interface Fake {
  readonly source: FolderListSource;
  /** Every `readBody` path asked, in order. */
  readonly bodyReads: string[];
  /** Most `readBody` calls running at once. */
  peak: number;
  state: string;
  /** Tell every subscriber the notes changed, as the device's sync does. */
  signal(): void;
}

function fakeSource(options: { sheets: boolean }): Fake {
  const listeners = new Set<() => void>();
  let running = 0;
  const fake: Fake = {
    bodyReads: [],
    peak: 0,
    state: "active",
    signal: () => {
      for (const listener of [...listeners]) listener();
    },
    source: {
      load: async (folder: string): Promise<ListSource | null> => {
        if (folder !== "projects") return { notes: [], complete: true };
        const notes: ListNote[] = slugs.map((slug) => ({ path: `projects/${slug}/about.md`, properties: {}, updatedAt: 1 }));
        return {
          notes,
          complete: true,
          ...(options.sheets ? { sheets: slugs.map((slug) => ({ path: sheetOf(slug), text: sheetText(slug, fake.state) })) } : {}),
        };
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      readBody: async (path: string) => {
        fake.bodyReads.push(path);
        running += 1;
        fake.peak = Math.max(fake.peak, running);
        await new Promise((resolve) => setTimeout(resolve, 1));
        running -= 1;
        const slug = /^projects\/([^/]+)\/lifecycle\.csv$/.exec(path)?.[1];
        return slug === undefined ? null : { text: sheetText(slug, fake.state), encrypted: false };
      },
    },
  };
  return fake;
}

/** One row's step and one board card per project, as the Projects page draws them both. */
function mountRows(source: FolderListSource, seen: Map<string, NearestLifecycle | null>) {
  function Row({ slug, copy }: { slug: string; copy: number }) {
    const nearest = useNearestLifecycle(source, lifecycleCandidates(`projects/${slug}`, "folder"));
    seen.set(`${slug}#${copy}`, nearest);
    return null;
  }
  // The page itself: re-reads its folder at once on every change, as `useFolderPage` does.
  function Page() {
    return createElement(
      Fragment,
      null,
      slugs.flatMap((slug) => [createElement(Row, { key: `${slug}a`, slug, copy: 0 }), createElement(Row, { key: `${slug}b`, slug, copy: 1 })]),
    );
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(Page)));
  const stopPage = source.subscribe!(() => void readFolder(source, "projects", true));
  return () => {
    stopPage();
    act(() => root.unmount());
    container.remove();
  };
}

async function settle() {
  for (let round = 0; round < 40; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });
  }
}

const stateOf = (nearest: NearestLifecycle | null | undefined) =>
  nearest?.body.kind === "text" ? /code,Code complete,(\w+)/.exec(nearest.body.text)?.[1] : nearest?.body.kind;

describe("Projects rows on a change (SUPA-203)", () => {
  beforeEach(() => {
    forgetPageCache();
    forgetFreshLifecycleReads();
  });
  afterEach(() => {
    forgetPageCache();
    forgetFreshLifecycleReads();
  });

  test("a change reads no sheet by name when the page's folder read brings them all", async () => {
    const fake = fakeSource({ sheets: true });
    await readFolder(fake.source, "projects");
    const seen = new Map<string, NearestLifecycle | null>();
    const unmount = mountRows(fake.source, seen);
    await settle();
    expect(fake.bodyReads).toEqual([]);
    expect(stateOf(seen.get("p0#0"))).toBe("active");

    fake.state = "done";
    act(() => fake.signal());
    await settle();
    // Before SUPA-203 this was one read per row per change: 120 here.
    expect(fake.bodyReads).toEqual([]);
    for (const slug of slugs) {
      expect(stateOf(seen.get(`${slug}#0`))).toBe("done");
      expect(stateOf(seen.get(`${slug}#1`))).toBe("done");
    }
    unmount();
  });

  test("without bulk sheets, a change reads each sheet once, a few at a time", async () => {
    const fake = fakeSource({ sheets: false });
    const seen = new Map<string, NearestLifecycle | null>();
    const unmount = mountRows(fake.source, seen);
    await settle();
    fake.bodyReads.length = 0;
    fake.peak = 0;

    fake.state = "done";
    act(() => fake.signal());
    await settle();
    // Two rows per project, one read per sheet, never more than FRESH_READS at once.
    expect([...fake.bodyReads].sort()).toEqual(slugs.map(sheetOf).sort());
    expect(fake.peak).toBeLessThanOrEqual(FRESH_READS);
    for (const slug of slugs) expect(stateOf(seen.get(`${slug}#1`))).toBe("done");
    unmount();
  });
});
