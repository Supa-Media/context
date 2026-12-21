/**
 * @jest-environment jsdom
 */

/**
 * A NOTE'S READ STARTS WHEN THE POINTER REACHES ITS ROW.
 *
 * Owner, 2026-10-11: "speed is essential, especially for a notetaking app."
 * `notePrefetch.ts` asks for the read on hover or press-in, and the open that
 * follows uses that answer instead of asking again. These hold the rules that
 * keep it the read, early, and never a stale copy: used once, young or
 * nothing, failures forgotten, and never for the note the editor holds.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing, OpenNote } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
/** Every call, in order, so a test can assert on absence as well as presence. */
const calls: { name: string; args: unknown }[] = [];

/**
 * `useAction` and `useMutation` both record; `useQuery` returns undefined.
 *
 * The hook reads `listShares` through `useQuery` as of the share work, and a
 * query that never resolves is the honest stand-in here — every assertion below
 * is about what the console *sends*, and `undefined` is what a real console
 * shows before the subscription lands.
 */
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => {
      calls.push({ name, args });
      return actions[name]!(args);
    };
    return bound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});

import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { afterNoteOpens } from "../features/console/files/noteFirst";
import {
  PREFETCH_FRESH_MS,
  PREFETCH_LIMIT,
  PREFETCH_SHOWN_FRESH_MS,
  PREFETCH_SHOWN_LIMIT,
  createNotePrefetch,
  splitBatch,
} from "../features/console/files/fileBrowser/notePrefetch";

const NOTE = "1-projects/note.md";
const FOLDER = "1-projects";
const PRIVACY = "privacy.md";

function entry(path: string, kind: "file" | "folder", readOnly = false) {
  return {
    kind,
    path,
    name: path.split("/").pop()!,
    visibility: "private" as const,
    inherited: "private" as const,
    exception: false,
    readOnly,
  };
}

const ROOT: FolderListing = {
  path: "",
  folderDefault: "private",
  entries: [entry(NOTE, "file"), entry(FOLDER, "folder"), entry(PRIVACY, "file", true)],
  truncated: false,
  manifestUsable: true,
};

function openNote(path: string, readOnly: boolean): OpenNote {
  return {
    path,
    text: "# original\n",
    etag: "etag-1",
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly,
  };
}

function name(fn: string): string {
  return `functions/files:${fn}`;
}

let browser: FileBrowser;

function mount(options: { canEdit: boolean; isOwner?: boolean }): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", ...options });
    return null;
  }
  act(() => {
    root.render(createElement(Probe));
  });
  return () => {
    act(() => root.unmount());
    container.remove();
  };
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}



