/**
 * @jest-environment jsdom
 *
 * The share dialog's list (`features/console/files/shareDialog/useShareGrants.ts`). Behind `files.share-cards-in-objects`
 * the list is one non-live ask of the workspace's object per path, asked again after each saved write; the live
 * `nodesAccess.shareList` query runs only with the flag off, after an unavailable object or after a timeout. Flag off is the live query alone, and the object is never asked.
 *
 * Regression checks: starting a parallel query fails the served and denial cases.
 * A late refusal must win even after a timeout opened the fallback.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

const mockAnswers = new Map<string, unknown>();
const mockAskAnswers = new Map<string, unknown>();
let mockAsks: string[] = [];
let mockLiveArgs: unknown[] = [];
let mockFlags: string[] = [];
let mockSaveArgs: unknown[] = [];

jest.mock("convex/react", () => {
  const { getFunctionName } = jest.requireActual<typeof import("convex/server")>("convex/server");
  return {
    useConvex: () => ({}),
    useQuery: (reference: never, args: unknown) => {
      const name = getFunctionName(reference);
      if (name === LIVE) mockLiveArgs.push(args);
      if (args === "skip") return undefined;
      return mockAnswers.get(name);
    },
    useAction: (reference: never) => {
      const name = getFunctionName(reference);
      return (args: unknown) => {
        mockAsks.push(name);
        if (name === SAVE) {
          mockSaveArgs.push(args);
          return Promise.resolve(mockAnswers.get(name));
        }
        const answer = mockAskAnswers.get(`${name}#${mockAsks.filter((n) => n === name).length}`) ?? mockAskAnswers.get(name);
        if (answer === "never") return new Promise(() => {});
        void args;
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      };
    },
  };
});

jest.mock("../features/flags/useFlag", () => ({ useFlag: (id: string) => mockFlags.includes(id) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { LiveShareDialog } from "../features/console/files/shareDialog/LiveShareDialog";
import { SHARE_CARDS_FROM_OBJECTS_FLAG, useShareGrants, type ShareGrants } from "../features/console/files/shareDialog/useShareGrants";

const LIVE = "functions/nodesAccess:shareList";
const ASK = "functions/nodesAccessObjects:shareListNow";
const SAVE = "functions/nodesAccessFirst:setGrantees";
const WS = "ws_acme";
const PATH = "1-projects/plan.md";

const list = (email: string, version = 1) => ({
  version,
  kind: "file",
  base: "private",
  tier: "private",
  from: null,
  grantees: [{ kind: "email", email, role: "view" }],
  domains: [],
});

let seen: ShareGrants | null | undefined | "unset" = "unset";
const unmounts: (() => void)[] = [];

function Probe({ workspaceId }: { workspaceId: string }) {
  seen = useShareGrants(workspaceId, PATH);
  return null;
}

function mount() {
  const container = document.createElement("div");
  const root = createRoot(container);
  const rerender = (workspaceId = WS) => act(() => root.render(createElement(Probe, { workspaceId })));
  rerender();
  unmounts.push(() => act(() => root.unmount()));
  return rerender;
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

const emailsOf = () => ((seen as ShareGrants).list.grantees as unknown as { email: string }[]).map((entry) => entry.email);
const asksOf = (name: string) => mockAsks.filter((n) => n === name).length;

afterEach(() => {
  while (unmounts.length > 0) unmounts.pop()!();
  jest.useRealTimers();
  mockAnswers.clear();
  mockAskAnswers.clear();
  mockAsks = [];
  mockLiveArgs = [];
  mockFlags = [];
  mockSaveArgs = [];
  seen = "unset";
});

describe("the share dialog's list", () => {
  test("flag off: the live query alone, with the path, and the object is never asked", async () => {
    mockAnswers.set(LIVE, list("live@example.test"));
    mockAskAnswers.set(ASK, { served: true, list: list("ask@example.test") });
    mount();
    await settle();
    expect(emailsOf()).toEqual(["live@example.test"]);
    expect(asksOf(ASK)).toBe(0);
    expect(mockLiveArgs.every((args) => JSON.stringify(args) === JSON.stringify({ workspaceId: WS, path: PATH }))).toBe(true);
  });

  test("flag on, served: the object alone answers without ever subscribing to the live query", async () => {
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    mockAnswers.set(LIVE, list("live@example.test"));
    mockAskAnswers.set(ASK, { served: true, list: list("object@example.test") });
    mount();
    await settle();
    expect(emailsOf()).toEqual(["object@example.test"]);
    expect(asksOf(ASK)).toBe(1);
    expect(mockLiveArgs.every(args => args === "skip")).toBe(true);
  });

  test("a delayed answer for a different workspace cannot replace an owner denial", async () => {
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    let resolve!: (value: unknown) => void;
    mockAskAnswers.set(ASK + "#1", new Promise(done => { resolve = done; }));
    mockAskAnswers.set(ASK + "#2", { served: true, list: null });
    const rerender = mount();
    rerender("another-workspace");
    await settle();
    resolve({ served: true, list: list("owner@example.test") });
    await settle();
    expect(asksOf(ASK)).toBe(2);
    expect(seen).toBeNull();
    expect(mockLiveArgs.every(args => args === "skip")).toBe(true);
  });

  test("a served denial never opens a live fallback", async () => {
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    mockAnswers.set(LIVE, list("stale@example.test"));
    mockAskAnswers.set(ASK, { served: true, list: null });
    mount();
    await settle();
    expect(seen).toBeNull();
    expect(mockLiveArgs.every(args => args === "skip")).toBe(true);
  });

  test("flag on, before the first answer: only a timeout opens the fallback", async () => {
    jest.useFakeTimers();
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    mockAnswers.set(LIVE, list("live@example.test"));
    let resolve!: (value: unknown) => void;
    mockAskAnswers.set(ASK, new Promise(done => { resolve = done; }));
    mount();
    await settle();
    expect(seen).toBeUndefined();
    expect(mockLiveArgs.every(args => args === "skip")).toBe(true);
    act(() => { jest.advanceTimersByTime(4000); });
    expect(emailsOf()).toEqual(["live@example.test"]);
    expect(mockLiveArgs[mockLiveArgs.length - 1]).toEqual({ workspaceId: WS, path: PATH });
    resolve({ served: true, list: null });
    await settle();
    expect(seen).toBeNull();
    expect(mockLiveArgs[mockLiveArgs.length - 1]).toBe("skip");
  });

  test("flag on, the object does not serve: the live list comes back, and the ask is not repeated", async () => {
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    mockAnswers.set(LIVE, list("live@example.test"));
    mockAskAnswers.set(ASK, { served: false, list: null });
    const rerender = mount();
    await settle();
    rerender();
    await settle();
    expect(emailsOf()).toEqual(["live@example.test"]);
    expect(asksOf(ASK)).toBe(1);
    expect(mockLiveArgs[mockLiveArgs.length - 1]).toEqual({ workspaceId: WS, path: PATH });
  });

  test("flag on, the ask rejects: the live list comes back", async () => {
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    mockAnswers.set(LIVE, list("live@example.test"));
    mockAskAnswers.set(ASK, new Error("down"));
    mount();
    await settle();
    expect(emailsOf()).toEqual(["live@example.test"]);
    expect(mockLiveArgs[mockLiveArgs.length - 1]).toEqual({ workspaceId: WS, path: PATH });
  });

  test("flag on: a saved write asks the object again for the new version", async () => {
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    mockAnswers.set(LIVE, list("live@example.test"));
    mockAnswers.set(SAVE, { ok: true, version: 2 });
    mockAskAnswers.set(ASK, { served: true, list: list("object@example.test", 1) });
    mount();
    await settle();
    expect(asksOf(ASK)).toBe(1);

    mockAskAnswers.set(ASK, { served: true, list: list("object@example.test", 2) });
    let result: string | null | undefined;
    await act(async () => {
      result = await (seen as ShareGrants).save({ base: "private", grantees: [] }, 1);
    });
    await settle();
    expect(result).toBeNull();
    expect(asksOf(ASK)).toBe(2);
    expect((seen as ShareGrants).list.version).toBe(2);
    expect(mockLiveArgs.every(args => args === "skip")).toBe(true);
  });

  test("a save sends the row's fingerprint as expectedRow, and none when the list had none", async () => {
    mockAnswers.set(LIVE, { ...list("live@example.test", 3), row: "r1:00000000000000aa" });
    mockAnswers.set(SAVE, { ok: true, version: 4 });
    mount();
    await act(async () => {
      await (seen as ShareGrants).save({ base: "private", grantees: [] }, 3, "r1:00000000000000aa");
    });
    expect(mockSaveArgs[0]).toEqual({ workspaceId: WS, path: PATH, base: "private", grantees: [], expectedVersion: 3, expectedRow: "r1:00000000000000aa" });
    await act(async () => {
      await (seen as ShareGrants).save({ base: "private", grantees: [] }, 3);
    });
    expect(mockSaveArgs[1]).toEqual({ workspaceId: WS, path: PATH, base: "private", grantees: [], expectedVersion: 3 });
  });

  test("flag on: a refused write asks nothing more", async () => {
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    mockAnswers.set(LIVE, list("live@example.test"));
    mockAnswers.set(SAVE, { ok: false, code: "CONFLICT" });
    mockAskAnswers.set(ASK, { served: true, list: list("object@example.test") });
    mount();
    await settle();
    await act(async () => {
      await (seen as ShareGrants).save({ base: "private", grantees: [] }, 1);
    });
    expect(asksOf(ASK)).toBe(1);
  });
});

test("an owner cannot mint a legacy share before a list, during refresh or after refusal", async () => {
  mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
  mockAskAnswers.set(ASK, "never");
  mockAnswers.set(SAVE, { ok: true, version: 2 });
  const onShare = jest.fn();
  const root = createRoot(document.createElement("div"));
  unmounts.push(() => act(() => root.unmount()));
  const render = (viewerIsOwner: boolean, path: string) => act(() => root.render(createElement(LiveShareDialog, {
    workspaceId: WS, path, shares: [], origin: "https://example.invalid", onShare,
    onCopyLink: async () => ({ ok: true, message: null }), onRevoke: () => {}, onSetPreviewTitle: () => {}, onClose: () => {},
    context: { slug: "acme", kind: "shared", viewerIsOwner },
    access: { visibility: "private", exception: true, members: [
      { userId: "u2", role: "member", name: "Marcus", email: "marcus@example.test", isMe: false },
    ] },
  })));
  const field = () => document.querySelector<HTMLInputElement>('[aria-label="Share with"]');
  const press = (id: string) => act(() => {
    const target = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    for (const type of ["mousedown", "mouseup", "click"]) target.dispatchEvent(new MouseEvent(type, { bubbles: true }));
  });
  render(true, PATH);
  expect(field()).toBeNull();
  expect(document.body.textContent).not.toContain("General access");
  expect(document.body.textContent).not.toContain("Copy link");
  mockAskAnswers.set(ASK + "#2", { served: true, list: list("pat@example.test") });
  render(true, "second.md");
  await settle();
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field(), "marc");
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  press("share-suggest-u2");
  press("share-submit");
  await settle();
  expect(asksOf(SAVE)).toBe(1);
  expect(asksOf(ASK)).toBe(3);
  expect(field()).toBeNull();
  expect(document.body.textContent).not.toContain("General access");
  expect(document.body.textContent).not.toContain("Copy link");
  mockAskAnswers.set(ASK, { served: true, list: null });
  render(true, "third.md");
  await settle();
  expect(field()).toBeNull();
  expect(document.body.textContent).not.toContain("General access");
  expect(document.body.textContent).not.toContain("Copy link");
  expect(onShare).not.toHaveBeenCalled();
  render(false, "third.md");
  expect(field()).not.toBeNull();
});
