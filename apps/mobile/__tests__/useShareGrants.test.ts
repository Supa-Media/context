/**
 * @jest-environment jsdom
 *
 * The share dialog's list (`features/console/files/shareDialog/useShareGrants.ts`). Behind `files.share-cards-in-objects`
 * the list is one non-live ask of the workspace's object per path, asked again after each saved write; the live
 * `nodesAccess.shareList` query stays on until the object first answers, and comes back for the path whenever the flag
 * is off, the object does not serve, or the ask fails. Flag off is the live query alone, and the object is never asked.
 *
 * Sabotage (temporary local edits, reverted): `skipLive` forced false → "served answer replaces the live list" fails;
 * `asking` ignoring the flag → "flag off" fails; the `served` check dropped (a served:false answer used as a list) →
 * "served:false goes back to the live list" fails; `expectedRow` left out of the `setGrantees` call → "a save sends the
 * row's fingerprint" fails.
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

let seen: ShareGrants | undefined | "unset" = "unset";
const unmounts: (() => void)[] = [];

function Probe() {
  seen = useShareGrants(WS, PATH);
  return null;
}

function mount() {
  const container = document.createElement("div");
  const root = createRoot(container);
  const rerender = () => act(() => root.render(createElement(Probe)));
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

  test("flag on, served: the object's list replaces the live one, and the live query is then skipped", async () => {
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    mockAnswers.set(LIVE, list("live@example.test"));
    mockAskAnswers.set(ASK, { served: true, list: list("object@example.test") });
    mount();
    await settle();
    expect(emailsOf()).toEqual(["object@example.test"]);
    expect(asksOf(ASK)).toBe(1);
    expect(mockLiveArgs[mockLiveArgs.length - 1]).toBe("skip");
  });

  test("flag on, before the first answer: the live list shows", async () => {
    mockFlags = [SHARE_CARDS_FROM_OBJECTS_FLAG];
    mockAnswers.set(LIVE, list("live@example.test"));
    mockAskAnswers.set(ASK, "never");
    mount();
    await settle();
    expect(emailsOf()).toEqual(["live@example.test"]);
    expect(mockLiveArgs[mockLiveArgs.length - 1]).toEqual({ workspaceId: WS, path: PATH });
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
