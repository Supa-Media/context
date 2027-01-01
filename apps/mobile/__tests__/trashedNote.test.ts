/**
 * @jest-environment jsdom
 */

/**
 * Deleting the open note closes it on the press, with one quiet line and Undo
 * (Dev, 2026-12-22; `fileBrowser/useDestroy.ts`, `useLeaving.ts`): the next tab
 * opens, or the folder on a phone, and Undo opens the note again in its place.
 *
 * Sabotage:
 *  - move the `quietLine` after `await landed` and "on the press" fails;
 *  - drop `await landed` from Undo and the held case restores nothing;
 *  - drop the `typed` write and the typed words case loses them;
 *  - drop the `landedOn` check in `reopen` and Undo takes over a note the
 *    person has since opened;
 *  - drop `placeOf` in `useTabs` and Undo puts the tab at the end;
 *  - drop the `undecided` wait in `useNoteAddress` and the address says "nothing open" on the way, which closes the
 *    note that opened;
 *  - drop `next: !phone` and a phone lands on another note.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
const calls: { name: string; args: unknown }[] = [];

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
  return {
    useAction: record,
    useMutation: record,
    useQuery: () => undefined,
    useQueries: () => ({}),
    useConvex: () => ({ query: async () => null }),
  };
});

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useTabs } from "../features/console/files/useTabs";
import { useNoteAddress } from "../features/console/useNoteAddress";

const NOTE = "1-projects/offsite-plan.md";
const OTHER = "1-projects/hiring-plan.md";
const THIRD = "1-projects/venue.md";
const TRASH = `.context/trash/stamp/${NOTE}`;
const fn = (name: string) => `functions/files:${name}`;

function entry(path: string, kind: "file" | "folder") {
  return {
    kind,
    path,
    name: path.split("/").pop()!,
    visibility: "private" as const,
    inherited: "private" as const,
    exception: false,
    readOnly: false,
  };
}

const TOP = "ideas.md";
let topGone = false;
let projects: string[];
let texts: Record<string, string>;
const listing = (path: string): FolderListing => ({
  path,
  folderDefault: "private",
  entries: path === "" ? [entry("1-projects", "folder"), ...(topGone ? [] : [entry(TOP, "file")])] : projects.map((p) => entry(p, "file")),
  truncated: false,
  manifestUsable: true,
});

let phone = false;
let browser: FileBrowser;
let tabs: ReturnType<typeof useTabs>;
let unmount: (() => void) | null = null;
/** Every address written, in order; the address itself changes a moment after, as a router does it. */
let written: (string | null)[] = [];

function mount() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true, isOwner: true });
    // Mounted with the tab strip, as the console is: the strip closes a tab whose note its folder no longer lists.
    const [note, setNote] = useState<string | null>(null);
    useNoteAddress(browser, { contextId: "w1", note }, "w1", (next) => {
      written.push(next);
      const land = () => act(() => setNote(next));
      if (held) held.push(land);
      else setTimeout(land, 0);
    });
    tabs = useTabs(browser, "w1", phone);
    return null;
  }
  act(() => root.render(createElement(Probe)));
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
}

/** What the address bar was told and hasn't said yet, while a test holds it; null when it says it at once. */
let held: (() => void)[] | null = null;

async function settle() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

/** Settles until `is` holds, for what waits on more than one timer: on a busy runner two rounds were not always enough. */
async function until(is: () => boolean) {
  for (let round = 0; round < 50 && !is(); round += 1) await settle();
}

const named = (name: string) => calls.filter((call) => call.name === fn(name)).map((call) => call.args);

beforeEach(() => {
  calls.length = 0;
  written = [];
  held = null;
  phone = false;
  topGone = false;
  texts = { [NOTE]: "Three days in Lisbon.\n", [OTHER]: "Two people.\n", [THIRD]: "Third.\n", [TOP]: "Ideas.\n" };
  projects = [NOTE, OTHER, THIRD];
  actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);
  actions[fn("readNote")] = async (args: never) => {
    const path = (args as { path: string }).path;
    return { path, text: texts[path]!, etag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false };
  };
  actions[fn("writeNote")] = async (args: never) => {
    const { path, text } = args as { path: string; text: string };
    texts[path] = text;
    return { etag: "e2" };
  };
  actions[fn("trashEntry")] = async (args: never) => {
    const path = (args as { path: string }).path;
    projects = projects.filter((p) => p !== path);
    return { path, to: `.context/trash/stamp/${path}` };
  };
  actions[fn("restoreTrashEntry")] = async (args: never) => {
    projects = [...projects, (args as { to: string }).to];
    return { path: (args as { to: string }).to };
  };
});

