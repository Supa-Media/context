/**
 * @jest-environment jsdom
 */
/** The phone's screens ask its database for the folders they show, and never for the whole workspace. */
import "../gatewayActions";
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";
import { openSqlNotes } from "@context/offline-store";
import { adoptMirroredTree } from "../../features/console/files/fileBrowser/liveListing";
import type { FileBrowser } from "../../features/console/files/browser";
import { currentEpoch } from "../../features/offline/epoch";
import { mirroredFolders, mirroredNames } from "../../features/offline/mirrorFolders";
import { publishMirrorListed, publishMirrorNotesChanged } from "../../features/offline/mirrorEvents";
import { serialiseIndex, type MirrorEntry, type MirrorIndex } from "../../features/offline/mirrorIndex";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { treeOf } from "../../features/offline/mirrorTree";
import { testDb } from "./sqliteDb";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockStore: MirrorStore;
jest.mock("../../features/offline/mirrorStore", () => ({ openMirrorStore: async () => mockStore, mirrorSupported: () => true }));
const mockActions: Record<string, (args: never) => Promise<unknown>> = {};
const mockBound: Record<string, (args: never) => Promise<unknown>> = {};
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  return {
    useQueries: () => ({}),
    useConvex: () => ({ query: async () => null }),
    useAction: (ref: never) => {
      const name = getFunctionName(ref);
      mockBound[name] ??= (args: never) => (mockActions[name] ?? (() => new Promise(() => {})))(args);
      return mockBound[name];
    },
    useQuery: () => undefined,
    useMutation: () => async () => undefined,
  };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports -- after the mocks above.
const { useFileBrowser } = require("../../features/console/files/useFileBrowser") as typeof import("../../features/console/files/useFileBrowser");

const WS = "w1";
const entry = (path: string, inherited: "team" | "private" = "team", updatedAt = 1): MirrorEntry => ({
  path, etag: "e", visibility: inherited, inherited, exception: false, readOnly: false, body: true, syncedAt: 1, updatedAt,
});
const indexOf = (entries: MirrorEntry[], folders: [string, "team" | "private"][] = [], rest: Partial<MirrorIndex> = {}): MirrorIndex => ({
  v: 1, entries: new Map(entries.map((each) => [each.path, each])), folders: new Map(folders), listedComplete: true, listedAt: 5, lastSyncedAt: 6, ...rest,
});
const write = (index: MirrorIndex, scope: "team" | "private" = "private") => mockStore.writeIndex(currentEpoch(), scope, WS, serialiseIndex(index));

beforeEach(async () => {
  mockStore = guardMirror(await openSqlNotes(testDb().db));
});

describe("one folder from the database", () => {
  test("is what the whole list says of it", async () => {
    let at = 3;
    const roll = (below: number) => ((at = (at * 1103515245 + 12345) & 0x7fffffff) >> 8) % below;
    const places = ["", "a", "a/b", "a/b/c", "a b", "a.b", "d", "d/it's", "é/ü", "é"];
    for (let run = 0; run < 60; run += 1) {
      // A folder's notes agree here: two that do not are told apart only by which was saved first.
      const entries = Array.from({ length: roll(14) }, (_, n) => {
        const folder = places[roll(places.length)]!;
        return entry(`${folder === "" ? "" : `${folder}/`}note ${n}.md`, "team", n);
      });
      const index = indexOf(entries, places.filter(() => roll(3) === 0).map((folder) => [folder, roll(2) === 0 ? "team" : "private"]));
      await write(index);
      const whole = treeOf(index);
      const asked = places.filter(() => roll(2) === 0);
      const found = (await mirroredFolders(mockStore, "private", WS, asked))!;
      expect([found.complete, found.listedAt, found.cachedAt]).toEqual([true, 5, 6]);
      expect(Object.fromEntries(found.value)).toEqual(Object.fromEntries([...whole].filter(([folder]) => asked.includes(folder))));
      const named = (await mirroredNames(mockStore, "private", WS))!;
      expect([...named.paths].sort()).toEqual([...index.entries.keys()].sort());
      expect([...named.folders].sort()).toEqual([...whole.keys()].filter((folder) => folder !== "").sort());
    }
  });

  test("a team reader is answered from the team's copy only, and nothing is left after a clear", async () => {
    await write(indexOf([entry("plans/secret.md", "private")]));
    await write(indexOf([entry("plans/shared.md")]), "team");
    const names = async (scope: "team" | "private") => (await mirroredFolders(mockStore, scope, WS, ["plans"]))?.value.get("plans")?.entries.map((row) => row.name);
    expect(await names("team")).toEqual(["shared.md"]);
    expect(await mirroredNames(mockStore, "team", WS)).toMatchObject({ paths: ["plans/shared.md"], folders: ["plans"] });
    await mockStore.forgetWorkspace(WS);
    expect(await names("private")).toBeUndefined();
    expect(await mirroredNames(mockStore, "team", WS)).toBeUndefined();
  });

  test("a copy without the index is asked for the whole list instead", async () => {
    const { db } = testDb();
    mockStore = guardMirror(await openSqlNotes({ run: (steps) => (steps.some(([sql]) => sql.startsWith("CREATE INDEX")) ? Promise.reject(new Error("disk full")) : db.run(steps)) }));
    await write(indexOf([entry("a.md")]));
    expect(await mirroredFolders(mockStore, "private", WS, [""])).toBeUndefined();
    expect(await mockStore.readIndex("private", WS)).not.toBeNull();
  });
});

