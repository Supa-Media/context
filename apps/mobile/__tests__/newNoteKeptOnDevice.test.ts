/** @jest-environment jsdom */

/**
 * **A new note whose tab closes before its first save keeps its words**
 * (SUPA-391). The words stay in this browser; reopening shows them as "Not
 * saved", the folder lists them, and a later untitled note takes another name.
 * Real browser hooks and device storage; only the server is a stand-in.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { ConvexError } from "convex/values";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import "./gatewayActions";
import * as deviceDrafts from "../features/offline/keptNew";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => actions[name]!(args);
    return bound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});

import { useFileBrowser } from "../features/console/files/useFileBrowser";

const FOLDER = "1-projects";
const NAME = `${FOLDER}/untitled-2026-12-26.md`;
const SECOND = `${FOLDER}/untitled-2026-12-26-2.md`;
const LINE = "These words are only on this device. Save to store them.";
const fn = (name: string) => `functions/files:${name}`;

let files: Map<string, string>;
/** While true, a write never answers: the tab closes with it still out. */
let held: boolean;
let release: (() => void)[];
let browser: FileBrowser;
let unmount: () => void;

function mount() {
  const root = createRoot(document.createElement("div"), { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    return null;
  }
  act(() => root.render(createElement(Probe)));
  return () => act(() => root.unmount());
}

async function settle(ms = 0) {
  await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
}

async function openFolder() {
  await settle(10);
  if (!browser.expanded.has(FOLDER)) await act(async () => browser.toggleFolder(FOLDER));
  await settle(10);
}

/** Make a note, type, and close the tab 1.4 seconds later: kept on the device, not saved. */
async function typeAndClose(text: string) {
  await openFolder();
  await act(async () => browser.createUntitled(FOLDER, "note"));
  await settle(10);
  await act(async () => browser.setDraft(text));
  await settle(1400);
  unmount();
  held = false;
  unmount = mount();
  await openFolder();
  await settle(1500);
}

/** Every value in this browser's storage, which is where a draft is kept on the web. */
const deviceValues = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i)!) ?? "");

const rows = () => (browser.listings[FOLDER]?.entries ?? []).map((entry) => entry.path);

async function open(path: string) {
  await act(async () => { browser.select(path); });
  await settle(2000);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 26, 12, 0, 0));
  localStorage.clear();
  files = new Map([["index.md", "# index\n"]]);
  held = true;
  release = [];
  actions[fn("listFiles")] = async (args: never) => {
    const { path } = args as { path: string };
    const prefix = path === "" ? "" : `${path}/`;
    const entries = [...files.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/"))
      .map((key) => ({ kind: "file" as const, path: key, name: key.slice(prefix.length), visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false }));
    if (path === "") entries.push({ kind: "folder" as never, path: FOLDER, name: FOLDER, visibility: "private", inherited: "private", exception: false, readOnly: false });
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries };
  };
  actions[fn("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    const text = files.get(path);
    if (text === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    return { path, text, etag: `c2.${path}.${text.length}`, visibility: "private", inherited: "private", exception: false, readOnly: false };
  };
  actions[fn("writeNote")] = async (args: never) => {
    const { path, text, expectedEtag } = args as { path: string; text: string; expectedEtag?: string };
    if (held) await new Promise<void>((resolve) => release.push(resolve));
    if (expectedEtag === undefined && files.has(path)) throw new ConvexError({ code: "CONFLICT", message: "taken" });
    files.set(path, text);
    return { path, etag: `c2.${path}.${text.length}`, conflictCheck: "conditional" };
  };
  actions[fn("moveEntry")] = async () => { throw new ConvexError({ code: "STORAGE_FAILED", message: "no rename here" }); };
  unmount = mount();
});

afterEach(() => {
  unmount();
  jest.useRealTimers();
});

