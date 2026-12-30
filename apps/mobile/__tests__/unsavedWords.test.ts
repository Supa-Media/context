/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { ConvexError } from "convex/values";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing, OpenNote } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * WORDS WHOSE SAVE FAILED AFTER THEIR NOTE WAS LEFT (`useUnsavedWords.ts`).
 *
 * They used to be reported above the next note ("Some of what you typed in … could not be saved."), and from a rename
 * they were gone as well (Dev2, 2026-12-30). Now they are kept and saved again by the app, and a line asks only when
 * that isn't working. The real browser is mounted over a server held in a map, which refuses a stale version as the real
 * one does.
 */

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
import { QUIET_TRIES, RETRY_WAITS_MS } from "../features/console/files/fileBrowser/useUnsavedWords";

const FOLDER = "1-projects";
const NOTE = `${FOLDER}/plan.md`;
const OTHER = `${FOLDER}/other.md`;
const RENAMED = `${FOLDER}/Launch.md`;
const MINE = "# plan\n\nmy words\n";

const down = () => new ConvexError({ code: "STORAGE_FAILED", message: "Your bucket did not complete that request. Try again." });

let files: Map<string, { text: string; version: number }>;
let writes: { workspaceId: string; path: string; text: string }[];
let trashed: string[];
let failWrites: () => Error | null;
let browser: FileBrowser;
let unmount: () => void;
let open: (workspaceId: string) => Promise<void>;

const fn = (name: string) => `functions/files:${name}`;
const etag = (path: string) => `${path}#${files.get(path)!.version}`;

function mount(): void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  let workspaceId = "w1";
  function Probe() {
    browser = useFileBrowser({ workspaceId, tier: "private", canEdit: true });
    return null;
  }
  const render = () => act(() => root.render(createElement(Probe)));
  render();
  open = async (next) => {
    workspaceId = next;
    render();
    await settle();
  };
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
}

async function settle() {
  for (let turn = 0; turn < 6; turn += 1) {
    await act(async () => {
      for (let n = 0; n < 12; n += 1) await Promise.resolve();
      jest.advanceTimersByTime(0);
    });
  }
}
async function wait(ms: number) {
  await act(async () => { jest.advanceTimersByTime(ms); });
  await settle();
}
async function select(path: string) {
  await act(async () => void browser.select(path));
  await settle();
  await wait(1_000);
}
async function type(text: string) {
  await act(async () => browser.setDraft(text));
  await settle();
}
/** Type in the note and go to another one, whose save of the first is then answered by `failWrites`. */
async function typeAndLeave() {
  await select(NOTE);
  await type(MINE);
  await select(OTHER);
}
const lines = () => browser.toasts.map((line) => line.message);

