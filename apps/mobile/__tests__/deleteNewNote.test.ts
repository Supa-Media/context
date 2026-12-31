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
 * Deleting a new note before its first save has reached the server (Dev2, 2026-12-30: "Some of what you typed in
 * untitled-2026-12-30 could not be saved."). The words go to the note before the trash does, and there was no note:
 * the read said so, the line was shown, and the delete was refused.
 *
 * Sabotage: return `false` at once from `firstSave` or `dropBlank` (`useNeverSaved.ts`) and their cases fail.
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

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useTabs } from "../features/console/files/useTabs";

const FOLDER = "1-projects";
const FROM = `${FOLDER}/draft.md`;

function fn(name: string): string {
  return `functions/files:${name}`;
}

let files: Map<string, string>;

function listing(path: string): FolderListing {
  const prefix = path === "" ? "" : `${path}/`;
  const entries = [...files.keys()]
    .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes("/"))
    .map((key) => ({
      kind: "file" as const,
      path: key,
      name: key.slice(prefix.length),
      visibility: "private" as const,
      inherited: "private" as const,
      exception: false,
      readOnly: false,
    }));
  const folders =
    path === ""
      ? [
          {
            kind: "folder" as unknown as "file",
            path: FOLDER,
            name: FOLDER,
            visibility: "private" as const,
            inherited: "private" as const,
            exception: false,
            readOnly: false,
          },
        ]
      : [];
  return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries: [...entries, ...folders] };
}

function read(path: string): OpenNote {
  const text = files.get(path);
  if (text === undefined) throw new ConvexError({code: "FILE_NOT_FOUND", message: "That file does not exist."});
  return {
    path,
    text,
    etag: `etag:${path}`,
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly: false,
  };
}

let browser: FileBrowser;
/** The editor's path on every render, so a close-and-reopen cannot hide. */
let seen: (string | null)[];
/** Every notice drawn: one can be cleared again within a tick here, and stay up on a slow connection. */
let said: string[] = [];
let down = false;
let switchWorkspace: (id: string) => void;

function mount(): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  let workspaceId = "w1";
  function Probe() {
    browser = useFileBrowser({ workspaceId, tier: "private", canEdit: true });
    useTabs(browser, "w1");
    seen.push(browser.editor.path);
    if (browser.notice !== null) said.push(browser.notice);
    return null;
  }
  switchWorkspace = (id) => { workspaceId = id; root.render(createElement(Probe)); };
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
    for (let n = 0; n < 12; n += 1) await Promise.resolve();
  });
}

async function open(path: string) {
  await act(async () => {
    browser.toggleFolder(FOLDER);
  });
  await settle();
  await act(async () => {
    browser.select(path);
  });
  await settle();
}