afterEach(() => {
  unmount?.();
  unmount = null;
  document.body.innerHTML = "";
});

async function openNote(also: string[] = []) {
  mount();
  await settle();
  for (const path of [NOTE, ...also, NOTE]) {
    act(() => void browser.select(path));
    await settle();
    act(() => tabs.pin(path));
    await settle();
  }
  expect(browser.editor.path).toBe(NOTE);
}

/** Holds the bucket's answer to `name` until released. */
function hold(name: string) {
  const answer = actions[fn(name)]!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  actions[fn(name)] = async (args: never) => {
    await gate;
    return answer(args);
  };
  return release;
}
const line = () => browser.toasts.map(({ message, icon, action }) => ({ message, icon, action }));
const open = () => tabs.state.tabs.map((tab) => tab.path);

describe("deleting the open note", () => {
  test("closes it on the press, with Undo already there", async () => {
    await openNote();
    hold("trashEntry");
    act(() => browser.destroy(NOTE));

    expect(browser.editor.path).toBeNull();
    expect(browser.selectedPath).toBeNull();
    expect(browser.trashed).toBeNull();
    expect(open()).toEqual([]);
    expect(line()).toEqual([{ message: "Moved offsite-plan to trash", icon: "trash", action: undefined }]);
    expect(browser.toasts[0]!.undo).toBeDefined();
    expect(browser.listings["1-projects"]?.entries.map((e) => e.path)).toEqual([OTHER, THIRD]);
  });

  test("goes on to the next tab, and Undo puts the note back in its own place", async () => {
    await openNote([OTHER, THIRD]);
    expect(open()).toEqual([NOTE, OTHER, THIRD]);
    act(() => browser.destroy(NOTE));
    await settle();
    expect(open()).toEqual([OTHER, THIRD]);
    expect(browser.editor.path).toBe(OTHER);

    act(() => browser.toasts[0]!.undo!());
    await settle();
    await settle();
    expect(named("restoreTrashEntry")).toEqual([{ workspaceId: "w1", from: TRASH, to: NOTE }]);
    expect(open()).toEqual([NOTE, OTHER, THIRD]);
    expect(browser.editor.path).toBe(NOTE);
    // The note back on screen says it; no second line does.
    expect(browser.toasts).toEqual([]);
  });

  test("on a phone, goes back to its folder", async () => {
    phone = true;
    await openNote([OTHER]);
    act(() => browser.destroy(NOTE));
    await settle();
    expect(browser.selectedPath).toBe("1-projects");
    expect(browser.editor.path).toBeNull();

    act(() => browser.toasts[0]!.undo!());
    await settle();
    await settle();
    expect(browser.editor.path).toBe(NOTE);
  });

  test.each([[false, OTHER], [true, "1-projects"]])("the address goes straight to what opens instead (phone: %s)", async (small, next) => {
    phone = small;
    await openNote([OTHER]);
    written = [];
    act(() => browser.destroy(NOTE));
    await settle();
    await settle();
    expect(written).toEqual([next]);
    expect(browser.selectedPath).toBe(next);
  });

  test("on a phone, one at the top goes back to the top, never on to another note", async () => {
    phone = true;
    await openNote([TOP]);
    act(() => void browser.select(TOP));
    await settle();
    topGone = true;
    act(() => browser.destroy(TOP));
    await settle();
    expect(browser.selectedPath).toBeNull();
    expect(browser.editor.path).toBeNull();
  });

  test("Undo pressed before the delete has landed waits for it, then restores", async () => {
    await openNote();
    const release = hold("trashEntry");
    act(() => browser.destroy(NOTE));
    act(() => browser.toasts[0]!.undo!());
    await settle();
    expect(named("restoreTrashEntry")).toEqual([]);
    expect(line()).toEqual([{ message: "Restoring offsite-plan", icon: undefined, action: undefined }]);

    release();
    await settle();
    await settle();
    expect(named("restoreTrashEntry")).toEqual([{ workspaceId: "w1", from: TRASH, to: NOTE }]);
    expect(browser.editor.path).toBe(NOTE);
  });

  test("Undo after opening something else brings it back without taking the screen", async () => {
    await openNote();
    act(() => browser.destroy(NOTE));
    await settle();
    act(() => void browser.select(OTHER));
    await settle();
    act(() => browser.toasts[0]!.undo!());
    await settle();
    await settle();
    expect(named("restoreTrashEntry")).toHaveLength(1);
    expect(browser.editor.path).toBe(OTHER);
    expect(line()).toEqual([{ message: "Restored offsite-plan", icon: undefined, action: undefined }]);
  });

  test("words typed just before it went are there after Undo", async () => {
    await openNote();
    act(() => browser.setDraft("Three days in Lisbon, and a fourth.\n"));
    act(() => browser.destroy(NOTE));
    await settle();
    // Written before it went, never to the name it left.
    const order = calls.map((call) => call.name);
    expect(order.lastIndexOf(fn("writeNote"))).toBeGreaterThan(-1);
    expect(order.lastIndexOf(fn("writeNote"))).toBeLessThan(order.indexOf(fn("trashEntry")));

    act(() => browser.toasts[0]!.undo!());
    await settle();
    await settle();
    expect(browser.editor.path).toBe(NOTE);
    expect(browser.editor.draft).toBe("Three days in Lisbon, and a fourth.\n");
  });

  test("refused, the note comes back and the line offers another try", async () => {
    const works = actions[fn("trashEntry")]!;
    actions[fn("trashEntry")] = async () => {
      throw new Error("nope");
    };
    await openNote();
    act(() => browser.destroy(NOTE));
    await settle();
    await until(() => browser.editor.path === NOTE);

    expect(browser.editor.path).toBe(NOTE);
    expect(browser.notice).toBeNull();
    expect(line()).toEqual([{ message: "Couldn't move offsite-plan to trash", icon: "bang", action: "Try again" }]);
    expect(browser.listings["1-projects"]?.entries.map((e) => e.path)).toContain(NOTE);

    actions[fn("trashEntry")] = works;
    act(() => browser.toasts[0]!.undo!());
    await settle();
    expect(browser.editor.path).toBeNull();
    expect(projects).not.toContain(NOTE);
  });

  test("refused before the address has said nothing is open, the note still comes back and stays", async () => {
    await openNote();
    actions[fn("trashEntry")] = async () => {
      throw new Error("nope");
    };
    held = [];
    written = [];
    act(() => browser.destroy(NOTE));
    await until(() => browser.editor.path === NOTE);
    expect(written).toEqual([null]);
    held.shift()!();
    await until(() => written.length > 1);
    held.shift()!();
    await settle();
    await settle();
    expect(browser.editor.path).toBe(NOTE);
    expect(written).toEqual([null, NOTE]);
  });

  test("refused after Undo was pressed, it is simply back", async () => {
    await openNote();
    actions[fn("trashEntry")] = async () => {
      throw new Error("nope");
    };
    act(() => browser.destroy(NOTE));
    act(() => browser.toasts[0]!.undo!());
    await settle();
    await settle();
    expect(named("restoreTrashEntry")).toEqual([]);
    expect(browser.editor.path).toBe(NOTE);
    expect(browser.toasts).toEqual([]);
  });
});

describe("deleting a note that is not open", () => {
  test("says the same line, and leaves the open note alone", async () => {
    await openNote();
    act(() => browser.destroy(OTHER));
    expect(line()).toEqual([{ message: "Moved hiring-plan to trash", icon: "trash", action: undefined }]);
    await settle();
    expect(browser.editor.path).toBe(NOTE);
    act(() => browser.toasts[0]!.undo!());
    await settle();
    await settle();
    expect(browser.editor.path).toBe(NOTE);
    expect(line()).toEqual([{ message: "Restored hiring-plan", icon: undefined, action: undefined }]);
  });
});
