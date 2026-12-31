/**
 * @jest-environment jsdom
 */

/**
 * Archive, delete and move leave the tree on the press (Sayo, 2026-12-14).
 *
 * Each waited for the server and then for a listing before the row went, so
 * the note stood there for seconds after it had been archived. Like
 * `optimisticFolderMove.test.ts`, every test holds the action open and looks
 * at what is on screen meanwhile. A row that leaves early also has to come
 * back when the server refuses, or it reads as deleted.
 *
 * Sabotage record (temporary local edits, each seen failing the named test, reverted, 2026-12-22):
 *   archive drawing nothing until the answer               "the row is gone while the archive is still in flight" fails
 *   not putting the row back on a refusal                   "a refusal puts the row back" fails
 *   not retrying a clash the bucket refused               "takes the next free name and says where it landed" fails
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  return {
    useQueries: () => ({}),
    useConvex: () => ({ query: async () => null }),
    useAction: (ref: never) => {
      const name = getFunctionName(ref);
      bound[name] ??= (args: never) => actions[name]!(args);
      return bound[name];
    },
    useQuery: () => undefined,
    useMutation: () => async () => undefined,
  };
});

// The gateway says the control plane holds this workspace, so the actions here answer for every move.
const mockGrant = async () => ({ accessToken: "tok", expiresAt: Date.now() + 600_000, scopes: [] });
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";

const WORKSPACE = "w1";

function name(fn: string): string {
  return `functions/files:${fn}`;
}

/* -------------------------------------------------------------------------- */
/*                            the bucket, as fixtures                          */
/* -------------------------------------------------------------------------- */

function entryOf(path: string, kind: "file" | "folder") {
  return {
    kind,
    path,
    name: path.slice(path.lastIndexOf("/") + 1),
    visibility: "private" as const,
    inherited: "private" as const,
    exception: false,
    readOnly: false,
  };
}

function listingOf(path: string, children: readonly [string, "file" | "folder"][]): FolderListing {
  return {
    path,
    folderDefault: "private",
    entries: children.map(([child, kind]) => entryOf(child, kind)),
    truncated: false,
    manifestUsable: true,
  };
}

const BUCKET: Record<string, FolderListing> = {
  "": listingOf("", [
    ["1-projects", "folder"],
    ["2-areas", "folder"],
  ]),
  "1-projects": listingOf("1-projects", [["1-projects/foo", "folder"]]),
  "2-areas": listingOf("2-areas", []),
  "1-projects/foo": listingOf("1-projects/foo", [
    ["1-projects/foo/deep", "folder"],
    ["1-projects/foo/a.md", "file"],
  ]),
  "1-projects/foo/deep": listingOf("1-projects/foo/deep", [["1-projects/foo/deep/b.md", "file"]]),
};

let browser: FileBrowser;

function mount(): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: WORKSPACE, canEdit: true, tier: "private" });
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
  for (let turn = 0; turn < 6; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const pathsIn = (listing: FolderListing | undefined): string[] =>
  (listing?.entries ?? []).map((one) => one.path);

/** Open the whole fixture, so there is a subtree to lose. */
async function openTree() {
  for (const folder of ["1-projects", "1-projects/foo", "1-projects/foo/deep"]) {
    await act(async () => {
      browser.toggleFolder(folder);
    });
    await settle();
  }
}

let unmount: (() => void) | null = null;

beforeEach(async () => {
  window.localStorage.clear();
  globalThis.fetch = (async () => ({ ok: false, status: 409, json: async () => ({ error: "not_object" }) } as Response)) as unknown as typeof fetch;
  actions[name("listFiles")] = async (args: never) => {
    const { path } = args as unknown as { path: string };
    const page = BUCKET[path];
    if (page === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "Gone." });
    return page;
  };
  actions[name("moveEntry")] = async () => ({});
});

afterEach(() => {
  unmount?.();
  unmount = null;
});

/* -------------------------------------------------------------------------- */


/** Holds an action open, and hands back the two ways it can end. */
function hold(fn: string): { land: (value: unknown) => void; refuse: (code: string, message: string) => void } {
  let land!: (value: unknown) => void;
  let fail!: (reason: Error) => void;
  const answer = new Promise<unknown>((resolve, reject) => { land = resolve; fail = reject; });
  actions[name(fn)] = () => answer;
  return { land, refuse: (code, message) => fail(new ConvexError({ code, message })) };
}

/** The bucket once these are gone from it. */
function without(...gone: string[]): void {
  actions[name("listFiles")] = async (args: never) => {
    const { path } = args as unknown as { path: string };
    const page = BUCKET[path]!;
    return { ...page, entries: page.entries.filter((entry) => !gone.includes(entry.path)) };
  };
}

