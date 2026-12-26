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
    await act(async () => browser.discard());
    await settle(3000);
    expect(browser.editor.path).toBeNull();
    expect(rows()).not.toContain(NAME);
    expect(localStorage.length === 0 || !JSON.stringify({ ...localStorage }).includes("Milk")).toBe(true);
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

  test("a note that really is not there still says not found", async () => {
    await openFolder();
    await open(`${FOLDER}/untitled-2026-12-25.md`);
    expect(browser.notFound).toBe(`${FOLDER}/untitled-2026-12-25.md`);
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