describe("a new note closed before its first save", () => {
  test("is listed as not saved, and opens with its words", async () => {
    await typeAndClose("# \n\nMilk.\n");
    expect(rows()).toContain(NAME);
    expect(browser.pending!.stateFor(NAME)).toBe("unsaved");
    await open(NAME);
    expect(browser.editor.draft).toBe("# \n\nMilk.\n");
    expect(browser.editor.status).toBe("error");
    expect(browser.editor.message).toBe(LINE);
    expect(browser.notFound).toBeNull();
  });

  test("typing does not save it, and leaving keeps it", async () => {
    await typeAndClose("# \n\nMilk.\n");
    await open(NAME);
    await act(async () => browser.setDraft("# \n\nMilk.\nEggs.\n"));
    await settle(30_000);
    expect(files.has(NAME)).toBe(false);
    expect(browser.editor.status).toBe("error");
    await open("index.md");
    expect(browser.editor.path).toBe("index.md");
    await open(NAME);
    expect(browser.editor.draft).toBe("# \n\nMilk.\nEggs.\n");
  });

  test("Save stores it once, and then it saves by itself", async () => {
    await typeAndClose("# \n\nMilk.\n");
    await open(NAME);
    await act(async () => browser.save());
    await settle(2000);
    expect(files.get(NAME)).toBe("# \n\nMilk.\n");
    expect(browser.editor.status).not.toBe("error");
    expect(browser.pending!.stateFor(NAME)).toBeNull();
    await act(async () => browser.setDraft("# \n\nMilk.\nEggs.\n"));
    await settle(10_000);
    expect(files.get(NAME)).toBe("# \n\nMilk.\nEggs.\n");
  });

  test("Discard removes the words and the row, and closes it", async () => {
    await typeAndClose("# \n\nMilk.\n");
    await open(NAME);
    expect(deviceValues().some((value) => value.includes("Milk"))).toBe(true);
    await act(async () => browser.discard());
    await settle(3000);
    expect(browser.editor.path).toBeNull();
    expect(rows()).not.toContain(NAME);
    expect(deviceValues().filter((value) => value.includes("Milk"))).toEqual([]);
  });

  test("a second and third untitled note take other names, and every note keeps its words", async () => {
    await typeAndClose("# \n\nFirst.\n");
    held = true;
    await typeAndClose("# \n\nSecond.\n");
    expect(rows()).toEqual(expect.arrayContaining([NAME, SECOND]));
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    expect(browser.editor.path).toBe(`${FOLDER}/untitled-2026-12-26-3.md`);
    await act(async () => browser.setDraft("# \n\nThird.\n"));
    await settle(10_000);
    await open(NAME);
    expect(browser.editor.draft).toBe("# \n\nFirst.\n");
    await open(SECOND);
    expect(browser.editor.draft).toBe("# \n\nSecond.\n");
  });

  test("a name somebody else took meanwhile: theirs is untouched and both are kept", async () => {
    await openFolder();
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    await act(async () => browser.setDraft("# \n\nMine.\n"));
    await settle(1400);
    unmount();
    held = false;
    files.set(NAME, "# \n\nTheirs.\n");
    unmount = mount();
    await openFolder();
    await settle(3000);
    expect(files.get(NAME)).toBe("# \n\nTheirs.\n");
    expect(rows()).toEqual(expect.arrayContaining([NAME, SECOND]));
    await open(SECOND);
    expect(browser.editor.draft).toBe("# \n\nMine.\n");
  });

  test("two notes whose names were both taken meanwhile each move, and neither loses its words", async () => {
    const close = async (text: string) => {
      await openFolder();
      await act(async () => browser.createUntitled(FOLDER, "note"));
      await settle(10);
      await act(async () => browser.setDraft(text));
      await settle(1400);
      unmount();
    };
    await close("# \n\nFirst.\n");
    unmount = mount();
    await close("# \n\nSecond.\n");
    held = false;
    files.set(NAME, "# \n\nTheirs.\n");
    files.set(SECOND, "# \n\nAlso theirs.\n");
    unmount = mount();
    await openFolder();
    await settle(5000);
    const kept = deviceValues().join("\n");
    expect(kept).toContain("First.");
    expect(kept).toContain("Second.");
    const moved = [`${FOLDER}/untitled-2026-12-26-3.md`, `${FOLDER}/untitled-2026-12-26-4.md`];
    expect(rows()).toEqual(expect.arrayContaining(moved));
    const shown: string[] = [];
    for (const path of moved) {
      await open(path);
      shown.push(browser.editor.draft);
    }
    expect(shown.sort()).toEqual(["# \n\nFirst.\n", "# \n\nSecond.\n"]);
  });

  test("a first save that got through as the tab closed leaves one note and no mark", async () => {
    await openFolder();
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    await act(async () => browser.setDraft("# \n\nMilk.\n"));
    await settle(1400);
    unmount();
    held = false;
    files.set(NAME, "# \n\nMilk.\n");
    unmount = mount();
    await openFolder();
    await settle(3000);
    expect(browser.pending!.stateFor(NAME) ?? null).toBeNull();
    expect(rows().filter((path) => path.includes("untitled"))).toEqual([NAME]);
    await open(NAME);
    expect(browser.editor.status).toBe("clean");
  });

  describe("only part of the words reached storage", () => {
    const WHOLE = "# \n\nMilk.\nEggs.\n";
    const PART = "# \n\nMilk.\n";

    async function closeAfterPart() {
      await openFolder();
      await act(async () => browser.createUntitled(FOLDER, "note"));
      await settle(10);
      await act(async () => browser.setDraft(WHOLE));
      await settle(1400);
      unmount();
      held = false;
      files.set(NAME, PART);
      unmount = mount();
      await openFolder();
      await settle(3000);
    }
    const untitled = () => rows().filter((path) => path.includes("untitled"));

    test("is one note that needs a choice, never Not saved", async () => {
      await closeAfterPart();
      expect(browser.pending!.stateFor(NAME)).toBe("conflict");
      // Looking at the list again asks storage nothing new, and says the same.
      await open("index.md");
      expect(browser.pending!.stateFor(NAME)).toBe("conflict");
      await open(NAME);
      expect(browser.editor.status).toBe("conflict");
      expect(browser.editor.draft).toBe(WHOLE);
      expect(browser.pending!.stateFor(NAME)).toBe("conflict");
      expect(untitled()).toEqual([NAME]);
      expect(files.get(NAME)).toBe(PART);
    });

    test("keeping these words stores them in the same note and drops the mark", async () => {
      await closeAfterPart();
      await open(NAME);
      await act(async () => browser.keepMine());
      await settle(5000);
      expect(files.get(NAME)).toBe(WHOLE);
      expect([...files.keys()].filter((path) => path.includes("untitled"))).toEqual([NAME]);
      expect(browser.pending!.stateFor(NAME) ?? null).toBeNull();
    });
  });

  test("a note that really is not there still says not found", async () => {
    await openFolder();
    await open(`${FOLDER}/untitled-2026-12-25.md`);
    expect(browser.notFound).toBe(`${FOLDER}/untitled-2026-12-25.md`);
  });
});

