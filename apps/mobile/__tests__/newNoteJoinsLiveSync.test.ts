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
 * A new note after its first save (SUPA-383).
 *
 * The create answers with the bucket's own version, and only a read answers
 * with the shared one (`c2.`) that puts a window on live sync. A rename that
 * lands reads the note again. A rename that was refused, or a note that never
 * got a title, used to leave the window on the old way of saving until its
 * second save, so the first save is now followed by a read of its own. Real browser hooks; only the storage boundary is a stand-in.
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

const FOLDER = "1-projects";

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
    etag: `c2.doc-${path}.r0`,
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly: false,
  };
}

let browser: FileBrowser;

function mount(): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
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
    for (let n = 0; n < 12; n += 1) await Promise.resolve();
  });
}

/** Make a note, write `text` in it, and let it save once. */
async function writeNew(text: string) {
  await act(async () => browser.toggleFolder(FOLDER));
  await settle();
  await act(async () => browser.createUntitled(FOLDER, "note"));
  await settle();
  await act(async () => browser.setTitleCaret!(true));
  await act(async () => browser.setDraft(text));
  await act(async () => browser.save());
  await settle();
  await act(async () => browser.setTitleCaret!(false));
  await settle();
}

describe("a new note joins live sync after its first save", () => {
  let unmount: (() => void) | null = null;
  let moves = 0;
  let refuseMove = false;

  beforeEach(() => {
    moves = 0;
    refuseMove = false;
    files = new Map([["index.md", "# index\n"]]);
    actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[fn("readNote")] = async (args: never) => read((args as { path: string }).path);
    actions[fn("writeNote")] = async (args: never) => {
      const { path, text } = args as { path: string; text: string };
      files.set(path, text);
      return { path, etag: "f16cf77dd29edcf8101d107860a1eab5", conflictCheck: "conditional" };
    };
    actions[fn("moveEntry")] = async (args: never) => {
      moves += 1;
      const { from, to } = args as { from: string; to: string };
      if (refuseMove) throw new ConvexError({ code: "STORAGE_FAILED", message: "rename refused in this test" });
      files.set(to, files.get(from)!);
      files.delete(from);
      return { from, to, path: to, paths: [to] };
    };
    unmount = mount();
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
    jest.restoreAllMocks();
  });

  test("when its first rename lands", async () => {
    await settle();
    await writeNew("# Shared list\nMilk.\n");
    expect(moves).toBe(1);
    expect(browser.editor.path).toBe(`${FOLDER}/Shared list.md`);
    expect(browser.editor.etag).toMatch(/^c2\./);
  });

  test("when its first rename is refused", async () => {
    refuseMove = true;
    await settle();
    await writeNew("# Shared list\nMilk.\n");
    expect(moves).toBe(1);
    expect(browser.editor.status).toBe("saved");
    expect(browser.editor.draft).toBe("# Shared list\nMilk.\n");
    expect(browser.editor.etag).toMatch(/^c2\./);
  });

  test("when it has no title, so nothing renames it", async () => {
    await settle();
    await writeNew("# \n\nMilk.\n");
    expect(moves).toBe(0);
    expect(browser.editor.status).toBe("saved");
    expect(browser.editor.etag).toMatch(/^c2\./);
  });
});

/** A promise the test answers when it wants to. */
function held() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

/** Real time, for the waits between looks. */
async function pass(ms: number) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
}

