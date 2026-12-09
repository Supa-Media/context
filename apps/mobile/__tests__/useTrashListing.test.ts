/**
 * @jest-environment jsdom
 */

/**
 * Which source the Trash page lists from (`features/console/trash/useTrashListing.ts`), for everyone since
 * 2026-12-09 (`files.app-trash-list-in-objects` launched and is gone): the gateway's answer is the list and Convex is
 * skipped; a fallback answer switches that workspace to Convex from then on; a refusal shows no list and never
 * reaches Convex.
 *
 * Guards: "gateway used" fails if the Convex query is not skipped (or if the hook still waits on a flag: the test
 * holds none); "403 is refused" fails if a refusal reaches Convex.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const convexArgs: unknown[] = [];

jest.mock("convex/react", () => {
  const { getFunctionName: name } = jest.requireActual<typeof import("convex/server")>("convex/server");
  return {
    useQuery: (reference: never, args: unknown) => {
      if (name(reference) === "functions/trash:listTrash") convexArgs.push(args);
      if (args === "skip") return undefined;
      return { items: [], more: false, keepDays: 30, fromConvex: true };
    },
  };
});

jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => ({ accessToken: "tok-1", expiresAt: Date.now() + 600_000, scopes: [] }),
}));

const gatewayCalls: { url: string }[] = [];
let gatewayReplies: { status: number; body: unknown }[] = [];
const fetchMock = jest.fn(async (url: string) => {
  gatewayCalls.push({ url });
  const next = gatewayReplies.shift() ?? { status: 503, body: { error: "mirror_pending" } };
  return { status: next.status, json: async () => next.body } as unknown;
});
globalThis.fetch = fetchMock as unknown as typeof fetch;

import { useTrashListing } from "../features/console/trash/useTrashListing";

const LISTING = { kind: "trashList", items: [], more: false, keepDays: 14 };

let seen: { listing: unknown; refused: boolean } | null = null;
function Probe({ workspaceId }: { workspaceId: string }) {
  seen = useTrashListing(workspaceId);
  return null;
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  convexArgs.length = 0;
  gatewayCalls.length = 0;
  gatewayReplies = [];
  fetchMock.mockClear();
  seen = null;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

const render = (workspaceId = "ws1") => act(() => root.render(createElement(Probe, { workspaceId })));
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe("the gateway lists the trash", () => {
  test("the gateway's list is used and Convex is skipped", async () => {
    gatewayReplies = [{ status: 200, body: LISTING }];
    render("ws1");
    await flush();
    expect(gatewayCalls).toHaveLength(1);
    expect(gatewayCalls[0]!.url).toBe("https://mcp.context.lc/files/trash-list");
    expect(convexArgs[convexArgs.length - 1]).toBe("skip");
    expect(seen).toEqual({ listing: { items: [], more: false, keepDays: 14 }, refused: false });
  });

  test("before the first answer there is no list and nothing is refused", () => {
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    render("ws1");
    expect(seen).toEqual({ listing: undefined, refused: false });
    expect(convexArgs[convexArgs.length - 1]).toBe("skip");
  });

  test("409 not_object falls back to trash.listTrash for that workspace", async () => {
    gatewayReplies = [{ status: 409, body: { error: "not_object" } }];
    render("ws1");
    await flush();
    expect(convexArgs[convexArgs.length - 1]).toEqual({ workspaceId: "ws1" });
    expect(seen).toEqual({ listing: expect.objectContaining({ fromConvex: true }), refused: false });
  });

  test("403 is refused: no list, and Convex is still skipped", async () => {
    gatewayReplies = [{ status: 403, body: { error: "forbidden" } }];
    render("ws1");
    await flush();
    expect(seen).toEqual({ listing: undefined, refused: true });
    expect(convexArgs[convexArgs.length - 1]).toBe("skip");
    expect(convexArgs.every((args) => args !== undefined)).toBe(true);
  });
});