describe("words stay on the device through a move", () => {
  const WORDS = "# \n\nMilk.\n";
  /** The device keys and values that hold `text`. */
  const holding = (text: string) =>
    Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      .map((key) => [key, localStorage.getItem(key)!] as const)
      .filter(([, value]) => value.includes(text));

  /** The first save is refused as taken, and the one at the next name never answers. */
  async function retryThatHangs() {
    await openFolder();
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    await act(async () => browser.setDraft(WORDS));
    await settle(1100);
    files.set(NAME, "# \n\nTheirs.\n");
    let writes = 0;
    actions[fn("writeNote")] = async () => {
      writes += 1;
      if (writes === 1) throw new ConvexError({ code: "CONFLICT", message: "taken" });
      return new Promise(() => {});
    };
    await settle(1000);
    await settle(10);
    expect(browser.editor.path).toBe(SECOND);
  }

  test("a name-taken retry has the words on the device at once", async () => {
    await retryThatHangs();
    expect(holding("Milk").map(([key]) => key.endsWith(SECOND))).toEqual([true]);
  });

  test("and typing in another note straight after does not drop them", async () => {
    await retryThatHangs();
    // Within the second the old copy waited, so not `open`, which waits two.
    await act(async () => { browser.select("index.md"); });
    await settle(10);
    expect(browser.editor.path).toBe("index.md");
    await act(async () => browser.setDraft("# index\nmore\n"));
    await settle(5000);
    expect(holding("Milk").length).toBeGreaterThan(0);
  });

  test("typing in a second note within a second keeps the first note's last words", async () => {
    await openFolder();
    held = true;
    await open("index.md");
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    await act(async () => browser.setDraft(WORDS));
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    await act(async () => browser.setDraft("# \n\nEggs.\n"));
    await settle(1100);
    expect(holding("Milk").length).toBeGreaterThan(0);
    expect(holding("Eggs").length).toBeGreaterThan(0);
  });

  /** A stored note's unsaved edit under `path`, filed as this browser files one. */
  async function withStoredNoteDraft(path: string) {
    await openFolder();
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    await act(async () => browser.setDraft(WORDS));
    await settle(1400);
    unmount();
    const [key, value] = holding("Milk")[0]!;
    const draft = JSON.parse(value) as object;
    localStorage.setItem(key.replace(NAME, path), JSON.stringify({ ...draft, path, text: "# \n\nUnsaved edit.\n", baseEtag: "c2.old" }));
    return key;
  }
  const folderUnlisted = async () => {
    held = false;
    unmount = mount();
    await settle(5000);
    expect(browser.listings[FOLDER]?.entries.some((entry) => entry.path === "index.md") ?? false).toBe(false);
  };

  test("a move never takes a stored note's unsaved draft, listed or not", async () => {
    const key = await withStoredNoteDraft(SECOND);
    files.set(NAME, "# \n\nTheirs.\n");
    files.set(SECOND, "# \n\nStored.\n");
    await folderUnlisted();
    expect(localStorage.getItem(key.replace(NAME, SECOND))).toContain("Unsaved edit.");
    expect(holding("Milk").map(([at]) => at.endsWith("-3.md"))).toEqual([true]);
  });

  test("and keeps both copies when the name turns out to be taken", async () => {
    const key = await withStoredNoteDraft(SECOND);
    files.set(NAME, "# \n\nTheirs.\n");
    files.set(SECOND, "# \n\nStored.\n");
    // As if the draft were written after the names were last read.
    const real = deviceDrafts.draftsWithWords;
    const stale = jest.spyOn(deviceDrafts, "draftsWithWords").mockImplementation(async (store, id) => (await real(store, id)).filter((draft) => draft.baseEtag === null));
    try {
      await folderUnlisted();
      expect(localStorage.getItem(key.replace(NAME, SECOND))).toContain("Unsaved edit.");
      expect(holding("Milk").length).toBe(1);
    } finally {
      stale.mockRestore();
    }
  });

  test("a name-taken retry whose words cannot be stored under the new name leaves the other note's words", async () => {
    await openFolder();
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    await act(async () => browser.setDraft(WORDS));
    // The first save is refused as taken; meanwhile another new note keeps its words under the name the retry moves to.
    let writes = 0;
    actions[fn("writeNote")] = async (args: never) => {
      const { path, text } = args as { path: string; text: string };
      writes += 1;
      if (writes === 1) {
        const [key, value] = holding("Milk")[0]!;
        localStorage.setItem(key.replace(NAME, SECOND), JSON.stringify({ ...(JSON.parse(value) as object), path: SECOND, text: "# \n\nOther words.\n" }));
        throw new ConvexError({ code: "CONFLICT", message: "taken" });
      }
      files.set(path, text);
      return { path, etag: `c2.${path}.${text.length}`, conflictCheck: "conditional" };
    };
    files.set(NAME, "# \n\nTheirs.\n");
    await settle(1100);
    await settle(3000);
    expect(holding("Other words").length).toBeGreaterThan(0);
    expect(files.get(SECOND)).toBeUndefined();
    expect(files.get(SECOND.replace("-2.md", "-3.md"))).toContain("Milk");
  });

  test("a new note in an unlisted folder skips a stored note's unsaved draft", async () => {
    const key = await withStoredNoteDraft(NAME);
    files.set(NAME, "# \n\nStored.\n");
    await folderUnlisted();
    await act(async () => browser.createUntitled(FOLDER, "note"));
    expect(browser.editor.path).toBe(SECOND);
    await act(async () => browser.setDraft("# \n\nNew.\n"));
    await settle(1100);
    expect(localStorage.getItem(key)).toContain("Unsaved edit.");
  });
});