const A = "1-projects/foo/a.md";
const DEEP = "1-projects/foo/deep";

describe("one row", () => {
  test.each([
    ["archive", "archiveEntry", () => browser.archive(A)],
    ["delete", "trashEntry", () => browser.destroy(A)],
  ])("the row is gone while the %s is still in flight, and stays gone", async (_, action, press) => {
    unmount = mount();
    await settle();
    await openTree();
    const held = hold(action);

    await act(async () => press());
    expect(pathsIn(browser.listings["1-projects/foo"])).toEqual([DEEP]);
    expect(browser.notice).toBeNull();

    // It must not flash back between the answer and the folder's fresh listing.
    without(A);
    held.land({ path: A, to: `4-archive/stamp/${A}` });
    await act(async () => { await Promise.resolve(); });
    expect(pathsIn(browser.listings["1-projects/foo"])).toEqual([DEEP]);
    await settle();
    expect(browser.notice).toBeNull();
    expect(browser.toasts).toHaveLength(1);
  });

  test("a refusal puts the row back, and says why", async () => {
    unmount = mount();
    await settle();
    await openTree();
    const held = hold("archiveEntry");

    await act(async () => browser.archive(A));
    held.refuse("STORAGE_UNAVAILABLE", "Storage did not answer. Try again.");
    await settle();

    expect(pathsIn(browser.listings["1-projects/foo"])).toEqual([DEEP, A]);
    expect(browser.notice).toBe("Storage did not answer. Try again.");
  });

  test("a note that had already gone is quiet", async () => {
    unmount = mount();
    await settle();
    await openTree();
    const held = hold("archiveEntry");
    await act(async () => browser.archive(A));

    without(A);
    held.refuse("FILE_NOT_FOUND", "That note is not there any more.");
    await settle();

    expect(pathsIn(browser.listings["1-projects/foo"])).toEqual([DEEP]);
    expect(browser.notice).toBeNull();
  });

  test("a folder takes its whole subtree with it", async () => {
    unmount = mount();
    await settle();
    await openTree();
    hold("archiveEntry");
    await act(async () => browser.archive("1-projects/foo"));
    expect(pathsIn(browser.listings["1-projects"])).toEqual([]);
    expect(browser.listings[DEEP]).toBeUndefined();
  });
});

describe("several rows", () => {
  test("all of them go on the press, and the ones that did not go come back", async () => {
    unmount = mount();
    await settle();
    await openTree();
    let first = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    actions[name("trashEntry")] = async (args: never) => {
      await gate;
      const { path } = args as unknown as { path: string };
      if (!first) throw new ConvexError({ code: "STORAGE_UNAVAILABLE", message: "Storage did not answer." });
      first = false;
      return { path, to: `.context/trash/stamp/${path}` };
    };

    await act(async () => browser.destroyMany([A, DEEP]));
    expect(pathsIn(browser.listings["1-projects/foo"])).toEqual([]);

    without(A);
    release();
    await settle();
    expect(pathsIn(browser.listings["1-projects/foo"])).toEqual([DEEP]);
    expect(browser.notice).toContain("Storage did not answer.");
  });
});

describe("several rows, the first of them already gone", () => {
  test("a failure after it does not claim that nothing was something", async () => {
    unmount = mount();
    await settle();
    await openTree();
    let first = true;
    actions[name("archiveEntry")] = async () => {
      const code = first ? "FILE_NOT_FOUND" : "STORAGE_UNAVAILABLE";
      first = false;
      throw new ConvexError({ code, message: "Storage did not answer." });
    };
    without(A);
    await act(async () => browser.archiveMany([A, DEEP]));
    await settle();
    expect(browser.notice).toBe("deep: Storage did not answer.");
    expect(pathsIn(browser.listings["1-projects/foo"])).toEqual([DEEP]);
  });
});

describe("a clash only the server knew about", () => {
  test("takes the next free name and says where it landed, in names", async () => {
    unmount = mount();
    await settle();
    await openTree();
    const asked: string[] = [];
    actions[name("moveEntry")] = async (args: never) => {
      const { to } = args as unknown as { to: string };
      asked.push(to);
      if (to === "2-areas/a.md") {
        throw new ConvexError({ code: "DESTINATION_EXISTS", message: "There is already something at 2-areas/a.md." });
      }
      return { path: A, to };
    };

    await act(async () => browser.move(A, "2-areas"));
    await settle();

    expect(asked).toEqual(["2-areas/a.md", "2-areas/a-2.md"]);
    expect(browser.notice).toBeNull();
    expect(browser.toasts.map((toast) => toast.message)).toEqual(["Moved to areas as a-2."]);
  });
});
