/**
 * @jest-environment jsdom
 */
/** Where a share is saved: the person's own workspace, in a new note, and never over anything. */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const mockNavigate = jest.fn();
const mockTake = jest.fn<(url: string) => Promise<unknown>>();
const mockAddress = { pathname: "/console/@ada", note: undefined as string | undefined };
jest.mock("expo-router", () => ({ useRouter: () => { mockRoom.seen = mockRoom.now; mockRoom.now = null; return mockRouter; }, usePathname: () => mockAddress.pathname, useGlobalSearchParams: () => ({ note: mockAddress.note }) }));
jest.mock("../../features/urls/cleanUrls", () => ({ useCleanUrls: () => false }));
// As the real one: what it answers is from the last draw, and the old room goes right after the note changes.
const mockRoom = { now: null as unknown, seen: null as unknown };
const mockRouter = { navigate: mockNavigate };
jest.mock("../../features/shareIn/take", () => ({ takeShared: (url: string) => mockTake(url) }));
jest.mock("../../features/shareIn/fileBytes", () => ({ fileBytes: async () => new ArrayBuffer(4), dropCopy: () => {} }));
jest.mock("../../features/console/presence/noteBarPresence", () => ({ noteBarPresenceNow: () => mockRoom.seen }));
jest.mock("../../features/console/ConsoleBottomBar", () => ({ quickNoteInbox: () => "inbox" }));

import type { ConsoleData } from "../../features/console/types";
import { shareArrived, shareTaken, shareWaiting } from "../../features/shareIn/arrived";
import { ShareHost } from "../../features/shareIn/ShareHost.native";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const SHARE = "context://dataUrl=contextShareKey#text";
const OWN = { id: "w1", slug: "ada", kind: "personal", role: "owner" };
const TEAM = { id: "w2", slug: "boats", kind: "shared", role: "owner" };
const HERS = { id: "w3", slug: "bo", kind: "personal", role: "editor" };

let root: Root;
const world = { contexts: [HERS, TEAM, OWN], open: "w1" as string, files: "w1" as string, loading: false, canEdit: true, path: null as string | null, draft: "", deselects: true, store: async (): Promise<unknown> => ({ target: "p.webp" }) };
const made: string[] = [];
const said: string[] = [];
const draw = () => act(async () => {
  root.render(createElement(ShareHost, {
    data: {
      loading: world.loading, contexts: world.contexts, selectedContextId: world.open,
      files: {
        contextId: world.files, canEdit: world.canEdit, selectedPath: world.path,
        deselect: () => { if (world.deselects) { world.path = null; world.draft = ""; } return world.deselects; }, editor: { path: world.path, status: "ready", draft: world.draft },
        createUntitled: (folder: string) => { made.push(folder); }, setDraft: (text: string) => { world.draft = text; }, say: (words: string) => { said.push(words); }, storeImage: () => world.store(),
      },
    } as unknown as ConsoleData,
  }));
});

beforeEach(async () => {
  Object.assign(world, { contexts: [HERS, TEAM, OWN], open: "w1", files: "w1", loading: false, canEdit: true, path: null, draft: "", deselects: true, store: async () => ({ target: "p.webp" }) });
  Object.assign(mockAddress, { pathname: "/console/@ada", note: undefined }); mockRoom.now = null;
  made.length = 0; said.length = 0; mockNavigate.mockClear(); mockTake.mockReset();
  mockTake.mockResolvedValue({ text: "Rope", link: null, files: [] });
  root = createRoot(document.createElement("div"));
  await draw();
});
afterEach(() => { act(() => root.unmount()); const left = shareWaiting(); if (left !== null) shareTaken(left); jest.useRealTimers(); });
/** As on the iPhone: the share is heard of first, then the app moves to `/console`, which goes on to the last place. */
const arrive = async (url = SHARE) => {
  const back = mockAddress.pathname;
  await act(async () => { shareArrived(url); });
  mockAddress.pathname = "/console";
  await draw();
  mockAddress.pathname = back;
  await draw();
};