describe("a new note opens on the press", () => {
  const press = () => act(() => { browser.createUntitled(FOLDER, "note"); });

  test("with nothing to wait for", async () => {
    await openFolder();
    press();
    expect(browser.editor.path).toBe(NAME);
  });

  test("and still skips a name whose words another tab has just kept", async () => {
    await openFolder();
    // What another tab's typing leaves here, and the event the browser sends this one.
    await typeAndClose("# \n\nTheirs.\n");
    const stored = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);
    const key = stored.find((name) => localStorage.getItem(name)!.includes("Theirs"))!;
    const value = localStorage.getItem(key)!;
    unmount();
    localStorage.clear();
    unmount = mount();
    await openFolder();
    await settle(3000);
    localStorage.setItem(key, value);
    await act(async () => { window.dispatchEvent(new Event("storage")); });
    press();
    expect(browser.editor.path).toBe(SECOND);
  });

  test("even when device storage cannot be read", async () => {
    const broken = jest.spyOn(deviceDrafts, "neverStoredDrafts").mockRejectedValue(new Error("storage is broken"));
    try {
      await openFolder();
      await act(async () => browser.createUntitled(FOLDER, "note"));
      await settle(10);
      expect(browser.editor.path).toBe(NAME);
    } finally {
      broken.mockRestore();
    }
  });
});

