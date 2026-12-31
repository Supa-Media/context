/**
 * @jest-environment jsdom
 */

/**
 * The open note follows a move made somewhere else (`useFollowMoves.ts`), and
 * only then: a file leaving its live folder (`vanishedFiles`) re-reads the
 * note at its old name, and a read that the forwarding ledger answered at a
 * new name moves the editor there.
 *
 * Sabotage:
 *  - drop the "editor moved on" check in `still` and the own-rename case
 *    fails (this tab's rename would be followed twice);
 *  - follow without comparing the read's path and the same-name case fails;
 *  - drop the `catch` notice and the deleted case fails;
 *  - drop the trash lookup and the trashed case fails;
 *  - drop the `trashedRef` check in `still` and this tab's own delete is
 *    looked up again.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FOLLOW_DELAY_MS, MOVED_ELSEWHERE, useFollowMoves } from "../features/console/files/fileBrowser/useFollowMoves";
import { vanishedFiles } from "../features/console/files/fileBrowser/useLiveTree";
import type { FolderListing } from "../features/console/files/types";

type Listener = (paths: string[]) => void;

type Trashed = { trash: string; at: number; byYou: boolean; byName: string | null };

function harness(read: (path: string) => Promise<{ path: string }>, lookUp: (path: string) => Promise<Trashed | null> = async () => null) {
  const listeners = new Set<Listener>();
  const editorRef = { current: { path: "a/note.md" as string | null } };
  const openRun = { current: 1 };
  const renamingRef = { current: null as unknown };
  const notices: string[] = [];
  const follows: [string, string][] = [];
  const marked: unknown[] = [];
  const trashedRef = { current: null as { path: string } | null };
  const lookUpTrashed = jest.fn(lookUp);
  const held: string[] = [];
  const options: { device?: unknown } = {};
  const deps = {
    options,
    holdOpen: (path: string) => void held.push(path),
    lookUpTrashed,
    markTrashed: (next: unknown) => void marked.push(next),
    trashedRef,
    readNote: ({ path }: { path: string }) => read(path),
    workspaceId: "ws1",
    workspaceGenerationRef: { current: { epoch: 1 } },
    editorRef,
    openRun,
    renamingRef,
    setNotice: (notice: string) => void notices.push(notice),
    subscribeVanished: (listener: Listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    followRename: (from: string, to: string) => void follows.push([from, to]),
  };
  function Probe() {
    useFollowMoves(deps as unknown as Parameters<typeof useFollowMoves>[0]);
    return null;
  }
  const host = document.createElement("div");
  let root: Root;
  act(() => {
    root = createRoot(host);
    root.render(createElement(Probe));
  });
  const vanish = (paths: string[]) => act(() => listeners.forEach((listener) => listener(paths)));
  const settle = async () => {
    await act(async () => {
      jest.advanceTimersByTime(FOLLOW_DELAY_MS);
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });
  };
  return {
    editorRef, openRun, renamingRef, notices, follows, marked, trashedRef, lookUpTrashed, held, vanish, settle,
    options, rerender: () => act(() => root.render(createElement(Probe))),
    unmount: () => act(() => root.unmount()),
  };
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe("following the open note", () => {
  test("a move made elsewhere moves the editor to the forwarded name", async () => {
    const h = harness(async () => ({ path: "b/note.md" }));
    h.vanish(["a/note.md"]);
    await h.settle();
    expect(h.follows).toEqual([["a/note.md", "b/note.md"]]);
    h.unmount();
  });

  test("on a computer, words not saved yet stay put when the note was changed as well as moved, and go along when it wasn't", async () => {
    const h = harness(async () => ({ path: "b/note.md", text: "theirs" }));
    h.options.device = () => {};
    h.rerender();
    Object.assign(h.editorRef.current, { baseline: "old", draft: "mine" });
    h.vanish(["a/note.md"]);
    await h.settle();
    expect(h.follows).toEqual([]);
    expect(h.notices).toEqual([MOVED_ELSEWHERE]);
    Object.assign(h.editorRef.current, { baseline: "theirs" });
    h.vanish(["a/note.md"]);
    await h.settle();
    expect(h.follows).toEqual([["a/note.md", "b/note.md"]]);
    h.unmount();
  });

  test("another file leaving the folder does nothing", async () => {
    const read = jest.fn(async () => ({ path: "b/other.md" }));
    const h = harness(read);
    h.vanish(["a/other.md"]);
    await h.settle();
    expect(read).not.toHaveBeenCalled();
    expect(h.follows).toEqual([]);
    expect(h.held).toEqual([]);
    h.unmount();
  });

  test("this tab's own rename, already followed, is not followed again", async () => {
    const read = jest.fn(async () => ({ path: "b/note.md" }));
    const h = harness(read);
    h.vanish(["a/note.md"]);
    h.editorRef.current.path = "a/renamed.md";
    await h.settle();
    expect(read).not.toHaveBeenCalled();
    expect(h.follows).toEqual([]);
    h.unmount();
  });

  test("a rename of this tab's in flight, or another open since, is left alone", async () => {
    const h = harness(async () => ({ path: "b/note.md" }));
    h.vanish(["a/note.md"]);
    h.renamingRef.current = { path: "a/x.md", held: null };
    await h.settle();
    h.renamingRef.current = null;
    h.vanish(["a/note.md"]);
    h.openRun.current += 1;
    await h.settle();
    expect(h.follows).toEqual([]);
    h.unmount();
  });

  test("still at the same name: the listing was behind, nothing moves", async () => {
    const h = harness(async () => ({ path: "a/note.md" }));
    h.vanish(["a/note.md"]);
    await h.settle();
    expect(h.follows).toEqual([]);
    expect(h.notices).toEqual([]);
    h.unmount();
  });

  test("deleted, or moved out of reach: says so and keeps the text on screen", async () => {
    const h = harness(async () => {
      throw new Error("FILE_NOT_FOUND");
    });
    h.vanish(["a/note.md"]);
    await h.settle();
    expect(h.follows).toEqual([]);
    expect(h.notices).toEqual([MOVED_ELSEWHERE]);
    h.unmount();
  });
});

describe("the open note, moved to the trash somewhere else", () => {
  const gone = async () => {
    throw new Error("FILE_NOT_FOUND");
  };

  test("is kept on screen as trashed, with who moved it", async () => {
    const answer = { trash: ".context/trash/stamp/a/note.md", at: 1_000, byYou: false, byName: "@ana" };
    const h = harness(gone, async () => answer);
    h.vanish(["a/note.md"]);
    await h.settle();
    expect(h.lookUpTrashed).toHaveBeenCalledWith("a/note.md");
    expect(h.marked).toEqual([{ ...answer, path: "a/note.md", whileOpen: true }]);
    // Its tab was held open from the moment it left, so the answer has a page to land on.
    expect(h.held).toEqual(["a/note.md"]);
    expect(h.notices).toEqual([]);
    expect(h.follows).toEqual([]);
    h.unmount();
  });

  test("not in the trash (deleted for good, or out of reach): the notice, as before", async () => {
    const h = harness(gone, async () => null);
    h.vanish(["a/note.md"]);
    await h.settle();
    expect(h.marked).toEqual([]);
    expect(h.notices).toEqual([MOVED_ELSEWHERE]);
    h.unmount();
  });

  test("this tab's own delete, already shown as trashed, is left alone", async () => {
    const read = jest.fn(gone);
    const h = harness(read, async () => null);
    h.trashedRef.current = { path: "a/note.md" };
    h.vanish(["a/note.md"]);
    await h.settle();
    expect(read).not.toHaveBeenCalled();
    expect(h.lookUpTrashed).not.toHaveBeenCalled();
    expect(h.notices).toEqual([]);
    h.unmount();
  });
});

describe("vanishedFiles", () => {
  const page = (paths: string[]): FolderListing => ({
    path: "a",
    folderDefault: "private",
    truncated: false,
    manifestUsable: true,
    entries: paths.map((path) => ({
      kind: path.endsWith(".md") ? ("file" as const) : ("folder" as const),
      path,
      name: path,
      visibility: "private" as const,
      inherited: "private" as const,
      exception: false,
      readOnly: false,
    })),
  });

  test("names the files the new answer dropped, never folders, never on a first answer", () => {
    expect(vanishedFiles(undefined, page(["a/x.md"]))).toEqual([]);
    expect(vanishedFiles(new Set(["a/x.md", "a/y.md"]), page(["a/y.md", "a/sub"]))).toEqual(["a/x.md"]);
    expect(vanishedFiles(new Set(["a/x.md"]), page(["a/x.md", "a/z.md"]))).toEqual([]);
  });
});
