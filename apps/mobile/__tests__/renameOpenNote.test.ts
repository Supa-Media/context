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
 * **RENAMING THE NOTE YOU ARE READING KEEPS IT OPEN.**
 *
 * The owner, on staging: "when you rename, the page you are on disappears and
 * it says the file doesn't exist." `useRowCommands.rename` already kept the
 * *editor* on the note — it moves the listing on the press and `select`s the
 * new path once the bucket says yes — and its own tests passed, because they
 * mount the file browser alone. The console mounts it with the tab strip, and
 * the strip is what closed the note:
 *
 *  1. the listing is redrawn at the new name on the press;
 *  2. `useTabs`' "a note that stopped existing cannot stay open" effect
 *     compares its tabs against that listing, finds the old path gone, and
 *     removes the tab — `tabs.ts` has a `renamed` action for exactly this, and
 *     nothing ever dispatched it;
 *  3. with no tab left, the last-tab rule `deselect`s the editor, and the page
 *     is empty — or, with other tabs open, the strip activates a neighbour
 *     and the editor leaves the note it was renaming.
 *
 * So this mounts both hooks the way `console/_layout.tsx` does, and asserts on
 * every render in between — the complaint is about what was on screen while
 * the rename was in flight, and a check of the final state alone would pass on
 * a console that closed the note and opened it again.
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
import { useTabs } from "../features/console/files/useTabs";

const FOLDER = "1-projects";
const FROM = `${FOLDER}/draft.md`;
const OTHER = `${FOLDER}/other.md`;
const TO = `${FOLDER}/Launch plan.md`;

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
  if (text === undefined) throw new Error("That file does not exist.");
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
let tabs: ReturnType<typeof useTabs>;
/** The editor's path on every render, so a close-and-reopen cannot hide. */
let seen: (string | null)[];

function mount(): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    tabs = useTabs(browser, "w1");
    seen.push(browser.editor.path);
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