describe("another tab holding a new note with nothing typed yet", () => {
  const scope = globalThis as unknown as { BroadcastChannel?: unknown; navigator: { locks?: unknown } };
  const before = scope.BroadcastChannel;
  const theirs: string[] = [];
  const listening = new Set<{ onmessage: ((event: unknown) => void) | null }>();
  class Channel {
    onmessage: ((event: unknown) => void) | null = null;
    constructor() { listening.add(this); }
    postMessage() {}
    close() { listening.delete(this); }
  }

  beforeEach(() => {
    theirs.length = 0;
    scope.BroadcastChannel = Channel;
    Object.defineProperty(scope.navigator, "locks", {
      configurable: true,
      value: {
        request: (_name: string, _options: unknown, run: () => Promise<void>) => run(),
        query: async () => ({ held: theirs.map((name) => ({ name })) }),
      },
    });
  });
  afterEach(() => {
    scope.BroadcastChannel = before;
    delete scope.navigator.locks;
  });

  test("its name is skipped as soon as it says so", async () => {
    // A day no other test made a note on: what this tab has held stays its own.
    jest.setSystemTime(new Date(2026, 11, 30, 12, 0, 0));
    // Mounted again, so this tab listens on the stand-in channel.
    unmount();
    unmount = mount();
    await openFolder();
    expect(listening.size).toBe(1);
    theirs.push(`context:new-note:w1:${FOLDER}/untitled-2026-12-30.md`);
    await act(async () => { listening.forEach((channel) => channel.onmessage?.({})); });
    act(() => { browser.createUntitled(FOLDER, "note"); });
    expect(browser.editor.path).toBe(`${FOLDER}/untitled-2026-12-30-2.md`);
  });
});

