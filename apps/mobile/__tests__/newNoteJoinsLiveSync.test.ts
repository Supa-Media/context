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
 * lands reads the note again. A rename that is refused, or a note that never
 * gets a title, leaves the window on the old way of saving until its second
 * save. Real browser hooks; only the storage boundary is a stand-in.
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
