/**
 * @jest-environment jsdom
 *
 * The share dialog's list (`features/console/files/shareDialog/useShareGrants.ts`): one ask of the workspace's object
 * per path, asked again after each saved write, and each write sent to the object through the gateway. Convex holds no
 * copy of either, so an object that can't be asked is a list that is unavailable, never an older one.
 *
 * Sabotage: keep an answer for another workspace, or write without `expectedRow`, and a case here fails.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

const mockAskAnswers = new Map<string, unknown>();
let mockAsks: string[] = [];
let mockSaveArgs: unknown[] = [];
let mockSaveAnswer: string | null = null;
let mockSaves = 0;

jest.mock("convex/react", () => {
  const { getFunctionName } = jest.requireActual<typeof import("convex/server")>("convex/server");
  return {
    useConvex: () => ({}),
    useAction: (reference: never) => {
      const name = getFunctionName(reference);
      return (args: unknown) => {
        mockAsks.push(name);
        const answer = mockAskAnswers.get(`${name}#${mockAsks.filter((n) => n === name).length}`) ?? mockAskAnswers.get(name);
        if (answer === "never") return new Promise(() => {});
        void args;
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      };
    },
  };
});

jest.mock("../features/console/files/useObjectMoves", () => {
  const shareList = (workspaceId: string, body: unknown) => {
    mockSaves += 1;
    mockSaveArgs.push({ workspaceId, ...(body as object) });
    return Promise.resolve(mockSaveAnswer);
  };
  return { useObjectMoves: () => ({ shareList }) };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { LiveShareDialog } from "../features/console/files/shareDialog/LiveShareDialog";
import { useShareGrants, type ShareGrants } from "../features/console/files/shareDialog/useShareGrants";

const ASK = "functions/nodesAccessObjects:shareListNow";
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
  mockAskAnswers.clear();
  mockAsks = [];
  mockSaveArgs = [];
  mockSaveAnswer = null;
  mockSaves = 0;
  seen = "unset";
});

describe("the share dialog's list", () => {
  test("the object is asked once for the path", async () => {
    mockAskAnswers.set(ASK, { served: true, list: list("object@example.test") });
    const rerender = mount();
    expect(seen).toBeUndefined();
    await settle();
    rerender();
    await settle();
    expect(emailsOf()).toEqual(["object@example.test"]);
    expect(asksOf(ASK)).toBe(1);
  });

  test("a delayed answer for a different workspace cannot replace an owner denial", async () => {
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
  });

  test("a denial, an object that can't answer and an ask that fails are all unavailable", async () => {
    for (const answer of [{ served: true, list: null }, { served: false, list: null }, new Error("down")]) {
      mockAskAnswers.set(ASK, answer);
      mount();
      await settle();
      expect(seen).toBeNull();
    }
  });

  test("a slow object is unavailable after the wait, and a late answer still shows", async () => {
    jest.useFakeTimers();
    let resolve!: (value: unknown) => void;
    mockAskAnswers.set(ASK, new Promise(done => { resolve = done; }));
    mount();
    await settle();
    expect(seen).toBeUndefined();
    act(() => { jest.advanceTimersByTime(4000); });
    expect(seen).toBeNull();
    resolve({ served: true, list: list("late@example.test") });
    await settle();
    expect(emailsOf()).toEqual(["late@example.test"]);
  });

  test("a saved write asks the object again", async () => {
    mockAskAnswers.set(ASK, { served: true, list: list("object@example.test", 1) });
    mount();
    await settle();
    mockAskAnswers.set(ASK, { served: true, list: list("object@example.test", 2) });
    let result: string | null | undefined;
    await act(async () => {
      result = await (seen as ShareGrants).save({ base: "private", grantees: [] }, 1);
    });
    await settle();
    expect(result).toBeNull();
    expect(asksOf(ASK)).toBe(2);
    expect((seen as ShareGrants).list.version).toBe(2);
  });

  test("a save names the row it read, its kind and the whole list, and never the control plane's version", async () => {
    mockAskAnswers.set(ASK, { served: true, list: { ...list("object@example.test", 3), kind: "folder" } });
    mount();
    await settle();
    await act(async () => {
      await (seen as ShareGrants).save({ base: "private", grantees: [] }, 3, "r1:00000000000000aa");
    });
    expect(mockSaveArgs).toEqual([{ workspaceId: WS, path: PATH, kind: "folder", base: "private", grantees: [], expectedRow: "r1:00000000000000aa" }]);
  });

  test("a refused write says why; a conflict shows the list there now without closing the one on screen", async () => {
    mockAskAnswers.set(ASK, { served: true, list: list("object@example.test") });
    mount();
    await settle();
    const save = async () => {
      let said: string | null = null;
      await act(async () => {
        said = await (seen as ShareGrants).save({ base: "private", grantees: [] }, 1);
      });
      return said;
    };
    mockSaveAnswer = "GRANTEE_NOT_FOUND";
    expect(await save()).toContain("Nobody goes by that name");
    expect(asksOf(ASK)).toBe(1);
    mockSaveAnswer = "CONFLICT";
    mockAskAnswers.set(ASK, { served: true, list: list("theirs@example.test") });
    expect(await save()).toContain("changed somewhere else");
    expect(emailsOf()).toEqual(["theirs@example.test"]);
    expect(asksOf(ASK)).toBe(2);
  });
});

test("an owner cannot mint a legacy share before a list, during refresh or after refusal", async () => {
  mockAskAnswers.set(ASK, "never");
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
  expect(mockSaves).toBe(1);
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
