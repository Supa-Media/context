/**
 * @jest-environment jsdom
 */

/**
 * ONE LOAD OF AGENT MAIL MINTS ONE ACCESS TOKEN (SUPA-292). A person may mint 100 an hour, and a load used to take one
 * for every workspace they are in, and two more. This mounts what asks for one on that page, as the console does: the
 * page's reads and live socket, the approvals behind its Tex tile and the right rail, and the sidebar's agent marks.
 *
 * Checked by breaking it: a mint of its own in `useAgentActivity`, a list of approvals that asks each workspace with a token of its own, or the
 * grant cache kept by the auth token itself, each fails the first test.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockMcp = "https://mcp.context.test/mcp";
const mockContexts = ["w-team", "w-own", "w-other", "w-fourth"].map((id) => ({ id, slug: id, role: "owner" }));

/** The grants are kept by the client, so each test is a page load of its own. */
let mockClient = {};
let mockExp = 1;
const mockMinted: string[] = [];
const mockMint = async ({ workspaceId }: { workspaceId: string }) => {
  mockMinted.push(workspaceId);
  return { accessToken: `token-${mockMinted.length}`, expiresAt: Date.now() + 3_600_000, scopes: [] };
};
jest.mock("convex/react", () => ({ useConvex: () => mockClient, useAction: () => mockMint }));
jest.mock("@convex-dev/auth/react", () => ({ useAuthToken: () => `h.${btoa(JSON.stringify({ sub: "k17person|k57session0", exp: mockExp }))}.s` }));
jest.mock("../../features/console/placeholderData", () => ({ MCP_ENDPOINT: "https://mcp.context.test/mcp" }));
jest.mock("../../features/console/ConsoleDataContext", () => ({ useOptionalConsoleData: () => ({ contexts: mockContexts, endpoint: mockMcp, files: { canEdit: true }, members: { members: [] } }) }));
jest.mock("../../features/console/layout/slots", () => ({ texChatTarget: () => ({ workspaceId: "w-own", endpoint: mockMcp }) }));
jest.mock("../../features/tex/chat/TexChatTab", () => ({ TexChatTab: () => null }));
jest.mock("../../../../packages/mail/screens/app/live/LivePage", () => ({ LivePage: () => null }));
jest.mock("../../../../packages/mail/screens/app/live/useLiveBot", () => ({ useLiveBot: () => null }));

import { useApprovals, type ApprovalsView } from "../../features/approvals/useApprovals";
import { useLivePorts } from "../../../../packages/mail/screens/app/live/useLivePorts";
import type { MailPorts } from "../../../../packages/mail/screens/app/ports";
import { useAgentActivity } from "../../features/console/agents/useAgentActivity";

class Socket {
  static all: Socket[] = [];
  readyState = 1;
  onopen: ((event: unknown) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor() {
    Socket.all.push(this);
  }
  send() {}
  close() {}
}

const bearers = new Set<string>();
let root: Root;
let ports: MailPorts;
let rail: ApprovalsView;
let stopLive = () => {};
const realSocket = globalThis.WebSocket;

/** What the console mounts on `?mail=1` that asks the gateway for something. */
function Page() {
  ports = useLivePorts({ route: { open: true, workspaceId: "w-team", me: "@ada" } as never, presence: undefined, folderLists: undefined, onOpen: () => {} });
  useAgentActivity("w-team", mockMcp);
  rail = useApprovals({ workspaceId: "w-team", workspaceIds: mockContexts.map((each) => each.id), endpoint: mockMcp, enabled: true });
  return null;
}
const render = () => act(async () => root.render(createElement(Page)));
const tick = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

beforeEach(async () => {
  jest.useFakeTimers();
  mockClient = {};
  mockMinted.length = 0;
  Socket.all = [];
  bearers.clear();
  (globalThis as { WebSocket: unknown }).WebSocket = Socket;
  (globalThis as { fetch: unknown }).fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
    bearers.add(String((init?.headers as Record<string, string> | undefined)?.Authorization ?? (init?.headers as Record<string, string> | undefined)?.authorization));
    const body = String(url).includes("/approvals") ? { approvals: [], own: { here: false, approvals: [], texts: [] } } : String(url).includes("/presence/ticket") ? { ticket: `t${"0".repeat(40)}` } : {};
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  root = createRoot(document.createElement("div"));
  await render();
  stopLive = ports.live!(() => {});
  await act(async () => void (await Promise.allSettled([ports.api.chats({ section: "inbox" } as never), ports.api.asks({} as never)])));
  await tick(1_000);
});

afterEach(() => {
  stopLive();
  act(() => root.unmount());
  (globalThis as { WebSocket: unknown }).WebSocket = realSocket;
  jest.useRealTimers();
});

test("the reads, the socket, the marks and both lists of approvals share one token, through a renewed sign-in token", async () => {
  expect(Socket.all).toHaveLength(1);
  mockExp += 1;
  await render();
  await act(async () => void (await Promise.allSettled([ports.api.chats({ section: "team" } as never)])));
  await tick(5_000);
  expect(mockMinted).toEqual(["w-team"]);
  expect([...bearers]).toEqual(["Bearer token-1"]);
});

test("the socket's check of the grant every five minutes mints nothing", async () => {
  await act(async () => Socket.all[0]!.onopen!({}));
  await act(async () => Socket.all[0]!.onclose!({ code: 4001 }));
  await tick(1_000);
  expect(Socket.all).toHaveLength(2);
  expect(mockMinted).toEqual(["w-team"]);
});

test("no other workspace is asked however long the page stays open", async () => {
  await tick(10 * 60_000);
  expect(mockMinted).toEqual(["w-team"]);
});

test("opening the Tex chat asks for every workspace's approvals on the same token", async () => {
  await act(async () => rail.refresh());
  await tick();
  expect(mockMinted).toEqual(["w-team"]);
});