beforeEach(async () => {
  jest.useFakeTimers();
  window.localStorage.clear();
  files = new Map([[NOTE, { text: "# plan\n", version: 1 }], [OTHER, { text: "# other\n", version: 1 }]]);
  writes = [];
  trashed = [];
  failWrites = () => null;
  actions[fn("listFiles")] = async (args: never) => {
    const { path } = args as { path: string };
    const row = (kind: string, at: string) => ({ kind, path: at, name: at.split("/").pop()!, visibility: "private", inherited: "private", exception: false, readOnly: false });
    const entries = path === "" ? [row("folder", FOLDER)] : [...files.keys()].map((at) => row("file", at));
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries } as unknown as FolderListing;
  };
  actions[fn("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    const stored = files.get(path);
    if (stored === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    return { path, text: stored.text, etag: etag(path), visibility: "private", inherited: "private", exception: false, readOnly: false } as OpenNote;
  };
  actions[fn("writeNote")] = async (args: never) => {
    const write = args as { workspaceId: string; path: string; text: string; expectedEtag?: string };
    writes.push(write);
    const failure = failWrites();
    if (failure !== null) throw failure;
    const held = files.has(write.path) ? etag(write.path) : undefined;
    if (write.expectedEtag !== held) {
      throw new ConvexError({ code: "CONFLICT", message: "Someone else wrote this note.", currentEtag: held });
    }
    files.set(write.path, { text: write.text, version: (files.get(write.path)?.version ?? 0) + 1 });
    return { path: write.path, etag: etag(write.path), conflictCheck: "conditional" };
  };
  actions[fn("moveEntry")] = async (args: never) => {
    const { from, to } = args as { from: string; to: string };
    files.set(to, files.get(from)!);
    files.delete(from);
    return { path: to };
  };
  actions[fn("trashEntry")] = async (args: never) => {
    trashed.push((args as { path: string }).path);
    return { to: ".trash/x" };
  };
  mount();
  await settle();
  await act(async () => browser.toggleFolder(FOLDER));
  await settle();
});

afterEach(() => {
  unmount();
  jest.useRealTimers();
});

describe("a save that failed for a note already left", () => {
  test("goes again by itself, and nothing is said", async () => {
    failWrites = down;
    await typeAndLeave();
    expect(writes).toHaveLength(1);
    expect([browser.notice, lines()]).toEqual([null, []]);

    failWrites = () => null;
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(NOTE)!.text).toBe(MINE);
    expect([browser.notice, lines()]).toEqual([null, []]);
    // And that was the end of it.
    await wait(RETRY_WAITS_MS[4] * 2);
    expect(writes).toHaveLength(2);
  });

  test("asks for the person only when that keeps failing, and stays until the words are in", async () => {
    failWrites = down;
    await typeAndLeave();
    for (let tries = 0; tries < QUIET_TRIES; tries += 1) {
      expect(lines()).toEqual([]);
      await wait(RETRY_WAITS_MS[tries]!);
    }
    expect(browser.toasts).toMatchObject([{ message: "Unsaved words in plan", action: "Open note", icon: "bang", stays: true }]);
    // Still trying: the line goes by itself when the server is back.
    failWrites = () => null;
    await wait(RETRY_WAITS_MS[3]);
    expect(files.get(NOTE)!.text).toBe(MINE);
    expect(lines()).toEqual([]);
  });

  test("Open note puts the words back, and the line goes", async () => {
    failWrites = down;
    await typeAndLeave();
    for (const ms of RETRY_WAITS_MS.slice(0, QUIET_TRIES)) await wait(ms);
    failWrites = () => null;
    await act(async () => browser.toasts[0]!.undo!());
    await settle();
    await wait(1_000);
    expect(browser.editor.path).toBe(NOTE);
    expect(browser.editor.draft).toBe(MINE);
    expect(lines()).toEqual([]);
  });

  test("never goes over somebody else's newer words: the person is asked at once", async () => {
    failWrites = () => {
      files.set(NOTE, { text: "# plan\n\ntheirs\n", version: 2 });
      failWrites = () => null;
      return down();
    };
    await typeAndLeave();
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(NOTE)!.text).toBe("# plan\n\ntheirs\n");
    expect(lines()).toEqual(["Unsaved words in plan"]);
    const tried = writes.length;
    await wait(RETRY_WAITS_MS[4] * 2);
    expect(writes).toHaveLength(tried);

    await act(async () => browser.toasts[0]!.undo!());
    await settle();
    await wait(1_000);
    expect(browser.editor).toMatchObject({ path: NOTE, draft: MINE, status: "conflict" });
    expect(lines()).toEqual([]);
  });

  test("a line about something newer takes its place, and gives it back", async () => {
    failWrites = down;
    await typeAndLeave();
    for (const ms of RETRY_WAITS_MS.slice(0, QUIET_TRIES)) await wait(ms);
    act(() => browser.say("Copied"));
    expect(lines()).toEqual(["Copied"]);
    act(() => browser.dismissToast(browser.toasts[0]!.id));
    expect(lines()).toEqual(["Unsaved words in plan"]);
    // Nor does a dismissal take it down.
    act(() => browser.dismissToast(browser.toasts[0]!.id));
    expect(lines()).toEqual(["Unsaved words in plan"]);
  });

  test("is found again after a reload", async () => {
    failWrites = down;
    await typeAndLeave();
    await wait(1_000);
    unmount();
    failWrites = () => null;
    mount();
    await settle();
    expect(files.get(NOTE)!.text).toBe("# plan\n");
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(NOTE)!.text).toBe(MINE);
  });

  test("belongs to its own workspace", async () => {
    failWrites = down;
    await typeAndLeave();
    await wait(1_000);
    await open("w2");
    writes = [];
    await wait(RETRY_WAITS_MS[4]);
    expect(writes).toEqual([]);
    expect(lines()).toEqual([]);

    failWrites = () => null;
    await open("w1");
    await wait(RETRY_WAITS_MS[0]);
    expect(writes).toMatchObject([{ workspaceId: "w1", path: NOTE, text: MINE }]);
  });

  test("a save refused after the workspace was changed keeps its words with the workspace they are from", async () => {
    let refuse!: () => void;
    actions[fn("writeNote")] = () => new Promise((_, reject) => { refuse = () => reject(down()); });
    await select(NOTE);
    await type(MINE);
    await act(async () => void browser.flushAutosave());
    await open("w2");
    await act(async () => refuse());
    await settle();
    await wait(1_000);
    const kept = Object.keys(window.localStorage).filter((key) => (window.localStorage.getItem(key) ?? "").includes("my words"));
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.filter((key) => key.includes("w2"))).toEqual([]);
    expect(lines()).toEqual([]);
  });
});