describe("renaming the open note", () => {
  let unmount: (() => void) | null = null;
  /** Lets a test hold the move in flight and look at the screen meanwhile. */
  let releaseMove: (() => void) | null;

  beforeEach(() => {
    seen = [];
    releaseMove = null;
    files = new Map([
      ["index.md", "# index\n"],
      [FROM, "# draft\n\nbody\n"],
      [OTHER, "# other\n"],
    ]);
    actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[fn("readNote")] = async (args: never) => read((args as { path: string }).path);
    actions[fn("moveEntry")] = (args: never) =>
      new Promise((resolve) => {
        const { from, to } = args as { from: string; to: string };
        releaseMove = () => {
          const text = files.get(from)!;
          files.delete(from);
          files.set(to, text);
          resolve({ path: to });
        };
      });
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
  });

  async function renameAndLand() {
    seen = [];
    await act(async () => {
      browser.rename(FROM, "Launch plan");
    });
    await settle();
    // In flight: the row already reads the new name.
    expect(browser.editor.path).toBe(FROM);
    expect(tabs.state.tabs.map((tab) => tab.path)).toContain(TO);
    await act(async () => {
      releaseMove!();
    });
    await settle();
  }

  test("as the only tab: the page never closes, and ends on the new name", async () => {
    unmount = mount();
    await settle();
    await open(FROM);
    expect(browser.editor.path).toBe(FROM);

    await renameAndLand();

    expect(seen).not.toContain(null);
    expect(browser.editor.path).toBe(TO);
    expect(browser.editor.draft).toBe("# draft\n\nbody\n");
    expect(browser.notice).toBeNull();
    expect(tabs.state.tabs.map((tab) => tab.path)).toEqual([TO]);
    expect(tabs.state.activePath).toBe(TO);
  });

  test("beside another tab: the editor does not jump to the neighbour", async () => {
    unmount = mount();
    await settle();
    await open(OTHER);
    await act(async () => {
      tabs.pin(OTHER);
    });
    await open(FROM);
    expect(tabs.state.tabs.map((tab) => tab.path)).toEqual([OTHER, FROM]);

    await renameAndLand();

    expect(seen).not.toContain(OTHER);
    expect(seen).not.toContain(null);
    expect(browser.editor.path).toBe(TO);
    expect(tabs.state.tabs.map((tab) => tab.path)).toEqual([OTHER, TO]);
    expect(tabs.state.activePath).toBe(TO);
  });

  test("undo takes the tab and the page back to the old name, without closing either", async () => {
    unmount = mount();
    await settle();
    await open(FROM);
    await renameAndLand();
    const toast = browser.toasts[0];
    expect(toast?.undo).toBeDefined();

    seen = [];
    await act(async () => {
      toast!.undo!();
    });
    await settle();
    expect(tabs.state.tabs.map((tab) => tab.path)).toEqual([FROM]);
    await act(async () => {
      releaseMove!();
    });
    await settle();

    expect(seen).not.toContain(null);
    expect(browser.editor.path).toBe(FROM);
    expect(tabs.state.activePath).toBe(FROM);
  });

  test("a folder listing asked for before the rename does not undo it when it lands", async () => {
    // The audit's reproduction: every save refreshes the note's folder, and
    // leaving a renamed title often lands mid-way through that refresh. Its
    // page is the folder *before* the rename — landing it redrew the old row,
    // the strip pruned the renamed tab, and as the last tab it closed the page.
    let clock = 1_000;
    const now = jest.spyOn(Date, "now").mockImplementation(() => (clock += 5));
    try {
      unmount = mount();
      await settle();
      await open(FROM);
      let releaseListing: (() => void) | null = null;
      actions[fn("listFiles")] = (args: never) => {
        const page = listing((args as { path: string }).path);
        return new Promise((resolve) => {
          releaseListing = () => resolve(page);
        });
      };
      await act(async () => {
        browser.ensureListing(FOLDER, true);
      });
      actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);

      seen = [];
      await act(async () => {
        browser.rename(FROM, "Launch plan");
      });
      await settle();
      await act(async () => {
        releaseListing!();
      });
      await settle();

      // The stale page did not land: the row and the tab are still the new name.
      expect(browser.listings[FOLDER]?.entries.map((entry) => entry.path)).toContain(TO);
      expect(tabs.state.tabs.map((tab) => tab.path)).toEqual([TO]);
      expect(seen).not.toContain(null);

      await act(async () => {
        releaseMove!();
      });
      await settle();
      expect(seen).not.toContain(null);
      expect(browser.editor.path).toBe(TO);
      expect(tabs.state.activePath).toBe(TO);
    } finally {
      now.mockRestore();
    }
  });

  test("a listing read while the move is still in flight does not close the tab", async () => {
    // The other half: a refresh asked for *after* the press, answered before
    // the bucket has moved anything, is newer than the drawing and lands. It
    // lists the old name, and the renamed tab must not be pruned for it.
    unmount = mount();
    await settle();
    await open(FROM);
    seen = [];
    await act(async () => {
      browser.rename(FROM, "Launch plan");
    });
    await settle();
    await act(async () => {
      browser.ensureListing(FOLDER, true);
    });
    await settle();
    expect(tabs.state.tabs.map((tab) => tab.path)).toEqual([TO]);
    expect(seen).not.toContain(null);

    await act(async () => {
      releaseMove!();
    });
    await settle();
    expect(seen).not.toContain(null);
    expect(browser.editor.path).toBe(TO);
    expect(tabs.state.activePath).toBe(TO);
  });

  test("a rename the bucket refuses puts the tab back on the old name", async () => {
    unmount = mount();
    await settle();
    await open(FROM);
    actions[fn("moveEntry")] = async () => {
      throw new Error("refused");
    };
    seen = [];
    await act(async () => {
      browser.rename(FROM, "Launch plan");
    });
    await settle();

    expect(seen).not.toContain(null);
    expect(browser.editor.path).toBe(FROM);
    expect(tabs.state.tabs.map((tab) => tab.path)).toEqual([FROM]);
  });

  /** A link pressed as the rename runs, its note made and shown (`useLinkedNote.ts`, SUPA-341). */
  describe("and going to another note meanwhile", () => {
    const MADE = `${FOLDER}/Romans 8.md`;
    let releaseRead: () => void;
    let releaseWrite: (result?: Error) => void;

    beforeEach(async () => {
      // No note this browser opened before, so none is shown from its saved copy (`app.browser-copy`) unless a test opens it.
      localStorage.clear();
      actions[fn("readNote")] = async (args: never) => {
        const { path } = args as { path: string };
        if (path !== MADE && path !== OTHER) return read(path);
        return new Promise((resolve) => (releaseRead = () => resolve(read(path))));
      };
      actions[fn("writeNote")] = (args: never) =>
        new Promise((resolve, reject) => {
          const { path, text } = args as { path: string; text: string };
          releaseWrite = (error) => {
            files.set(path, text);
            if (error !== undefined) reject(error);
            else resolve({ path, etag: `etag:${path}` });
          };
        });
      unmount = mount();
      await settle();
      await open(FROM);
      await act(async () => browser.rename(FROM, "Launch plan"));
      await settle();
    });
    const land = async (release: () => void) => {
      await act(async () => release());
      await settle();
    };

    test("the server's list, refused while the rename settles, is asked for again", async () => {
      const refused = new ConvexError({ code: "STORAGE_FAILED", message: "Your bucket did not complete that request. Try again." });
      const asked = jest.fn(async () => ({ paths: [OTHER] })).mockRejectedValueOnce(refused);
      actions[fn("notePaths")] = asked;
      let paths: readonly string[] | null = null;
      await act(async () => void (paths = await browser.readNotePaths!()));
      expect(paths).toEqual([OTHER]);
      expect(asked).toHaveBeenCalledTimes(2);
    });

    test("a server that is down, or says no, gives no list to make a note from", async () => {
      const no = jest.fn(async () => Promise.reject(new ConvexError({ code: "FILE_NOT_FOUND", message: "No." })));
      actions[fn("notePaths")] = no;
      let paths: readonly string[] | null = [];
      await act(async () => void (paths = await browser.readNotePaths!()));
      expect(paths).toBeNull();
      expect(no).toHaveBeenCalledTimes(1);
      const down = jest.fn(async () => Promise.reject(new ConvexError({ code: "STORAGE_FAILED", message: "Try again." })));
      actions[fn("notePaths")] = down;
      await act(async () => void (paths = await browser.readNotePaths!()));
      expect(paths).toBeNull();
      expect(down).toHaveBeenCalledTimes(3);
    });

    test("a rename that lands while the next note is being read does not bring them back", async () => {
      await act(async () => void browser.select(OTHER));
      await settle();
      expect(browser.editor.path).toBe(FROM);
      await land(() => releaseMove!());
      expect(browser.selectedPath).toBe(OTHER);
      expect(tabs.state.tabs.map((tab) => tab.path)).toContain(TO);
      await land(() => releaseRead());
      expect(browser.selectedPath).toBe(OTHER);
      expect(browser.editor.path).toBe(OTHER);
    });

    test("nor does one that lands while the next note is shown from this browser's saved copy, read-only", async () => {
      // Opened before, then back to the note being renamed: the same steps with a copy of the next one kept.
      await land(() => releaseMove!());
      await act(async () => void browser.select(OTHER));
      await settle();
      await land(() => releaseRead());
      await act(async () => void browser.select(TO));
      await settle();
      await act(async () => browser.rename(TO, "Second plan"));
      await settle();
      // Typed while the rename runs: written once, under the new name.
      const written: string[] = [];
      actions[fn("writeNote")] = async (args: never) => {
        const { path, text } = args as { path: string; text: string };
        written.push(path);
        files.set(path, text);
        return { path, etag: `etag:${path}:2` };
      };
      await act(async () => browser.setDraft("# draft\n\nbody typed\n"));
      await act(async () => void browser.select(OTHER));
      await settle();
      expect(browser.editor.path).toBe(OTHER);
      expect(browser.editor.readOnly).toBe(true);
      await land(() => releaseMove!());
      expect(browser.selectedPath).toBe(OTHER);
      await land(() => releaseRead());
      expect(browser.selectedPath).toBe(OTHER);
      expect(browser.editor.path).toBe(OTHER);
      expect(browser.editor.readOnly).toBe(false);
      expect(written).toEqual([`${FOLDER}/Second plan.md`]);
      expect(files.get(`${FOLDER}/Second plan.md`)).toBe("# draft\n\nbody typed\n");
    });

    test.each([
      ["made", undefined],
      ["found already there", new ConvexError({ code: "CONFLICT", message: "Taken." })],
    ])("a rename that lands while the link's note is being written still opens it, %s", async (_, refusal) => {
      await act(async () => void browser.createLinkedNote!(FOLDER, "Romans 8", (path) => void browser.select(path)));
      await settle();
      await land(() => releaseMove!());
      expect(browser.selectedPath).toBe(TO);
      await land(() => releaseWrite(refusal));
      await land(() => releaseRead());
      expect(browser.selectedPath).toBe(MADE);
      expect(browser.editor.path).toBe(MADE);
    });
  });
});
