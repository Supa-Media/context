/**
 * @jest-environment jsdom
 */

/**
 * What the Trash page lists (`features/console/trash/useTrashListing.ts`): the gateway's answer, and no other source. An
 * ask that reaches nobody keeps a list already on screen, and with none says so.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

import { TRASH_LIST_POLL_MS, useTrashListing } from "../features/console/trash/useTrashListing";

const LISTING = { kind: "trashList", items: [], more: false, keepDays: 14 };

let seen: { listing: unknown; refused: boolean } | null = null;
function Probe({ workspaceId }: { workspaceId: string }) {
  seen = useTrashListing(workspaceId);
  return null;
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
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
  test("the gateway's list is used", async () => {
    gatewayReplies = [{ status: 200, body: LISTING }];
    render("ws1");
    await flush();
    expect(gatewayCalls).toHaveLength(1);
    expect(gatewayCalls[0]!.url).toBe("https://mcp.context.lc/files/trash-list");
    expect(seen).toEqual({ listing: { items: [], more: false, keepDays: 14 }, refused: false });
  });

  test("before the first answer there is no list and nothing is refused", () => {
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    render("ws1");
    expect(seen).toEqual({ listing: undefined, refused: false });
  });

  test("409 not_object with no list yet says it can't be listed, and the next ask brings it", async () => {
    jest.useFakeTimers();
    gatewayReplies = [{ status: 409, body: { error: "not_object" } }, { status: 200, body: LISTING }];
    render("ws1");
    await flush();
    expect(seen).toEqual({ listing: undefined, refused: true });
    act(() => void jest.advanceTimersByTime(TRASH_LIST_POLL_MS));
    await flush();
    expect(seen).toEqual({ listing: { items: [], more: false, keepDays: 14 }, refused: false });
  });

  test("a later ask that reaches nobody keeps the list; one that is refused takes it away", async () => {
    jest.useFakeTimers();
    gatewayReplies = [{ status: 200, body: LISTING }, { status: 409, body: { error: "not_object" } }, { status: 403, body: { error: "forbidden" } }];
    render("ws1");
    await flush();
    act(() => void jest.advanceTimersByTime(TRASH_LIST_POLL_MS));
    await flush();
    expect(gatewayCalls).toHaveLength(2);
    expect(seen).toMatchObject({ listing: { keepDays: 14 }, refused: false });
    act(() => void jest.advanceTimersByTime(TRASH_LIST_POLL_MS));
    await flush();
    expect(seen).toEqual({ listing: undefined, refused: true });
  });

  test("403 is refused: no list", async () => {
    gatewayReplies = [{ status: 403, body: { error: "forbidden" } }];
    render("ws1");
    await flush();
    expect(seen).toEqual({ listing: undefined, refused: true });
  });
});
