/**
 * @jest-environment jsdom
 */

/**
 * Which route trash and restore take in the file actions (`useFileActions.ts`).
 *
 * The gateway, whether or not the live tree's socket is open; the Convex action
 * when the gateway says `not_object`, or cannot answer. A refusal
 * from the gateway is surfaced and never sent on to Convex.
 *
 * Sabotage: drop the `otherwise()` fallback in `entryMoves.ts` and the
 * "not_object" case fails; send archive straight to its action in
 * `useFileActions.ts`, or put the `objectServes` check back in `sendObjectOp`,
 * and the "archive" cases fail; rethrow Convex's own "not there" in
 * `entryMoves.ts` and the "nobody could ask" case fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const convexCalls: { name: string; args: unknown }[] = [];

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    return (args: never) => {
      convexCalls.push({ name, args });
      return actions[name]!(args);
    };
  };
  return {
    useAction: record,
    useMutation: record,
    useQuery: () => undefined,
    useQueries: () => ({}),
    useConvex: () => ({ query: async () => null }),
  };
});

const mockGrant = jest.fn(async (_args: unknown, _refresh?: unknown) => ({ accessToken: "tok-1", expiresAt: Date.now() + 600_000, scopes: [] }));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));

import { useFileActions, type FileActionsValues } from "../features/console/files/fileBrowser/useFileActions";
import { setObjectServes } from "../features/console/files/fileBrowser/objectServes";

const WS = "w1";
const TRASH_URL = "https://mcp.context.lc/files/trash";
const RESTORE_URL = "https://mcp.context.lc/files/restore";
const NOTE = "1-projects/offsite-plan.md";
const TRASH = `.context/trash/stamp/${NOTE}`;
const fn = (name: string) => `functions/files:${name}`;

const moved = jest.fn();
let values: FileActionsValues | null = null;
let fetchMock: jest.Mock<(url: string, init?: unknown) => Promise<unknown>>;
let fetchReplies: { status: number; body: unknown }[];

function Probe() {
  values = useFileActions({
    options: { workspaceId: WS, slug: null } as never,
    folderIcons: { moved } as never,
  });
  return null;
}

let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLElement | null = null;

beforeEach(() => {
  convexCalls.length = 0;
  moved.mockClear();
  mockGrant.mockClear();
  fetchReplies = [];
  fetchMock = jest.fn(async () => {
    const next = fetchReplies.shift()!;
    return { status: next.status, json: async () => next.body } as unknown;
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  actions[fn("trashEntry")] = async (args: never) => ({ kind: "moved", from: (args as { path: string }).path, to: TRASH, paths: [NOTE] });
  actions[fn("archiveEntry")] = async () => {
    // What Convex says of any note made since its copy of the tree stopped.
    throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
  };
  actions[fn("restoreTrashEntry")] = async (args: never) => ({ kind: "moved", from: (args as { from: string }).from, to: (args as { to: string }).to, paths: [NOTE] });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(createElement(Probe)));
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  setObjectServes(WS, false);
});

const named = (name: string) => convexCalls.filter((call) => call.name === fn(name)).map((call) => call.args);

describe("trash", () => {
  test("a workspace its object serves goes to the gateway, not Convex", async () => {
    setObjectServes(WS, true);
    fetchReplies = [{ status: 200, body: { kind: "moved", from: NOTE, to: TRASH, paths: [NOTE], etag: "e2" } }];
    const result = await values!.trashEntry({ workspaceId: WS as never, path: NOTE, expectedEtag: "e1" } as never);

    expect(result).toMatchObject({ kind: "moved", to: TRASH });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe(TRASH_URL);
    expect(named("trashEntry")).toEqual([]);
    expect(moved).toHaveBeenCalledWith(NOTE, TRASH);
  });

  test("409 not_object falls back to the Convex action", async () => {
    setObjectServes(WS, true);
    fetchReplies = [{ status: 409, body: { error: "not_object" } }];
    await values!.trashEntry({ workspaceId: WS as never, path: NOTE } as never);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(named("trashEntry")).toHaveLength(1);
  });

  test("503 mirror_pending surfaces as SYNCING and is not sent to Convex", async () => {
    setObjectServes(WS, true);
    fetchReplies = [{ status: 503, body: { error: "mirror_pending" } }];
    let thrown: unknown = null;
    try {
      await values!.trashEntry({ workspaceId: WS as never, path: NOTE } as never);
    } catch (error) {
      thrown = error;
    }
    expect((thrown as ConvexError<{ code: string }>).data.code).toBe("SYNCING");
    expect(named("trashEntry")).toEqual([]);
    expect(moved).not.toHaveBeenCalled();
  });

  test("a gateway refusal is thrown as the file action's error and never sent to Convex", async () => {
    setObjectServes(WS, true);
    fetchReplies = [{ status: 404, body: { error: "not_found" } }];
    let thrown: unknown = null;
    try {
      await values!.trashEntry({ workspaceId: WS as never, path: NOTE } as never);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ConvexError);
    expect((thrown as ConvexError<{ code: string }>).data.code).toBe("FILE_NOT_FOUND");
    expect(named("trashEntry")).toEqual([]);
    expect(moved).not.toHaveBeenCalled();
  });
});

describe("restore", () => {
  test("a served workspace restores through the gateway", async () => {
    setObjectServes(WS, true);
    fetchReplies = [{ status: 200, body: { kind: "moved", from: TRASH, to: NOTE, paths: [NOTE] } }];
    await values!.restoreTrashEntry({ workspaceId: WS as never, from: TRASH, to: NOTE } as never);

    expect(fetchMock.mock.calls[0]![0]).toBe(RESTORE_URL);
    expect(named("restoreTrashEntry")).toEqual([]);
    expect(moved).toHaveBeenCalledWith(TRASH, NOTE);
  });

  test("a network failure falls back to Convex", async () => {
    setObjectServes(WS, true);
    fetchMock.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    await values!.restoreTrashEntry({ workspaceId: WS as never, from: TRASH, to: NOTE } as never);

    expect(named("restoreTrashEntry")).toEqual([{ workspaceId: WS, from: TRASH, to: NOTE }]);
    expect(moved).toHaveBeenCalledWith(TRASH, NOTE);
  });
});

describe("archive", () => {
  const ARCHIVED = `4-archive/${NOTE}`;

  test("a note Convex has never heard of is archived by the gateway, its socket open or not", async () => {
    for (const open of [true, false]) {
      setObjectServes(WS, open);
      fetchReplies = [{ status: 200, body: { kind: "moved", from: NOTE, to: ARCHIVED, paths: [ARCHIVED] } }];
      const result = await values!.archiveEntry({ workspaceId: WS as never, path: NOTE, expectedEtag: "e1" } as never);
      expect(result).toMatchObject({ to: ARCHIVED });
      expect(moved).toHaveBeenCalledWith(NOTE, ARCHIVED);
    }
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as { body: string }).body)).toEqual({ from: NOTE, archive: true, expectedEtag: "e1" });
    expect(named("archiveEntry")).toEqual([]);
  });

  const failure = async () => {
    try {
      await values!.archiveEntry({ workspaceId: WS as never, path: NOTE } as never);
    } catch (error) {
      return (error as ConvexError<{ code: string }>).data.code;
    }
    return null;
  };

  test("where nobody could ask the object, Convex's \"not there\" is not believed", async () => {
    fetchReplies = [{ status: 502, body: null }];
    expect(await failure()).toBe("UNKNOWN");
    expect(moved).not.toHaveBeenCalled();
  });

  test("where the object left it to Convex, Convex's answer is the answer", async () => {
    fetchReplies = [{ status: 409, body: { error: "not_object" } }];
    expect(await failure()).toBe("FILE_NOT_FOUND");
  });
});

describe("rename", () => {
  test("one that asks the heading to follow goes to the gateway, with the ask", async () => {
    setObjectServes(WS, true);
    fetchReplies = [{ status: 200, body: { kind: "moved", from: NOTE, to: "1-projects/b.md", paths: ["1-projects/b.md"] } }];
    await values!.moveEntry({ workspaceId: WS as never, from: NOTE, to: "1-projects/b.md", followHeading: true } as never);

    expect(fetchMock.mock.calls[0]![0]).toBe("https://mcp.context.lc/files/move");
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as { body: string }).body)).toEqual({ from: NOTE, to: "1-projects/b.md", followHeading: true });
    expect(named("moveEntry")).toEqual([]);
  });
});

describe("opening one folder", () => {
  const args = { workspaceId: WS as never, path: "" };
  const page = { kind: "listing", path: "", entries: [], folderDefault: "private", manifestUsable: true, truncated: false };

  test("opens directly on Cloudflare before the live socket connects", async () => {
    fetchReplies = [{ status: 200, body: page }];
    expect(await values!.listFiles(args)).toEqual(page);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://mcp.context.lc/files/tree");
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1] as { body: string }).body)).toEqual({ folder: "" });
    expect(named("listFiles")).toEqual([]);
  });

  test("a revoked grant or busy object does not read through Convex", async () => {
    for (const status of [403, 503]) {
      fetchReplies = [{ status, body: {} }];
      await expect(values!.listFiles(args)).rejects.toBeInstanceOf(ConvexError);
    }
    expect(named("listFiles")).toEqual([]);
  });

  test("does not accept another folder's answer or a row below the requested level", async () => {
    for (const body of [{ ...page, path: "other" }, { ...page, entries: [{
      name: "secret.md", path: "other/secret.md", kind: "file", exception: false,
      readOnly: false, visibility: "team", inherited: "team",
    }] }]) {
      fetchReplies = [{ status: 200, body }];
      await expect(values!.listFiles(args)).rejects.toBeInstanceOf(ConvexError);
    }
    expect(named("listFiles")).toEqual([]);
  });

  test("only a legacy workspace or older gateway hands back the listing", async () => {
    actions[fn("listFiles")] = async () => page;
    fetchReplies = [{ status: 409, body: { error: "not_object" } }, { status: 400, body: { error: "invalid_request" } }];
    for (let i = 0; i < 2; i++) expect(await values!.listFiles(args)).toEqual(page);
    expect(named("listFiles")).toEqual([args, args]);
  });
});
