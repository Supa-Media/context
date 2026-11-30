/**
 * @jest-environment jsdom
 *
 * @shared's titles from the workspace objects (`features/console/shared/useSharedWithMe.ts`): the rows wait for the
 * objects' titles, show them over the list's own, and keep the list's own when the ask fails or is slow. Behind the
 * `shares.shared-with-me-in-objects` flag, the rows come from one non-live ask per change of the person's object's
 * `shared_to_me` rows, and fall back to the live query whenever that path is not served.
 *
 * Sabotage (temporary local edits, reverted): `withObjectTitles` returning `items` unchanged → "the object's title is
 * shown over the list's own" fails. `signal` ignoring the flag (`on` forced true) → "flag off" fails.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

const mockAnswers = new Map<string, unknown>();
const mockOneShotAnswers = new Map<string, unknown>();
let mockAsks = 0;
let mockOneShots = 0;
let mockLiveArgs: unknown[] = [];
let mockFlags: string[] = [];
let mockObject: { served: boolean; rows: unknown } = { served: false, rows: undefined };
let mockObjectIds: unknown[] = [];

const mockClient = {
  query: (reference: never) => {
    mockOneShots += 1;
    const answer = mockOneShotAnswers.get(getName(reference));
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  },
};

function getName(reference: never): string {
  return jest.requireActual<typeof import("convex/server")>("convex/server").getFunctionName(reference);
}

jest.mock("convex/react", () => {
  const { getFunctionName } = jest.requireActual<typeof import("convex/server")>("convex/server");
  return {
    useQuery: (reference: never, args: unknown) => {
      const name = getFunctionName(reference);
      if (name === LIST) mockLiveArgs.push(args);
      if (args === "skip") return undefined;
      return mockAnswers.get(name);
    },
    useConvex: () => mockClient,
    useAction: (reference: never) => {
      const name = getFunctionName(reference);
      return () => {
        mockAsks += 1;
        const answer = mockAnswers.get(name);
        if (answer === "never") return new Promise(() => {});
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      };
    },
  };
});

jest.mock("../features/flags/useFlag", () => ({ useFlag: (id: string) => mockFlags.includes(id) }));
jest.mock("../features/access/useObjectAccess", () => ({
  useObjectAccess: (_side: string, id: unknown) => {
    mockObjectIds.push(id);
    return { served: mockObject.served, rows: mockObject.rows, run: async () => undefined };
  },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { personalWorkspaceId, SHARED_FROM_OBJECTS_FLAG, TITLE_WAIT_MS, useSharedWithMe } from "../features/console/shared/useSharedWithMe";
import { withObjectTitles, type SharedItem } from "../features/console/shared/sharedInbox";

const { FLAGS, flagProblems, todayOf } = require("../../../packages/shared/src/flags.cjs") as typeof import("../../../packages/shared/src/flags.cjs");

const LIST = "functions/shares:listSharedWithMe";
const TITLES = "functions/sharedTitles:now";
const WORKSPACES = "functions/workspaces:listMyWorkspaces";
const ME = { workspaceId: "ws_me", kind: "personal", role: "owner" };

const share = (entryPath: string, title: string | null): SharedItem => ({
  kind: "share",
  token: `t-${entryPath}`,
  workspaceId: "ws_a",
  slug: "ana",
  displayName: "Ana",
  workspaceKind: "personal",
  entryPath,
  sharedBy: "u_ana",
  sharedByHandle: "ana",
  sharedByName: "Ana",
  title,
  createdAt: 1,
});

let seen: SharedItem[] | undefined | "unset" = "unset";
const unmounts: (() => void)[] = [];

function Probe() {
  seen = useSharedWithMe();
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
  });
}

const titlesOf = () => (seen as SharedItem[]).map((item) => item.title);

afterEach(() => {
  while (unmounts.length > 0) unmounts.pop()!();
  mockAnswers.clear();
  mockOneShotAnswers.clear();
  mockAsks = 0;
  mockOneShots = 0;
  mockLiveArgs = [];
  mockFlags = [];
  mockObject = { served: false, rows: undefined };
  mockObjectIds = [];
  seen = "unset";
  jest.useRealTimers();
});

describe("@shared's titles from the workspace objects", () => {
  test("the object's title is shown over the list's own, and the rows wait for it", async () => {
    mockAnswers.set(LIST, [share("plan.md", null), share("old.md", "Old")]);
    mockAnswers.set(TITLES, [{ workspaceId: "ws_a", entryPath: "plan.md", title: "Launch week plan" }]);
    mount();
    expect(seen).toBeUndefined();
    await settle();
    expect(titlesOf()).toEqual(["Launch week plan", "Old"]);
    expect(mockAsks).toBe(1);
  });

  test("a failed ask keeps the list's own titles", async () => {
    mockAnswers.set(LIST, [share("plan.md", "Plan")]);
    mockAnswers.set(TITLES, new Error("down"));
    mount();
    await settle();
    expect(titlesOf()).toEqual(["Plan"]);
  });

  test("a slow ask does not hold the list past the wait", async () => {
    jest.useFakeTimers();
    mockAnswers.set(LIST, [share("plan.md", "Plan")]);
    mockAnswers.set(TITLES, "never");
    mount();
    expect(seen).toBeUndefined();
    act(() => jest.advanceTimersByTime(TITLE_WAIT_MS));
    expect(titlesOf()).toEqual(["Plan"]);
  });

  test("titles match a row by its workspace and path, never by path alone", () => {
    const other = { ...share("plan.md", "Theirs"), workspaceId: "ws_b" };
    const merged = withObjectTitles([share("plan.md", null), other], [{ workspaceId: "ws_a", entryPath: "plan.md", title: "Ours" }]);
    expect(merged.map((item) => item.title)).toEqual(["Ours", "Theirs"]);
  });
});

describe("Shared with me from the person's object (flag)", () => {
  /** Flag on, the person's object serving `shared_to_me`, the live list and its one-shot answer set. */
  function arrange(rows: unknown = ["r1"]) {
    mockFlags = [SHARED_FROM_OBJECTS_FLAG];
    mockAnswers.set(WORKSPACES, [ME]);
    mockAnswers.set(TITLES, []);
    mockAnswers.set(LIST, [share("live.md", "Live")]);
    mockOneShotAnswers.set(LIST, [share("shot.md", "Shot")]);
    mockObject = { served: true, rows };
  }

  test("flag off: the live query is asked with {}, no one-shot, and the object is never given an id", async () => {
    mockAnswers.set(LIST, [share("plan.md", "Plan")]);
    mockAnswers.set(TITLES, []);
    mockObject = { served: true, rows: ["r1"] };
    mockAnswers.set(WORKSPACES, [ME]);
    mount();
    await settle();
    expect(titlesOf()).toEqual(["Plan"]);
    expect(mockLiveArgs.every((args) => JSON.stringify(args) === "{}")).toBe(true);
    expect(mockOneShots).toBe(0);
    expect(mockObjectIds.every((id) => id === null)).toBe(true);
  });

  test("flag on and served: rows come from the one-shot query, and the live list is then skipped", async () => {
    arrange();
    mount();
    await settle();
    expect(titlesOf()).toEqual(["Shot"]);
    expect(mockOneShots).toBe(1);
    expect(mockLiveArgs[mockLiveArgs.length - 1]).toBe("skip");
    expect(mockObjectIds).toContain("ws_me");
  });

  test("a change to the object's rows asks once more; the same rows ask nothing", async () => {
    arrange(["r1"]);
    const rerender = mount();
    await settle();
    expect(mockOneShots).toBe(1);

    mockObject = { served: true, rows: ["r2"] };
    rerender();
    await settle();
    expect(mockOneShots).toBe(2);

    mockObject = { served: true, rows: ["r2"] };
    rerender();
    await settle();
    expect(mockOneShots).toBe(2);
    expect(titlesOf()).toEqual(["Shot"]);
  });

  test("flag on but the object does not serve the topic: live query, no one-shot", async () => {
    arrange();
    mockObject = { served: false, rows: undefined };
    mount();
    await settle();
    expect(titlesOf()).toEqual(["Live"]);
    expect(mockOneShots).toBe(0);
    expect(mockLiveArgs[mockLiveArgs.length - 1]).toEqual({});
  });

  test("flag on, served, and the one-shot rejects: falls back to the live rows", async () => {
    arrange();
    mockOneShotAnswers.set(LIST, new Error("down"));
    const rerender = mount();
    await settle();
    rerender();
    await settle();
    expect(mockOneShots).toBe(1);
    expect(titlesOf()).toEqual(["Live"]);
    expect(mockLiveArgs[mockLiveArgs.length - 1]).toEqual({});
  });

  test("flag on, served, but no personal workspace: live query, and the object is given null", async () => {
    arrange();
    mockAnswers.set(WORKSPACES, [{ workspaceId: "ws_x", kind: "shared", role: "owner" }]);
    mount();
    await settle();
    expect(titlesOf()).toEqual(["Live"]);
    expect(mockOneShots).toBe(0);
    expect(mockObjectIds.every((id) => id === null)).toBe(true);
  });

  test("personalWorkspaceId picks the single personal owner, and is null otherwise", () => {
    expect(personalWorkspaceId([{ workspaceId: "ws_s", kind: "shared", role: "owner" }, ME])).toBe("ws_me");
    expect(personalWorkspaceId([])).toBeNull();
    expect(personalWorkspaceId(undefined)).toBeNull();
    expect(personalWorkspaceId([{ workspaceId: "ws_m", kind: "personal", role: "member" }])).toBeNull();
    expect(personalWorkspaceId([ME, { workspaceId: "ws_2", kind: "personal", role: "owner" }])).toBeNull();
  });

  test("the flag is registered, well formed, and named as the hook checks it", () => {
    expect(SHARED_FROM_OBJECTS_FLAG).toBe("shares.shared-with-me-in-objects");
    expect(FLAGS[SHARED_FROM_OBJECTS_FLAG]).toBeDefined();
    expect(flagProblems({ [SHARED_FROM_OBJECTS_FLAG]: FLAGS[SHARED_FROM_OBJECTS_FLAG] }, todayOf()).filter((p) => p.includes(SHARED_FROM_OBJECTS_FLAG))).toEqual([]);
  });
});
