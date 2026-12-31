/** @jest-environment jsdom */

/**
 * SUPA-484: a Conflict window reloaded must show its kept words again as a Conflict,
 * never another note marked "Saved" over words that were stored nowhere.
 *
 * Before the fix, useKeptNewNotes' boot reconcile moved a kept new-note draft away
 * from its path when the path held another note's words, so the reloaded window
 * opened that other note clean ("Saved") while the typed markers were only in local
 * storage under a different name. Only a reload that won the race showed the words.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing } from "../features/console/files/types";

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
import { untitledStem } from "../features/console/files/untitled";
import { saveChip } from "../features/console/files/status";

const FOLDER = "0-inbox";
const STEM = untitledStem(new Date());
const MADE = `${FOLDER}/${STEM}.md`;
const fn = (name: string) => `functions/files:${name}`;

let files: Map<string, string>;
let browser: FileBrowser;
let initialPath: string | null = null;

function listing(path: string): FolderListing {
  const prefix = path === "" ? "" : `${path}/`;
  const notes = [...files.keys()]
    .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes("/"))
    .map((key) => ({ kind: "file" as const, path: key, name: key.slice(prefix.length), visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false }));
  const folders = path === ""
    ? [{ kind: "folder" as const, path: FOLDER, name: FOLDER, visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false }]
    : [];
  return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries: [...folders, ...notes] };
}

async function settle() {
  await act(async () => {
    for (let n = 0; n < 20; n += 1) await Promise.resolve();
  });
}

/** Mounts the browser; a non-null initialPath opens it on mount, as a reload of `?note=` does. */
function mount(): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    useEffect(() => {
      if (initialPath !== null) browser.select(initialPath);
    }, []);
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

describe("SUPA-484: reloading a Conflict window keeps its words on screen, never Saved on another note", () => {
  let unmount: (() => void) | null = null;

  afterEach(() => {
    unmount?.();
    unmount = null;
    initialPath = null;
  });

  async function conflictAtTakenName() {
    files = new Map([["index.md", "# index\n"]]);
    actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[fn("readNote")] = async (args: never) => {
      const path = (args as { path: string }).path;
      const text = files.get(path);
      if (text === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "not found" });
      return { path, text, etag: `etag:${path}`, visibility: "private", inherited: "private", exception: false, readOnly: false };
    };
    actions[fn("writeNote")] = async (args: never) => {
      const { path, expectedEtag } = args as { path: string; expectedEtag?: string };
      // Every untitled name this window retries is held by a note stored elsewhere.
      if (expectedEtag === undefined && path.startsWith(`${FOLDER}/untitled-`)) {
        throw new ConvexError({ code: "CONFLICT", message: "A file already exists at that path. Reload to see it." });
      }
      return { kind: "written", path, etag: `etag:${path}`, bytes: 1, conflictCheck: "conditional", forms: [] };
    };
    unmount = mount();
    await settle();
    await act(async () => { browser.ensureListing(FOLDER); });
    await settle();
    await act(async () => { browser.createUntitled(FOLDER, "note"); });
    await act(async () => { browser.setDraft("# \n\nTitle\n\nMARK1\nMARK2\n"); });
    await act(async () => { browser.save(); });
    await settle();
    expect(browser.editor.status).toBe("conflict");
    const at = browser.editor.path!;
    // The stored note under that taken name holds somebody else's words.
    files.set(at, "# \n\nOther window\n");
    unmount();
    unmount = null;
    return at;
  }

  function expectOwnWordsShown() {
    expect(browser.editor.draft).toContain("MARK1");
    expect(browser.editor.draft).toContain("MARK2");
    const chip = saveChip({ editor: browser.editor, now: Date.now() });
    expect(chip?.text).not.toBe("Saved");
    expect(browser.editor.status).not.toBe("clean");
  }

  test("when the reload opens the note while the boot reconcile is still running, it shows Conflict with its own words", async () => {
    const at = await conflictAtTakenName();
    initialPath = at;
    unmount = mount();
    await settle();
    expect(browser.editor.path).toBe(at);
    expect(browser.editor.status).toBe("conflict");
    expectOwnWordsShown();
    expect(files.get(at)).toBe("# \n\nOther window\n");
  });

  test("when the boot reconcile moved the draft first, opening that name follows the moved words instead of showing the other note as Saved", async () => {
    const at = await conflictAtTakenName();
    unmount = mount();
    // Let the boot reconcile read storage and move the kept draft to a free name before the URL opens `at`.
    await settle();
    await act(async () => { browser.select(at); });
    await settle();
    expect(browser.editor.path).not.toBe(at);
    expectOwnWordsShown();
  });
});