describe("a share", () => {
  test("becomes one new note in the Inbox", async () => {
    await arrive();
    expect(made).toEqual(["inbox"]);
    Object.assign(world, { path: "inbox/untitled-2027-01-04.md", draft: "# \n\n" });
    await draw();
    expect(world.draft).toBe("# \n\nRope\n");
    Object.assign(world, { path: "inbox/untitled-2027-01-04-2.md", draft: "# \n\n" });
    await draw();
    expect([world.draft, made.length, mockTake.mock.calls.length, shareWaiting()]).toEqual(["# \n\n", 1, 1, null]);
  });

  test("never goes into the shared workspace, or somebody else's own, that is open", async () => {
    for (const open of ["w2", "w3"]) {
      mockNavigate.mockClear();
      Object.assign(world, { open, files: open });
      mockAddress.pathname = `/console/@${open === "w2" ? "boats" : "bo"}`;
      await draw();
      await arrive();
      expect([made, mockTake.mock.calls.length, shareWaiting()]).toEqual([[], 0, SHARE]);
      expect(mockNavigate).toHaveBeenCalledWith("/console/@ada");
    }
    // Arrived, but the files are still the last workspace's.
    Object.assign(world, { open: "w1" });
    mockAddress.pathname = "/console/@ada";
    await draw();
    expect(made).toEqual([]);
    Object.assign(world, { files: "w1" });
    await draw();
    expect(made).toEqual(["inbox"]);
  });

  test("waits while the app loads", async () => {
    Object.assign(world, { loading: true });
    await draw();
    await arrive();
    expect([made, mockNavigate.mock.calls.length, shareWaiting()]).toEqual([[], 0, SHARE]);
    Object.assign(world, { loading: false });
    await draw();
    expect(made).toEqual(["inbox"]);
  });

  test("isn't written over an untitled note that already has words", async () => {
    await arrive();
    Object.assign(world, { path: "inbox/untitled-2027-01-03.md", draft: "# \n\nMine\n" });
    await draw();
    expect(world.draft).toBe("# \n\nMine\n");
    Object.assign(world, { path: "inbox/untitled-2027-01-04.md", draft: "# \n\n" });
    await draw();
    expect(world.draft).toBe("# \n\nRope\n");
  });

  test("a second one waits for the first, and then is saved too", async () => {
    await arrive();
    await arrive("context://dataUrl=contextShareKey#weburl");
    expect(made).toHaveLength(1);
    Object.assign(world, { path: "inbox/untitled-2027-01-04.md", draft: "# \n\n" });
    await draw();
    await draw();
    expect(made).toHaveLength(2);
  });

  test("waits for the landing to go where it goes, so the two moves never race", async () => {
    await act(async () => { shareArrived(SHARE); });
    // Heard of, and nothing has moved yet.
    expect([made, mockNavigate.mock.calls.length, shareWaiting()]).toEqual([[], 0, SHARE]);
    mockAddress.pathname = "/console";
    await draw();
    expect([made, mockNavigate.mock.calls.length, shareWaiting()]).toEqual([[], 0, SHARE]);
    // The last place was a note in the team's workspace.
    Object.assign(world, { open: "w2", files: "w2", path: "plan.md" });
    Object.assign(mockAddress, { pathname: "/console/@boats", note: "plan.md" });
    await draw();
    await draw();
    expect([made, mockNavigate.mock.calls]).toEqual([[], [["/console/@ada"]]]);
  });

  test("starts by itself when the landing was over before it looked", async () => {
    jest.useFakeTimers();
    await act(async () => { shareArrived(SHARE); });
    expect(made).toEqual([]);
    await act(async () => { await jest.advanceTimersByTimeAsync(2_000); });
    expect(made).toEqual(["inbox"]);
  });

  test("closes a folder again when the landing opened it again", async () => {
    Object.assign(world, { path: "projects" });
    await act(async () => { shareArrived(SHARE); });
    mockAddress.pathname = "/console";
    await draw();
    Object.assign(world, { path: "projects" });
    Object.assign(mockAddress, { pathname: "/console/@ada", note: "projects" });
    await draw();
    expect(world.path).toBe(null);
    mockAddress.note = undefined;
    await draw();
    expect(made).toEqual(["inbox"]);
  });

  test("closes the open note first, so its pictures belong to no other note", async () => {
    Object.assign(world, { path: "projects/plan.md", draft: "# Plan\n" });
    mockAddress.note = "projects/plan.md";
    await draw();
    await arrive();
    expect([world.path, made]).toEqual([null, []]);
    // Closed, but the address hasn't caught up.
    await draw();
    expect(made).toEqual([]);
    mockAddress.note = undefined;
    await draw();
    expect(made).toEqual(["inbox"]);
  });

  test("waits for a note that can't be closed, and says so once", async () => {
    Object.assign(world, { path: "projects/plan.md", deselects: false });
    await draw();
    await arrive();
    await draw();
    expect([made, said, shareWaiting()]).toEqual([[], ["What you shared is waiting. Finish with the open note first."], SHARE]);
  });

  test("a picture is asked for again when a note opened during its upload", async () => {
    mockTake.mockResolvedValue({ text: null, link: null, files: [{ path: "/a.jpg", name: "a.jpg", type: "image/jpeg", size: 4 }] });
    let asked = 0;
    let answer = (_: unknown) => {};
    world.store = () => (++asked > 1 ? Promise.resolve({ target: "p.webp" }) : new Promise((resolve) => { answer = resolve; }));
    await arrive();
    world.path = "projects/plan.md";
    await draw();
    await act(async () => { answer({ error: "That note closed before the image was stored." }); });
    expect([asked, made]).toEqual([2, ["inbox"]]);
  });

  test("never goes to the room of the note just left", async () => {
    const old: string[] = [];
    await arrive();
    mockRoom.now = { collaboration: { text: "", revision: "", onVersionedChange: (text: string) => { old.push(text); } } };
    Object.assign(world, { path: "inbox/untitled-2027-01-04.md", draft: "# \n\n" });
    await draw();
    expect([old, world.draft]).toEqual([[], "# \n\nRope\n"]);
  });

  test("with nothing in it, or a note that never opens, is said and isn't tried for ever", async () => {
    mockTake.mockResolvedValueOnce(null);
    await arrive();
    expect([made, said]).toEqual([[], ["What you shared wasn't saved. Share it again."]]);
    jest.useFakeTimers();
    await arrive();
    await act(async () => { await jest.advanceTimersByTimeAsync(20_000); });
    expect([made.length, said.length, shareWaiting()]).toEqual([1, 2, null]);
  });
});