describe("createNotePrefetch", () => {
  let clock = 0;
  const now = () => clock;
  beforeEach(() => {
    clock = 1_000;
  });

  test("an early read is handed to the open that follows, once", async () => {
    const early = createNotePrefetch<string>(now);
    let starts = 0;
    early.prefetch("a", async () => {
      starts += 1;
      return "A";
    });
    early.prefetch("a", async () => {
      starts += 1;
      return "A again";
    });
    expect(starts).toBe(1);
    await expect(early.take("a")).resolves.toBe("A");
    expect(early.take("a")).toBeUndefined();
  });

  test("an early read past its freshness is dropped, not used", () => {
    const early = createNotePrefetch<string>(now);
    early.prefetch("a", async () => "A");
    clock += PREFETCH_FRESH_MS;
    expect(early.take("a")).toBeUndefined();
  });

  test("a stale one is asked again on the next hover", async () => {
    const early = createNotePrefetch<string>(now);
    early.prefetch("a", async () => "old");
    clock += PREFETCH_FRESH_MS + 1;
    early.prefetch("a", async () => "new");
    await expect(early.take("a")).resolves.toBe("new");
  });

  test("a failed early read is forgotten, so the open asks again", async () => {
    const early = createNotePrefetch<string>(now);
    early.prefetch("a", async () => {
      throw new Error("offline");
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(early.take("a")).toBeUndefined();
  });

  test("a start that throws is no entry and no crash", () => {
    const early = createNotePrefetch<string>(now);
    early.prefetch("a", () => {
      throw new Error("no client");
    });
    expect(early.take("a")).toBeUndefined();
  });

  test("hovering down a long list keeps only the last few", () => {
    const early = createNotePrefetch<string>(now);
    for (let index = 0; index <= PREFETCH_LIMIT; index += 1) early.prefetch(`n${index}`, async () => `N${index}`);
    expect(early.take("n0")).toBeUndefined();
    expect(early.take(`n${PREFETCH_LIMIT}`)).toBeDefined();
  });
});

describe("notes listed on screen (Dev, 2026-12-21)", () => {
  let clock = 0;
  const now = () => clock;

  test("a listed note's read outlives a hover's, and is dropped after its own freshness", () => {
    const early = createNotePrefetch<string>(now);
    early.prefetch("a", async () => "A", PREFETCH_SHOWN_FRESH_MS);
    clock += PREFETCH_FRESH_MS + 1;
    expect(early.wants("a")).toBe(false);
    expect(early.take("a")).toBeDefined();
    early.prefetch("b", async () => "B", PREFETCH_SHOWN_FRESH_MS);
    clock += PREFETCH_SHOWN_FRESH_MS;
    expect(early.wants("b")).toBe(true);
    expect(early.take("b")).toBeUndefined();
  });

  test("one batch is handed out per path; a path it left out is a failed read", async () => {
    let batches = 0;
    const reads = splitBatch(["a", "b"], async () => {
      batches += 1;
      return new Map([["a", "A"]]);
    });
    await expect(reads.get("a")).resolves.toBe("A");
    await expect(reads.get("b")).rejects.toThrow();
    expect(batches).toBe(1);
  });

  test("a failed batch fails every path, with nothing left unhandled", async () => {
    const reads = splitBatch(["a"], async () => {
      throw new Error("offline");
    });
    await expect(reads.get("a")).rejects.toThrow("offline");
  });

  test("a list reads ahead about a screen's worth, never the whole folder", () => {
    expect(PREFETCH_SHOWN_LIMIT).toBeLessThanOrEqual(PREFETCH_LIMIT);
  });
});

describe("FileBrowser.prefetch", () => {
  let unmount: (() => void) | null = null;
  const reads = () => calls.filter((call) => call.name === name("readNote"));

  beforeEach(() => {
    calls.length = 0;
    actions[name("listFiles")] = async () => ROOT;
    actions[name("readNote")] = async (args: never) => openNote((args as { path: string }).path, false);
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
  });

  test("hovering a note and then opening it reads it once", async () => {
    unmount = mount({ canEdit: true });
    await settle();
    act(() => browser.prefetch?.(NOTE));
    expect(reads()).toHaveLength(1);
    await act(async () => {
      browser.select(NOTE);
    });
    await settle();
    expect(reads()).toHaveLength(1);
    expect(browser.editor.path).toBe(NOTE);
    expect(browser.editor.draft).toBe("# original\n");
  });

  test("opening it again later asks the server again", async () => {
    unmount = mount({ canEdit: true });
    await settle();
    act(() => browser.prefetch?.(NOTE));
    await act(async () => {
      browser.select(NOTE);
    });
    await settle();
    await act(async () => {
      browser.select(FOLDER);
    });
    await settle();
    await act(async () => {
      browser.select(NOTE);
    });
    await settle();
    expect(reads()).toHaveLength(2);
  });

  test("the note the editor holds is never read ahead: its answer would predate the typing", async () => {
    unmount = mount({ canEdit: true });
    await settle();
    await act(async () => {
      browser.select(NOTE);
    });
    await settle();
    const before = reads().length;
    act(() => browser.prefetch?.(NOTE));
    expect(reads()).toHaveLength(before);
  });

  test("listed notes are read in one batch, and a tap on one opens with no read of its own", async () => {
    const batches: unknown[] = [];
    actions[name("readNotes")] = async (args: never) => {
      batches.push(args);
      const paths = (args as { paths: string[] }).paths;
      return { kind: "notes", results: paths.map((path) => ({ path, outcome: "read", note: openNote(path, false) })) };
    };
    unmount = mount({ canEdit: true });
    await settle();
    await act(async () => {
      browser.prefetchShown?.([NOTE, FOLDER]);
    });
    await settle();
    expect(batches).toHaveLength(1);
    expect((batches[0] as { paths: string[] }).paths).toEqual([NOTE]);
    await act(async () => {
      browser.select(NOTE);
    });
    await settle();
    expect(reads()).toHaveLength(0);
    expect(browser.editor.path).toBe(NOTE);
    expect(browser.editor.draft).toBe("# original\n");
    // Shown again while that read is still young: nothing new is asked.
    await act(async () => {
      browser.prefetchShown?.([NOTE]);
    });
    expect(batches).toHaveLength(1);
  });

  test("a listed note the batch did not answer is read when tapped", async () => {
    actions[name("readNotes")] = async () => ({ kind: "notes", results: [] });
    unmount = mount({ canEdit: true });
    await settle();
    await act(async () => {
      browser.prefetchShown?.([NOTE]);
    });
    await settle();
    await act(async () => {
      browser.select(NOTE);
    });
    await settle();
    expect(reads()).toHaveLength(1);
    expect(browser.editor.path).toBe(NOTE);
  });

  test("while a note opens, reads that fill in around it wait for it (noteFirst)", async () => {
    unmount = mount({ canEdit: true });
    await settle();
    let answer: ((note: OpenNote) => void) | undefined;
    actions[name("readNote")] = () => new Promise((resolve) => (answer = resolve as (note: OpenNote) => void));
    await act(async () => {
      browser.select(NOTE);
    });
    let after = false;
    void afterNoteOpens().then(() => {
      after = true;
    });
    await settle();
    expect(after).toBe(false);
    await act(async () => {
      answer?.(openNote(NOTE, false));
    });
    await settle();
    expect(after).toBe(true);
    expect(browser.editor.path).toBe(NOTE);
  });

  test("a folder is never read as a note", async () => {
    unmount = mount({ canEdit: true });
    await settle();
    act(() => browser.prefetch?.(FOLDER));
    expect(reads()).toHaveLength(0);
  });

  test("a failed early read does not fail the open", async () => {
    unmount = mount({ canEdit: true });
    await settle();
    actions[name("readNote")] = async () => {
      throw new Error("network");
    };
    act(() => browser.prefetch?.(NOTE));
    await settle();
    actions[name("readNote")] = async (args: never) => openNote((args as { path: string }).path, false);
    await act(async () => {
      browser.select(NOTE);
    });
    await settle();
    expect(reads()).toHaveLength(2);
    expect(browser.editor.path).toBe(NOTE);
  });
});