describe("typing, refusals and other people while a new note joins", () => {
  const RAW = "f16cf77dd29edcf8101d107860a1eab5";
  const PATH = () => browser.editor.path!;
  let unmount: (() => void) | null = null;
  /** Every write the bucket took: what it was sent on top of, and its words. */
  let writes: { path: string; text: string; expectedEtag?: string }[] = [];
  let reads = 0;
  let onRead: (path: string) => Promise<OpenNote>;
  let onWrite: () => Promise<void>;

  beforeEach(async () => {
    writes = [];
    reads = 0;
    files = new Map([["index.md", "# index\n"]]);
    onRead = async (path) => read(path);
    onWrite = async () => {};
    actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[fn("readNote")] = async (args: never) => {
      reads += 1;
      return await onRead((args as { path: string }).path);
    };
    // As the server does: a create answers the bucket's version, and a save over a note the shared one.
    actions[fn("writeNote")] = async (args: never) => {
      const write = args as { path: string; text: string; expectedEtag?: string };
      await onWrite();
      if ((write.expectedEtag === undefined) === files.has(write.path)) {
        throw new ConvexError({ code: "CONFLICT", message: "taken", currentEtag: `c2.doc-${write.path}.r0` });
      }
      writes.push(write);
      files.set(write.path, write.text);
      const etag = write.expectedEtag === undefined ? RAW : `c2.doc-${write.path}.r${writes.length}`;
      return { path: write.path, etag, conflictCheck: "conditional" };
    };
    unmount = mount();
    await settle();
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
  });

  test("words typed while the read is out are kept, and stored once", async () => {
    const answer = held();
    onRead = async (path) => { const note = read(path); await answer.wait; return note; };
    await writeNew("# \n\nMilk.\n");
    expect(browser.editor.etag).toBe(RAW);
    await act(async () => browser.setDraft("# \n\nMilk.\nEggs.\n"));
    await act(async () => answer.release());
    await settle();
    // Not moved onto the shared version under unsaved words, and not called saved.
    expect(browser.editor.draft).toBe("# \n\nMilk.\nEggs.\n");
    expect(browser.editor.status).toBe("dirty");
    expect(browser.editor.etag).toBe(RAW);
    await act(async () => browser.save());
    await settle();
    expect(files.get(PATH())).toBe("# \n\nMilk.\nEggs.\n");
    expect(writes).toHaveLength(2);
    expect(browser.editor.status).toBe("saved");
    expect(browser.editor.etag).toMatch(/^c2\./);
  });

  test("a second save on its way when the read answers still lands, and the note stays shared", async () => {
    const answer = held();
    const second = held();
    onRead = async (path) => { const note = read(path); await answer.wait; return note; };
    await writeNew("# \n\nMilk.\n");
    onWrite = () => second.wait;
    await act(async () => browser.setDraft("# \n\nMilk.\nEggs.\n"));
    await act(async () => browser.save());
    await act(async () => answer.release());
    await settle();
    expect(browser.editor.etag).toBe(RAW);
    await act(async () => second.release());
    await settle();
    expect(writes.map((write) => write.expectedEtag)).toEqual([undefined, RAW]);
    expect(files.get(PATH())).toBe("# \n\nMilk.\nEggs.\n");
    const shared = browser.editor.etag;
    expect(shared).toMatch(/\.r2$/);
    await pass(700);
    expect(browser.editor.etag).toBe(shared);
    expect(browser.editor.draft).toBe("# \n\nMilk.\nEggs.\n");
  });

  test("an edit typed while the first save is out goes next, and both are stored once", async () => {
    const first = held();
    onWrite = () => first.wait;
    await act(async () => browser.toggleFolder(FOLDER));
    await settle();
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle();
    await act(async () => browser.setDraft("# \n\nMilk.\n"));
    await act(async () => browser.save());
    await act(async () => browser.setDraft("# \n\nMilk.\nEggs.\n"));
    await act(async () => browser.save());
    await act(async () => first.release());
    await settle();
    expect(writes).toHaveLength(2);
    expect([...files.keys()].filter((key) => key.startsWith(FOLDER))).toHaveLength(1);
    expect(files.get(PATH())).toBe("# \n\nMilk.\nEggs.\n");
    expect(browser.editor.status).toBe("saved");
    expect(browser.editor.etag).toMatch(/^c2\./);
  });

  test("a read that fails is tried again, and the words stay saved meanwhile", async () => {
    onRead = async (path) => {
      if (reads === 1) throw new Error("the read failed in this test");
      return read(path);
    };
    await writeNew("# \n\nMilk.\n");
    expect(browser.editor.status).toBe("saved");
    expect(browser.editor.etag).toBe(RAW);
    await pass(700);
    expect(browser.editor.etag).toMatch(/^c2\./);
    expect(browser.editor.draft).toBe("# \n\nMilk.\n");
  });

  test("in older storage, whose reads never answer a shared version, the note goes on as it was", async () => {
    onRead = async (path) => ({ ...read(path), text: "not what was saved", etag: "another-older-version" });
    await writeNew("# \n\nMilk.\n");
    await pass(2300);
    expect(reads).toBe(3);
    expect(browser.editor.etag).toBe(RAW);
    expect(browser.editor.draft).toBe("# \n\nMilk.\n");
    expect(browser.editor.status).toBe("saved");
  });

  test("when every read fails, the next words are still stored by an ordinary save", async () => {
    onRead = async () => { throw new Error("the read failed in this test"); };
    await writeNew("# \n\nMilk.\n");
    await pass(2300);
    expect(reads).toBe(3);
    await act(async () => browser.setDraft("# \n\nMilk.\nEggs.\n"));
    await act(async () => browser.save());
    await settle();
    expect(files.get(PATH())).toBe("# \n\nMilk.\nEggs.\n");
    expect(browser.editor.status).toBe("saved");
  });

  test("somebody else's words, saved before the read, arrive with it", async () => {
    onRead = async (path) => ({ ...read(path), text: `${files.get(path)}From Bo.\n` });
    await writeNew("# \n\nMilk.\n");
    expect(browser.editor.draft).toBe("# \n\nMilk.\nFrom Bo.\n");
    expect(browser.editor.status).toBe("saved");
    expect(writes).toHaveLength(1);
  });

  test("somebody else's save under unsaved words is a conflict to answer, never overwritten", async () => {
    const answer = held();
    onRead = async (path) => { const note = read(path); await answer.wait; return note; };
    await writeNew("# \n\nMilk.\n");
    await act(async () => browser.setDraft("# \n\nMilk.\nEggs.\n"));
    const path = PATH();
    onWrite = async () => {
      files.set(path, "# \n\nMilk.\nFrom Bo.\n");
      throw new ConvexError({ code: "CONFLICT", message: "changed", currentEtag: `c2.doc-${path}.r9` });
    };
    await act(async () => browser.save());
    await act(async () => answer.release());
    await settle();
    await pass(700);
    expect(browser.editor.status).toBe("conflict");
    expect(browser.editor.draft).toBe("# \n\nMilk.\nEggs.\n");
    expect(files.get(path)).toBe("# \n\nMilk.\nFrom Bo.\n");
  });

  test("a note left before the read answers is not touched by it", async () => {
    const answer = held();
    await writeNew("# \n\nMilk.\n");
    files.set(`${FOLDER}/other.md`, "# Other\n");
    onRead = async (path) => { const note = read(path); if (path.endsWith("other.md")) return note; await answer.wait; return note; };
    await act(async () => browser.select(`${FOLDER}/other.md`));
    await settle();
    await act(async () => answer.release());
    await settle();
    expect(browser.editor.path).toBe(`${FOLDER}/other.md`);
    expect(browser.editor.draft).toBe("# Other\n");
  });
});
