/**
 * @jest-environment jsdom
 *
 * @shared's titles from the workspace objects (`features/console/shared/useSharedWithMe.ts`): the rows wait for the
 * objects' titles, show them over the list's own, and keep the list's own when the ask fails or is slow. Behind the
 * `shares.shared-with-me-in-objects` flag, the rows come from one non-live ask per change of the person's object's
 * `shared_to_me` rows, and fall back to the live query whenever that path is not served.
 *
 * Sabotage (temporary local edits, reverted): `withFoundGrants` keeping every listed grant → "the object's row replaces" fails; `keys` null for an empty list → "what the objects hold is added" fails. `the grant filter` returning `items` → "a grant the object judging its workspace refuses" fails. `withObjectTitles` returning `items` unchanged → "the object's title is
 * shown over the list's own" fails. `signal` ignoring the flag (`on` forced true) → "flag off" fails.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

const mockAnswers = new Map<string, unknown>();
const mockOneShotAnswers = new Map<string, unknown>();
let mockAsks = 0;
let mockOneShots = 0;
let mockLiveArgs: unknown[] = [];
let mockFlags: string[] = [];
let mockObject: { pending?: boolean; served: boolean; rows: unknown } = { served: false, rows: undefined };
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
    // As convex/react's own `useQueries`: a failed query is an Error in the results, never a throw.
    useQueries: (spec: Record<string, { query: never; args: unknown }>) => {
      const out: Record<string, unknown> = {};
      for (const [key, { query, args }] of Object.entries(spec)) {
        if (getFunctionName(query) === LIST) mockLiveArgs.push(args);
        out[key] = mockAnswers.get(getFunctionName(query));
      }
      return out;
    },
    useConvex: () => mockClient,
    useAction: (reference: never) => {
      const name = getFunctionName(reference);
      return (args: { list?: boolean }) => {
        if (args.list) {
          if (name !== TITLES) throw new Error("Unexpected list action");
          mockOneShots += 1;
          const rows = mockOneShotAnswers.get(LIST);
          return rows instanceof Error ? Promise.reject(rows) : Promise.resolve({ items: rows });
        }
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
    return { ...mockObject, run: async () => undefined };
  },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { personalWorkspaceId, SHARED_FROM_OBJECTS_FLAG, TITLE_WAIT_MS, useSharedWithMe, type SharedList } from "../features/console/shared/useSharedWithMe";
import { RETRY_GAP_MS } from "../features/console/shared/sharedRetry";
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

const grant = (noteId: string, title: string): SharedItem =>
  ({
    kind: "grant",
    workspaceId: "ws_b",
    slug: "bo",
    displayName: "Bo",
    workspaceKind: "shared",
    noteId,
    entryPath: `${noteId}.md`,
    itemKind: "file",
    sharedBy: null,
    sharedByHandle: null,
    sharedByName: null,
    title,
    createdAt: 1,
  }) as SharedItem;

let mockLast: SharedList | null = null;
let seen: SharedItem[] | undefined | "unset" = "unset";
const unmounts: (() => void)[] = [];

function Probe() {
  const list = useSharedWithMe();
  seen = list.items;
  mockLast = list;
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
  test("a grant the object judging its workspace refuses is left out; shares and other grants stay", async () => {
    mockAnswers.set(LIST, [share("plan.md", "Plan"), grant("kept", "Kept"), grant("taken", "Taken")]);
    mockAnswers.set(TITLES, { titles: [], allowed: [{ workspaceId: "ws_b", noteId: "kept" }], hidden: [{ workspaceId: "ws_b", noteId: "taken" }] });
    mount();
    await settle();
    expect(titlesOf()).toEqual(["Plan", "Kept"]);
  });

  test.each([new Error("offline"), "never", [], { titles: [], hidden: [], allowed: [] }])(
    "unchecked grants stay out of the list and badge on fallback %#", async (reply) => {
      jest.useFakeTimers();
      mockAnswers.set(LIST, [share("plan.md", "Plan"), grant("taken", "Taken")]);
      mockAnswers.set(TITLES, reply);
      mount();
      await settle();
      act(() => jest.advanceTimersByTime(TITLE_WAIT_MS));
      expect(titlesOf()).toEqual(["Plan"]);
      expect(mockLast?.listed).toEqual(seen);
    },
  );

  test("the object's title is shown over the list's own, and the rows wait for it", async () => {
    mockAnswers.set(LIST, [share("plan.md", null), share("old.md", "Old")]);
    mockAnswers.set(TITLES, [{ workspaceId: "ws_a", entryPath: "plan.md", title: "Launch week plan" }]);
    mount();
    expect(seen).toBeUndefined();
    await settle();
    expect(titlesOf()).toEqual(["Launch week plan", "Old"]);
    expect(mockAsks).toBe(1);
  });

  test("an empty list shows as empty at once, and what the objects hold is added when it comes", async () => {
    mockAnswers.set(LIST, []);
    mockAnswers.set(TITLES, { titles: [], hidden: [], allowed: [], found: [grant("new", "Trip budget")] });
    mount();
    expect(seen).toEqual([]);
    await settle();
    expect(titlesOf()).toEqual(["Trip budget"]);
    expect(mockLast?.listed).toEqual(seen);
    expect(mockAsks).toBe(1);
  });

  test("an empty list stays empty when the ask fails", async () => {
    mockAnswers.set(LIST, []);
    mockAnswers.set(TITLES, new Error("down"));
    mount();
    await settle();
    expect(seen).toEqual([]);
  });

  test("the object's row replaces the list's own copy of a grant, sorts by its date, and never replaces a share", async () => {
    mockAnswers.set(LIST, [share("plan.md", "Plan"), grant("moved", "Old name"), grant("kept", "Kept")]);
    mockAnswers.set(TITLES, {
      titles: [], hidden: [], allowed: [{ workspaceId: "ws_b", noteId: "moved" }, { workspaceId: "ws_b", noteId: "kept" }],
      found: [{ ...grant("moved", "New name"), entryPath: "elsewhere.md", createdAt: 9 }],
    });
    mount();
    await settle();
    expect(titlesOf()).toEqual(["New name", "Plan", "Kept"]);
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

describe("a list the server could not answer", () => {
  test("is a value, not a throw: no rows, `failed`, and nothing above it is unmounted", async () => {
    mockAnswers.set(LIST, new Error("[CONVEX Q(functions/shares:listSharedWithMe)] [Request ID: x] Server Error"));
    mockAnswers.set(TITLES, []);
    mount();
    await settle();
    expect(mockLast?.failed).toBe(true);
    expect(seen).toBeUndefined();
  });

  test("Try again lets go of the failed answer, then asks afresh", async () => {
    jest.useFakeTimers();
    mockAnswers.set(LIST, new Error("Server Error"));
    mockAnswers.set(TITLES, []);
    mount();
    await settle();
    const asked = mockLiveArgs.length;
    act(() => mockLast?.retry());
    expect(mockLast?.failed).toBe(false);
    expect(mockLiveArgs.length).toBe(asked);
    mockAnswers.set(LIST, [share("plan.md", "Plan")]);
    await act(async () => {
      jest.advanceTimersByTime(RETRY_GAP_MS);
      await Promise.resolve();
    });
    await settle();
    expect(titlesOf()).toEqual(["Plan"]);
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

  test("workspace discovery and socket startup do not open the live list", async () => {
    arrange();
    mockAnswers.delete(WORKSPACES);
    mockObject = { pending: false, served: false, rows: undefined };
    const render = mount();
    await settle();
    expect(mockLiveArgs).toEqual([]);
    mockAnswers.set(WORKSPACES, [ME]);
    mockObject.pending = true;
    render();
    await settle();
    expect(mockLiveArgs).toEqual([]);
    mockObject = { served: true, rows: ["r1"] };
    render();
    await settle();
    expect(titlesOf()).toEqual(["Shot"]);
    expect(mockLiveArgs).toEqual([]);
  });

  test("a stuck workspace lookup falls back and a late object takes over", async () => {
    jest.useFakeTimers();
    arrange();
    mockAnswers.delete(WORKSPACES);
    const render = mount();
    expect(mockLiveArgs).toEqual([]);
    act(() => { jest.advanceTimersByTime(2000); });
    await settle();
    expect(titlesOf()).toEqual(["Live"]);
    mockAnswers.set(WORKSPACES, [ME]);
    render();
    await settle();
    expect(titlesOf()).toEqual(["Shot"]);
  });

  test("flag on and served: rows come from the one-shot query, and the live list is then skipped", async () => {
    arrange();
    const rerender = mount();
    await settle();
    expect(titlesOf()).toEqual(["Shot"]);
    expect(mockOneShots).toBe(1);
    expect(mockLiveArgs).toEqual([]);
    expect(mockAsks).toBe(0);
    const asked = mockLiveArgs.length;
    rerender();
    expect(mockLiveArgs.length).toBe(asked);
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

  test("an identical signal in a different personal workspace cannot reuse the previous result", async () => {
    arrange();
    const rerender = mount();
    await settle();
    expect(titlesOf()).toEqual(["Shot"]);
    mockAnswers.set(WORKSPACES, [{ ...ME, workspaceId: "another" }]);
    mockOneShotAnswers.set(LIST, []);
    rerender();
    expect(seen).toBeUndefined();
    await settle();
    expect(seen).toEqual([]);
    expect(mockOneShots).toBe(2);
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