describe("words typed while a note is renamed, and left before it lands", () => {
  const rename = async (moved: () => Promise<unknown>) => {
    let land!: () => void;
    const move = actions[fn("moveEntry")]!;
    actions[fn("moveEntry")] = (args: never) => new Promise((resolve) => { land = () => void moved().then(() => move(args)).then(resolve); });
    await select(NOTE);
    await type(MINE);
    await act(async () => browser.rename(NOTE, "Launch"));
    await select(OTHER);
    await act(async () => land());
    await settle();
  };

  test("are kept when they can't be written, and written when they can", async () => {
    const readNote = actions[fn("readNote")]!;
    await rename(async () => {
      actions[fn("readNote")] = async () => { throw down(); };
    });
    expect(files.get(RENAMED)!.text).toBe("# plan\n");
    expect([browser.notice, lines().filter((line) => /words/.test(line))]).toEqual([null, []]);
    actions[fn("readNote")] = readNote;
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(RENAMED)!.text).toBe(MINE);
  });

  test("are not written over a note somebody has changed since", async () => {
    const readNote = actions[fn("readNote")]!;
    await rename(async () => {
      actions[fn("readNote")] = async () => { throw down(); };
    });
    actions[fn("readNote")] = readNote;
    files.set(RENAMED, { text: "# plan\n\ntheirs\n", version: 5 });
    await wait(RETRY_WAITS_MS[0]);
    expect(files.get(RENAMED)!.text).toBe("# plan\n\ntheirs\n");
    await wait(8_000);
    act(() => browser.toasts.forEach((line) => browser.dismissToast(line.id)));
    expect(lines()).toEqual(["Unsaved words in Launch"]);
  });
});

test("a save that fails while its note is renamed on screen says nothing of a note that is gone", async () => {
  let refuse!: () => void;
  const write = actions[fn("writeNote")]!;
  actions[fn("writeNote")] = () => new Promise((_, reject) => { refuse = () => reject(down()); });
  await select(NOTE);
  await type(MINE);
  await act(async () => void browser.flushAutosave());
  await act(async () => browser.rename(NOTE, "Launch"));
  await settle();
  actions[fn("writeNote")] = write;
  await act(async () => refuse());
  await settle();
  for (const ms of RETRY_WAITS_MS) await wait(ms);
  // Still on screen, so the page itself says the words aren't saved.
  expect(browser.editor).toMatchObject({ path: RENAMED, draft: MINE, status: "error" });
  expect(lines().filter((line) => /words/.test(line))).toEqual([]);
  expect(files.has(NOTE)).toBe(false);
});

test("a note whose last words can't be saved is not put in the trash without them", async () => {
  await select(NOTE);
  await type(MINE);
  failWrites = down;
  await act(async () => browser.destroy(NOTE));
  await settle();
  await wait(1_000);
  expect(trashed).toEqual([]);
  expect(lines()).toEqual(["Couldn't move plan to trash"]);
  expect(browser.editor).toMatchObject({ path: NOTE, draft: MINE });

  failWrites = () => null;
  await act(async () => browser.destroy(NOTE));
  await settle();
  expect(files.get(NOTE)!.text).toBe(MINE);
  expect(trashed).toEqual([NOTE]);
});
