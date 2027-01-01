/**
 * @jest-environment jsdom
 */
/** Where a share is saved: the person's own workspace, in a new note, and never over anything. */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const mockNavigate = jest.fn();
const mockTake = jest.fn<(url: string) => Promise<unknown>>();
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
const mockRouter = { navigate: mockNavigate };
jest.mock("../../features/shareIn/take", () => ({ takeShared: (url: string) => mockTake(url) }));
jest.mock("../../features/shareIn/fileBytes", () => ({ fileBytes: async () => new ArrayBuffer(4) }));
jest.mock("../../features/console/presence/noteBarPresence", () => ({ useNoteBarPresenceWhenAsked: () => () => null }));
jest.mock("../../features/console/ConsoleBottomBar", () => ({ quickNoteInbox: () => "inbox" }));

import type { ConsoleData } from "../../features/console/types";
import { shareArrived, shareTaken, shareWaiting } from "../../features/shareIn/arrived";
import { ShareHost } from "../../features/shareIn/ShareHost";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const SHARE = "context://dataUrl=contextShareKey#text";
const OWN = { id: "w1", slug: "ada", kind: "personal", role: "owner" };
const TEAM = { id: "w2", slug: "boats", kind: "shared", role: "owner" };
const HERS = { id: "w3", slug: "bo", kind: "personal", role: "editor" };

let root: Root;
const world = { contexts: [HERS, TEAM, OWN], open: "w1" as string, files: "w1" as string, loading: false, canEdit: true, path: null as string | null, draft: "" };
const made: string[] = [];
const said: string[] = [];
const draw = () => act(async () => {
  root.render(createElement(ShareHost, {
    data: {
      loading: world.loading, contexts: world.contexts, selectedContextId: world.open,
      files: {
        contextId: world.files, canEdit: world.canEdit, editor: { path: world.path, status: "ready", draft: world.draft },
        createUntitled: (folder: string) => { made.push(folder); }, setDraft: (text: string) => { world.draft = text; }, say: (words: string) => { said.push(words); }, storeImage: async () => ({ target: "p.webp" }),
      },
    } as unknown as ConsoleData,
  }));
});

beforeEach(async () => {
  Object.assign(world, { contexts: [HERS, TEAM, OWN], open: "w1", files: "w1", loading: false, canEdit: true, path: "projects/plan.md", draft: "# Plan\n" });
  made.length = 0; said.length = 0; mockNavigate.mockClear(); mockTake.mockReset();
  mockTake.mockResolvedValue({ text: "Rope", link: null, files: [] });
  root = createRoot(document.createElement("div"));
  await draw();
});
afterEach(() => { act(() => root.unmount()); const left = shareWaiting(); if (left !== null) shareTaken(left); jest.useRealTimers(); });
const arrive = (url = SHARE) => act(async () => { shareArrived(url); });

describe("a share", () => {
  test("becomes one new note in the Inbox, and the note that was open is untouched", async () => {
    await arrive();
    expect(made).toEqual(["inbox"]);
    expect(world.draft).toBe("# Plan\n");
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
      await draw();
      await arrive();
      expect([made, mockTake.mock.calls.length, shareWaiting()]).toEqual([[], 0, SHARE]);
      expect(mockNavigate).toHaveBeenCalledWith("/console/ada");
    }
    // Arrived, but the files are still the last workspace's.
    Object.assign(world, { open: "w1" });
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
    expect(made).toHaveLength(2);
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