describe("the file browser on a phone", () => {
  let browser: FileBrowser;
  let unmount = () => {};
  const settle = (ms = 30) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
  const mount = async () => {
    const root = createRoot(document.createElement("div"));
    const Probe = () => ((browser = useFileBrowser({ workspaceId: WS, tier: "private", canEdit: true })), null);
    await act(async () => root.render(createElement(Probe)));
    unmount = () => act(() => root.unmount());
    await settle();
  };
  const names = (folder: string) => browser.listings[folder]?.entries.map((row) => row.name);
  afterEach(() => {
    unmount();
    for (const name of Object.keys(mockActions)) delete mockActions[name];
  });

  test("draws the top, then each folder as it is opened, with the server still to answer and the whole list never read", async () => {
    await write(indexOf([entry("work/plan.md"), entry("work/deep/old.md"), entry("home/list.md")]));
    const whole = jest.spyOn(mockStore, "readIndex");
    await mount();
    expect(names("")).toEqual(["home", "work"]);
    expect(Object.keys(browser.listings)).toEqual([""]);
    await act(async () => browser.toggleFolder("work"));
    await settle();
    expect(names("work")).toEqual(["deep", "plan.md"]);
    expect(Object.keys(browser.listings).sort()).toEqual(["", "work"]);
    // Links and addresses still know every note.
    expect(browser.linkPaths).toEqual(["home/list.md", "work/deep/old.md", "work/plan.md"]);
    expect(whole).not.toHaveBeenCalled();
  });

  test("a sync redraws the folders on screen, takes away one that is gone, and leaves one it was not asked about", async () => {
    await write(indexOf([entry("work/plan.md"), entry("home/list.md")]));
    await mount();
    await act(async () => (browser.toggleFolder("work"), browser.toggleFolder("home")));
    await settle();
    const whole = jest.spyOn(mockStore, "readIndex");
    await write(indexOf([entry("work/plan.md"), entry("work/new.md")], [], { listedAt: Date.now() }));
    await act(async () => publishMirrorListed(WS));
    await settle();
    expect(names("work")).toEqual(["new.md", "plan.md"]);
    expect(names("")).toEqual(["work"]);
    expect(browser.listings["home"]).toBeUndefined();
    expect(whole).not.toHaveBeenCalled();
  });

  test("a note that came into the copy with no walk is named: its folder counts it", async () => {
    await write(indexOf([entry("work/plan.md")]));
    await mount();
    await write(indexOf([entry("work/plan.md"), entry("work/made.md")]));
    await act(async () => publishMirrorNotesChanged(WS));
    await settle(3_100);
    expect(browser.deviceNames?.paths).toEqual(["work/made.md", "work/plan.md"]);
  });

  test("a workspace the server refuses leaves nothing of the phone's copy drawn, nor its names", async () => {
    await write(indexOf([entry("work/plan.md")]));
    let refuse = (_: unknown) => {};
    mockActions["functions/files:listFiles"] = () => new Promise((_, reject) => (refuse = reject));
    await mount();
    expect(names("")).toEqual(["work"]);
    await act(async () => refuse(new ConvexError({ code: "FORBIDDEN", message: "Not yours." })));
    await settle();
    expect(browser.listings).toEqual({});
    await act(async () => publishMirrorListed(WS));
    await settle();
    expect(browser.listings).toEqual({});
    expect(browser.linkPaths).toEqual([]);
    expect(browser.deviceNames).toEqual({ paths: [], folders: [] });
  });

  test.each(["FORBIDDEN", "FILE_NOT_FOUND"])("a folder answered %s is not named again until a later walk names it", async (code) => {
    const held = [entry("work/secret.md"), entry("home/list.md")];
    await write(indexOf(held));
    await mount();
    mockActions["functions/files:listFiles"] = async () => { throw new ConvexError({ code, message: "Not yours." }); };
    await act(async () => browser.toggleFolder("work"));
    await settle();
    expect(browser.linkPaths).toEqual(["home/list.md"]);
    // The copy still has it: a walk cut short says nothing of a folder.
    await write(indexOf(held, [], { listedAt: Date.now() + 9, listedComplete: false }));
    await act(async () => publishMirrorListed(WS));
    await settle(3_200);
    expect(browser.linkPaths).toEqual(["home/list.md"]);
    expect(browser.deviceNames!.folders).toEqual(["home"]);
    await write(indexOf(held, [], { listedAt: Date.now() + 9 }));
    await act(async () => publishMirrorListed(WS));
    await settle(3_200);
    expect(browser.linkPaths).toEqual(["home/list.md", "work/secret.md"]);
  }, 15_000);

  test("a folder renamed with a connection is named by its new name as soon as the server has it", async () => {
    await write(indexOf([entry("work/deep/plan.md"), entry("home/list.md")]));
    mockActions["functions/files:moveEntry"] = async () => ({ kind: "moved", from: "work", to: "job", etag: "e2", warnings: [] });
    await mount();
    await act(async () => void browser.rename("work", "job"));
    await settle();
    expect([...browser.deviceNames!.folders].sort()).toEqual(["home", "job", "job/deep"]);
    expect(browser.deviceNames!.paths).toEqual(["job/deep/plan.md", "home/list.md"].sort());
  });

  test("Move to and search by name still have every folder and note, empty folders too", async () => {
    await write(indexOf([entry("work/deep/plan.md")], [["home/empty", "team"]]));
    await mount();
    expect([...browser.deviceNames!.folders].sort()).toEqual(["home", "home/empty", "work", "work/deep"]);
    expect(browser.deviceNames!.paths).toEqual(["work/deep/plan.md"]);
  });

  test("a folder that came on screen while a sync was being read is not taken for gone", () => {
    const page = (path: string) => ({ path, folderDefault: "team" as const, entries: [], truncated: false, manifestUsable: true });
    const tree = { value: new Map([["", page("")]]), complete: true, listedAt: 9 };
    const now = { "": page(""), late: page("late"), gone: page("gone") };
    expect(Object.keys(adoptMirroredTree(now, tree, new Map(), false, new Set(["", "gone"])))).toEqual(["", "late"]);
  });

  test("a folder renamed with no connection opens at its new name, and nothing goes by the old one", async () => {
    await write(indexOf([entry("work/deep/plan.md"), entry("home/list.md")]));
    await mount();
    Object.defineProperty(window.navigator, "onLine", { get: () => false, configurable: true });
    act(() => void window.dispatchEvent(new Event("offline")));
    await act(async () => void (browser.rename("work", "job")));
    await settle();
    expect(names("")).toEqual(["home", "job"]);
    expect(browser.linkPaths).toEqual(["home/list.md", "job/deep/plan.md"]);
    expect([...browser.deviceNames!.folders].sort()).toEqual(["home", "job", "job/deep"]);
    await act(async () => browser.toggleFolder("job"));
    await settle();
    expect(names("job")).toEqual(["deep"]);
    await act(async () => browser.toggleFolder("job/deep"));
    await settle();
    expect(browser.listings["job/deep"]?.entries.map((row) => row.path)).toEqual(["job/deep/plan.md"]);
    // A sync in the middle keeps both, still at the new name.
    await act(async () => publishMirrorListed(WS));
    await settle();
    expect(names("job")).toEqual(["deep"]);
    Object.defineProperty(window.navigator, "onLine", { get: () => true, configurable: true });
  });
});