describe("a name-taken retry never writes over another note's words", () => {
  const scope = globalThis as unknown as { navigator: { locks?: unknown } };
  const theirs: string[] = [];
  beforeEach(() => {
    theirs.length = 0;
    Object.defineProperty(scope.navigator, "locks", {
      configurable: true,
      value: {
        request: (_name: string, _options: unknown, run: () => Promise<void>) => run(),
        query: async () => ({ held: theirs.map((name) => ({ name })) }),
      },
    });
  });
  afterEach(() => { delete scope.navigator.locks; });

  // Days no other test made a note on: what this tab has held stays its own.
  const day = (date: number) => {
    jest.setSystemTime(new Date(2026, 11, date, 12, 0, 0));
    const first = `${FOLDER}/untitled-2026-12-${date}.md`;
    return { first, second: first.replace(".md", "-2.md"), third: first.replace(".md", "-3.md") };
  };
  const at = (path: string) =>
    Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((key) => key.endsWith(path));
  /** What another tab's typing leaves in storage: a draft under its own name, with no event sent here. */
  function anotherTabTyped(from: string, to: string) {
    const key = at(from)[0]!;
    const draft = JSON.parse(localStorage.getItem(key)!) as object;
    localStorage.setItem(key.replace(from, to), JSON.stringify({ ...draft, path: to, text: "# \n\nTheirs, typed.\n" }));
    return key.replace(from, to);
  }

  test("a kept note reopened: a name another tab took after it was opened", async () => {
    const { first, second, third } = day(27);
    await typeAndClose("# \n\nMilk.\n");
    await open(first);
    expect(browser.editor.draft).toContain("Milk");
    const other = anotherTabTyped(first, second);
    theirs.push(`context:new-note:w1:${second}`);
    files.set(first, "# \n\nStored elsewhere.\n");
    await act(async () => browser.save());
    await settle(3000);
    expect(localStorage.getItem(other)).toContain("Theirs, typed.");
    expect(files.get(third)).toContain("Milk");
    expect(browser.editor.path).toBe(third);
    expect(at(first)).toEqual([]);
  });

  test("a kept note reopened: a name another tab holds with nothing typed", async () => {
    const { first, second, third } = day(28);
    await typeAndClose("# \n\nMilk.\n");
    await open(first);
    theirs.push(`context:new-note:w1:${second}`);
    files.set(first, "# \n\nStored elsewhere.\n");
    await act(async () => browser.save());
    await settle(3000);
    expect(files.has(second)).toBe(false);
    expect(files.get(third)).toContain("Milk");
  });

  test("leaving while the move is under way keeps the words and saves nothing elsewhere", async () => {
    const { first, second } = day(26);
    await typeAndClose("# \n\nMilk.\n");
    await open(first);
    let answer = () => {};
    const gate = new Promise<void>((resolve) => { answer = resolve; });
    (scope.navigator.locks as { query: () => Promise<unknown> }).query = async () => { await gate; return { held: [] }; };
    files.set(first, "# \n\nStored elsewhere.\n");
    await act(async () => browser.save());
    await settle(10);
    await act(async () => { browser.select("index.md"); });
    await settle(10);
    await act(async () => answer());
    await settle(3000);
    expect(browser.editor.path).toBe("index.md");
    expect(files.has(second)).toBe(false);
    expect(at(second)).toEqual([]);
    expect(localStorage.getItem(at(first)[0]!)).toContain("Milk");
  });

  test("a new note's first save: a name whose words this tab had not heard of", async () => {
    const { first, second, third } = day(29);
    await openFolder();
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    await act(async () => browser.setDraft("# \n\nMilk.\n"));
    await settle(1100);
    const other = anotherTabTyped(first, second);
    files.set(first, "# \n\nStored elsewhere.\n");
    held = false;
    release.forEach((resolve) => resolve());
    await settle(3000);
    expect(localStorage.getItem(other)).toContain("Theirs, typed.");
    expect(files.get(third)).toContain("Milk");
    expect(browser.editor.path).toBe(third);
  });
});

describe("back on a new note before its first save lands", () => {
  async function leaveAndReturn() {
    await openFolder();
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    await act(async () => browser.setDraft("# \n\nMilk.\n"));
    await open("index.md");
    await open(NAME);
  }

  test("the words show at once, saving, and later typing lands in the same note", async () => {
    await leaveAndReturn();
    expect(browser.editor.draft).toBe("# \n\nMilk.\n");
    expect(browser.editor.status).toBe("saving");
    expect(browser.pending!.stateFor(NAME)).toBe("saving");
    await act(async () => browser.setDraft("# \n\nMilk.\nEggs.\n"));
    held = false;
    release.splice(0).forEach((go) => go());
    // Its own act, so the landed save is drawn before the autosave comes due.
    await settle(10);
    await settle(10_000);
    expect(files.get(NAME)).toBe("# \n\nMilk.\nEggs.\n");
    expect([...files.keys()].filter((path) => path.includes("untitled"))).toEqual([NAME]);
    expect(browser.pending!.stateFor(NAME) ?? null).toBeNull();
  });

  test("a first save that fails leaves it not saved", async () => {
    await leaveAndReturn();
    actions[fn("writeNote")] = async () => { throw new ConvexError({ code: "STORAGE_FAILED", message: "down" }); };
    held = false;
    const failing = release.splice(0);
    files.set(NAME, "");
    failing.forEach((go) => go());
    await settle(2000);
    expect(browser.editor.status).toBe("error");
    expect(browser.editor.draft).toBe("# \n\nMilk.\n");
  });
});