describe("deleting a new note its server has never heard of", () => {
  let unmount: () => void;
  let calls: string[];
  let writes: ((args: { path: string; text: string; expectedEtag?: string }) => Promise<unknown>) | null;

  beforeEach(async () => {
    jest.useFakeTimers();
    localStorage.clear();
    files = new Map([[FROM, "# draft\n"]]);
    seen = [];
    said = [];
    calls = [];
    writes = null;
    down = false;
    const missing = () => new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[fn("readNote")] = async (args: never) => down ? Promise.reject(new TypeError("Network request failed")) : read((args as { path: string }).path);
    actions[fn("writeNote")] = async (args: never) => {
      const { path, text, expectedEtag } = args as { path: string; text: string; expectedEtag?: string };
      calls.push(`write ${path}`);
      if (writes !== null) return writes({ path, text, expectedEtag });
      if (expectedEtag === undefined && files.has(path)) throw new ConvexError({ code: "CONFLICT", message: "Changed." });
      files.set(path, text);
      return { kind: "written", path, etag: `etag:${path}`, bytes: text.length, conflictCheck: "conditional", forms: { created: [], occupied: [] } };
    };
    actions[fn("restoreTrashEntry")] = async (args: never) => {
      const { from, to } = args as { from: string; to: string };
      files.set(to, files.get(from)!);
      files.delete(from);
      return { kind: "moved", from, to, paths: [to] };
    };
    actions[fn("archiveEntry")] = async (args: never) => {
      const { path } = args as { path: string };
      calls.push(`archive ${path}`);
      if (!files.has(path)) throw missing();
      const to = `4-archive/${path}`;
      files.set(to, files.get(path)!);
      files.delete(path);
      return { kind: "moved", from: path, to, paths: [to] };
    };
    actions[fn("trashEntry")] = async (args: never) => {
      const { path } = args as { path: string };
      calls.push(`trash ${path}`);
      if (!files.has(path)) throw missing();
      const to = `.context/trash/s/${path}`;
      files.set(to, files.get(path)!);
      files.delete(path);
      return { kind: "moved", from: path, to, paths: [] };
    };
    unmount = mount();
    await settle();
    await open(FROM);
  });
  afterEach(() => {
    act(() => unmount());
    jest.useRealTimers();
  });

  const newNote = async () => {
    await act(async () => { browser.createUntitled(FOLDER, "note"); });
    await settle();
    return browser.editor.path!;
  };
  const type = async (text: string) => {
    await act(async () => { browser.setDraft(text); });
    await settle();
  };
  const press = async (path: string) => {
    await act(async () => { browser.destroy(path); });
    await settle();
    await act(async () => { jest.advanceTimersByTime(3_000); });
    await settle();
  };
  const rows = () => (browser.listings[FOLDER]?.entries ?? []).map((entry) => entry.path);

  test("with words in it, makes it and moves it to the trash, and says nothing was lost", async () => {
    const path = await newNote();
    expect(path).toMatch(/untitled-/);
    await type("# \n\nBuy milk\n");
    await press(path);
    expect(said).toEqual([]);
    expect(calls).toEqual([`write ${path}`, `trash ${path}`]);
    expect(files.get(`.context/trash/s/${path}`)).toBe("# \n\nBuy milk\n");
    expect(rows()).toEqual([FROM]);
    expect(browser.editor.path).toBeNull();
  });

  test("and Undo brings the words back", async () => {
    const path = await newNote();
    await type("# \n\nBuy milk\n");
    await press(path);
    await act(async () => { browser.toasts.find((toast) => toast.undo !== undefined)!.undo!(); });
    await settle();
    expect(files.get(path)).toBe("# \n\nBuy milk\n");
  });

  test("with nothing written in it, only drops it: the server is not asked", async () => {
    const path = await newNote();
    await press(path);
    expect(said).toEqual([]);
    expect(calls).toEqual([]);
    expect(rows()).toEqual([FROM]);
    expect(browser.editor.path).toBeNull();
  });

  test("a save that is refused leaves the note where it was, with its words, and nothing in the trash", async () => {
    const path = await newNote();
    await type("# \n\nBuy milk\n");
    writes = async () => { throw new ConvexError({ code: "CONFLICT", message: "Changed." }); };
    await press(path);
    expect(calls).toEqual([`write ${path}`]);
    expect(rows()).toContain(path);
    expect(browser.editor.path).toBe(path);
    expect(browser.editor.draft).toBe("# \n\nBuy milk\n");
  });

  test("while its first save is on the way, waits for it and does not make it twice", async () => {
    const path = await newNote();
    await type("# \n\nBuy milk\n");
    let land!: () => void;
    writes = ({ path: at, text }) => new Promise((done) => {
      land = () => { files.set(at, text); done({ kind: "written", path: at, etag: `etag:${at}`, bytes: 1, conflictCheck: "conditional", forms: { created: [], occupied: [] } }); };
    });
    await act(async () => { void browser.save(); });
    await settle();
    expect(calls).toEqual([`write ${path}`]);
    await act(async () => { browser.destroy(path); });
    await settle();
    writes = null;
    await act(async () => { land(); });
    await settle();
    await act(async () => { jest.advanceTimersByTime(1_000); });
    await settle();
    expect(said).toEqual([]);
    expect(calls).toEqual([`write ${path}`, `trash ${path}`]);
  });

  test("archived instead, it is saved and then archived", async () => {
    const path = await newNote();
    await type("# \n\nBuy milk\n");
    await act(async () => { browser.archive(path); });
    await settle();
    expect(calls).toEqual([`write ${path}`, `archive ${path}`]);
    expect(files.get(`4-archive/${path}`)).toBe("# \n\nBuy milk\n");
  });

  test("among several, it goes with the rest", async () => {
    const path = await newNote();
    await type("# \n\nBuy milk\n");
    await act(async () => { browser.destroyMany([FROM, path]); });
    await settle();
    expect(said).toEqual([]);
    expect(calls.filter((call) => call.startsWith("trash"))).toEqual([`trash ${FROM}`, `trash ${path}`]);
    expect(files.get(`.context/trash/s/${path}`)).toBe("# \n\nBuy milk\n");
  });

  test("left on this device by an earlier visit, it can be deleted, words and all", async () => {
    const path = await newNote();
    writes = async () => { throw new TypeError("Network request failed"); };
    await type("# \n\nBuy milk\n");
    await act(async () => { jest.advanceTimersByTime(3_000); });
    await settle();
    act(() => unmount());
    writes = null;
    calls = [];
    said = [];
    unmount = mount();
    await settle();
    await press(path);
    expect(said).toEqual([]);
    expect(calls).toEqual([`write ${path}`, `trash ${path}`]);
    expect(files.get(`.context/trash/s/${path}`)).toBe("# \n\nBuy milk\n");
    expect(rows()).toEqual([FROM]);
  });

  /* What the review of the first version found. */
  const wait = async (ms: number) => {
    await act(async () => { jest.advanceTimersByTime(ms); });
    await settle();
  };
  const net = async (on: boolean) => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => on });
    await act(async () => { window.dispatchEvent(new Event(on ? "online" : "offline")); });
    await settle();
  };
  const conflict = () => new ConvexError({ code: "CONFLICT", message: "Changed." });
  /** Writes held until each is let go, and judged only then. */
  const late = () => {
    const held: (() => void)[] = [];
    writes = ({ path, text, expectedEtag }) => new Promise((done, fail) => {
      held.push(() => {
        if (expectedEtag === undefined ? files.has(path) : !files.has(path)) return fail(conflict());
        files.set(path, text);
        done({ kind: "written", path, etag: `etag:${path}`, bytes: 1, conflictCheck: "conditional", forms: { created: [], occupied: [] } });
      });
    });
    return async (which: number) => { await act(async () => { held[which]!(); }); await settle(); };
  };

  test("first saved by the offline queue, it is an ordinary note: deleted, not made again", async () => {
    const path = await newNote();
    await net(false);
    await type("# \n\nBuy milk\n");
    await wait(3_000);
    await net(true);
    await wait(5_000);
    expect(files.get(path)).toBe("# \n\nBuy milk\n");
    calls = [];
    await type("# \n");
    await wait(3_000);
    calls = [];
    await press(path);
    expect(calls).toEqual([`trash ${path}`]);
    expect(said).toEqual([]);
  });

  test("first saved after we stopped waiting, it is an ordinary note too", async () => {
    const path = await newNote();
    const land = late();
    await type("# \n\nBuy milk\n");
    await wait(3_000);
    await wait(31_000);
    await land(0);
    await wait(2_000);
    writes = null;
    calls = [];
    await press(path);
    expect(calls).toEqual([`trash ${path}`]);
  });

  test("saved with the answer lost, it is ours: deleted, not refused", async () => {
    const path = await newNote();
    writes = async ({ path: at, text }) => { files.set(at, text); throw new TypeError("Network request failed"); };
    await type("# \n\nBuy milk\n");
    await wait(3_000);
    writes = null;
    await press(path);
    expect(files.get(`.context/trash/s/${path}`)).toBe("# \n\nBuy milk\n");
    expect(rows()).toEqual([FROM]);
  });

  test("under a name somebody else's note has, theirs is neither written over nor moved", async () => {
    const path = await newNote();
    const land = late();
    await type("# \n\nBuy milk\n");
    await act(async () => { void browser.save(); });
    await settle();
    files.set(path, "theirs");
    await act(async () => { browser.destroy(path); });
    await settle();
    // Leaving the workspace puts its unsaved notes away, which is not the save landing.
    await act(async () => { switchWorkspace("w2"); });
    await settle();
    writes = null;
    await wait(1_000);
    await land(0);
    expect(files.get(path)).toBe("theirs");
    expect(calls).toEqual([`write ${path}`]);
  });

  test("leaving for another workspace while it saves touches no words kept there", async () => {
    // Words another workspace has on this device, under the same name.
    await act(async () => { switchWorkspace("w2"); });
    await settle();
    await act(async () => { browser.toggleFolder(FOLDER); });
    await settle();
    writes = async () => { throw new TypeError("Network request failed"); };
    const path = await newNote();
    await type("# \n\nKept in the other\n");
    await wait(3_000);
    await act(async () => { switchWorkspace("w1"); });
    await settle();
    await open(FROM);
    const land = late();
    expect(await newNote()).toBe(path);
    await type("# \n\nBuy milk\n");
    await act(async () => { browser.destroy(path); });
    await settle();
    await act(async () => { switchWorkspace("w2"); });
    await settle();
    await land(0);
    await wait(3_000);
    expect(JSON.stringify({ ...localStorage })).toContain("Kept in the other");
  });

  test("words typed while its first save is out are in the archive", async () => {
    const path = await newNote();
    const land = late();
    await type("# \n\nBuy milk\n");
    await act(async () => { void browser.save(); });
    await settle();
    await type("# \n\nBuy milk and eggs\n");
    await act(async () => { browser.archive(path); });
    await settle();
    writes = null;
    await land(0);
    await wait(1_000);
    expect(files.get(`4-archive/${path}`)).toBe("# \n\nBuy milk and eggs\n");
  });

  test("a first save slower than ten seconds is still waited for, and leaves no row", async () => {
    const path = await newNote();
    const land = late();
    await type("# \n\nBuy milk\n");
    await act(async () => { void browser.save(); });
    await settle();
    await act(async () => { browser.destroy(path); });
    await settle();
    for (let n = 0; n < 60; n += 1) await wait(250);
    expect(calls).toEqual([`write ${path}`]);
    await land(0);
    await wait(3_000);
    expect(calls).toEqual([`write ${path}`, `trash ${path}`]);
    expect(rows()).toEqual([FROM]);
  });

  test("in a folder you can't add to, says it didn't go", async () => {
    const path = await newNote();
    await type("# \n\nBuy milk\n");
    writes = async () => { throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." }); };
    await press(path);
    expect(browser.toasts.map((toast) => toast.message)).toEqual([expect.stringContaining("Couldn't move")]);
    expect(rows()).toContain(path);
  });

  test("blank among several, or inside a folder, it is never written", async () => {
    let path = await newNote();
    await act(async () => { browser.archiveMany([FROM, path]); });
    await settle();
    expect(calls).toEqual([`archive ${FROM}`]);
    calls = [];
    path = await newNote();
    await act(async () => { browser.destroy(FOLDER); });
    await settle();
    expect(calls).toEqual([`trash ${FOLDER}`]);
  });

  test.each([["the save after it fails", false], ["the connection drops altogether", true]])("words typed while its first save is out are kept when %s", async (_, dropped) => {
    const path = await newNote();
    const land = late();
    await type("# \n\nBuy milk\n");
    await act(async () => { void browser.save(); });
    await settle();
    await type("# \n\nBuy milk and eggs\n");
    await wait(1_500);
    await act(async () => { browser.destroy(path); });
    await settle();
    writes = async () => { throw new TypeError("Network request failed"); };
    down = dropped;
    await land(0);
    await wait(3_000);
    down = false;
    expect(calls.filter((call) => call.startsWith("trash"))).toEqual([]);
    // Nothing could be read to show it again: it is opened by hand, once there is a connection.
    if (dropped) await act(async () => { browser.select(path); });
    await settle();
    expect(browser.editor.path).toBe(path);
    expect(browser.editor.draft).toBe("# \n\nBuy milk and eggs\n");
  });

  test("somebody's edit made as it is deleted is not written over", async () => {
    const path = await newNote();
    const land = late();
    await type("# \n\nBuy milk\n");
    await act(async () => { void browser.save(); });
    await settle();
    await type("# \n\nBuy milk and eggs\n");
    await act(async () => { browser.destroy(path); });
    await settle();
    // Theirs lands first, once; a second write over it would be let through.
    writes = async () => { writes = null; files.set(path, "# \n\nBuy oat milk\n"); throw conflict(); };
    await land(0);
    await wait(3_000);
    expect(files.get(path)).toBe("# \n\nBuy oat milk\n");
    expect(calls.filter((call) => call.startsWith("trash"))).toEqual([]);
  });

  test("a first save nobody answers stops the delete, with no second one sent behind it", async () => {
    const path = await newNote();
    late();
    await type("# \n\nBuy milk\n");
    await act(async () => { void browser.save(); });
    await settle();
    await act(async () => { browser.destroy(path); });
    await settle();
    for (let n = 0; n < 130; n += 1) await wait(250);
    expect(calls).toEqual([`write ${path}`]);
    expect(browser.toasts.map((toast) => toast.message)).toEqual([expect.stringContaining("Couldn't move")]);
    expect(rows()).toContain(path);
  });

  test("pressed twice, it is made once", async () => {
    const path = await newNote();
    await type("# \n\nBuy milk\n");
    const land = late();
    await act(async () => { browser.destroy(path); });
    await settle();
    await act(async () => { browser.destroy(path); });
    await settle();
    writes = null;
    await land(0);
    await wait(1_000);
    expect(calls.filter((call) => call.startsWith("write"))).toEqual([`write ${path}`]);
    expect(rows()).toEqual([FROM]);
  });

  test("moved on to another name by the offline queue, it is not in the way of the note that took its name", async () => {
    const path = await newNote();
    writes = async () => { throw new TypeError("Network request failed"); };
    await type("# \n\nBuy milk\n");
    await wait(3_000);
    writes = null;
    await net(false);
    await type("# \n\nBuy milk and eggs\n");
    await act(async () => { void browser.save(); });
    await settle();
    files.set(path, "Somebody else's\n");
    await net(true);
    await wait(6_000);
    await act(async () => { browser.select(FROM); });
    await settle();
    await act(async () => { browser.destroy(path); });
    await settle();
    await wait(1_000);
    expect(calls.filter((call) => call.startsWith("trash"))).toEqual([`trash ${path}`]);
  });

  test.each(["destroy", "archive"] as const)("emptied after a save whose answer was lost, %s takes the one that was stored", async (does) => {
    const path = await newNote();
    writes = async ({ path: at, text }) => { files.set(at, text); throw new TypeError("Network request failed"); };
    await type("# \n\nBuy milk\n");
    await wait(3_000);
    writes = null;
    await type("# \n\n");
    await act(async () => { browser[does](path); });
    await settle();
    await wait(1_000);
    expect(files.has(path)).toBe(false);
    expect(calls.some((call) => call.startsWith(does === "destroy" ? "trash" : "archive"))).toBe(true);
  });

  test("a first save landing behind its own retry leaves nothing to choose between", async () => {
    await newNote();
    const land = late();
    await type("# \n\nBuy milk\n");
    await wait(3_000);
    await wait(31_000);
    await type("# \n\nBuy milk and eggs\n");
    await act(async () => { void browser.save(); });
    await settle();
    await land(0);
    writes = null;
    await land(1);
    await wait(3_000);
    expect(browser.editor.status).toBe("saved");
    expect([...files.values()]).toContain("# \n\nBuy milk and eggs\n");
  });

  test.each([["fails", true], ["is slow", false]])("words kept back for one workspace never reach another's drafts, when the retry %s", async (_, fails) => {
    const path = await newNote();
    writes = async ({ path: at, text }) => { files.set(at, text); throw new TypeError("Network request failed"); };
    await type("# \n\nFirst workspace\n");
    await wait(3_000);
    await type("# \n\nFirst workspace and more\n");
    let refuse!: () => void;
    writes = () => new Promise((_done, no) => { refuse = () => no(conflict()); });
    await act(async () => { browser.destroy(path); });
    await settle();
    await act(async () => { switchWorkspace("w2"); });
    await settle();
    await open(FROM);
    await wait(3_000);
    await type("# draft\nSecond workspace\n");
    await wait(700);
    writes = fails ? async () => { throw new TypeError("Network request failed"); } : () => new Promise(() => {});
    await act(async () => { refuse(); });
    await settle();
    await wait(2_000);
    const drafts = Object.entries({ ...localStorage }).filter(([, value]) => String(value).includes("First workspace"));
    expect(drafts.filter(([key]) => key.includes("w2"))).toEqual([]);
    expect(drafts.filter(([key, value]) => key.includes("w1") && String(value).includes("and more")).length).toBeGreaterThan(0);
  });
});
