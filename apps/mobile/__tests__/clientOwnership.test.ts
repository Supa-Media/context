/**
 * @jest-environment jsdom
 */

/**
 * Whose connected client is this?
 *
 * The question arrived from outside: somebody invited into a personal workspace
 * opened Settings, found nine clients that were not theirs, and asked whether
 * that was intended. It was not. The fix has two halves and this file holds
 * the console's.
 *
 * Older servers could return every member's clients to workspace owners.
 * The live console must discard those before drawing the list or the map.
 */

import { describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider } from "convex/react";
import { getFunctionName } from "convex/server";
import { api } from "@context/convex/_generated/api";

import { ClientRow } from "../features/console/clients/ClientRow";
import type { ConsoleClient } from "../features/console/types";
import { useLiveConsoleData } from "../features/console/useLiveConsoleData";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MARK = "Another member's";

const BASE: ConsoleClient = {
  id: "g1",
  name: "Claude Desktop",
  context: "@nora",
  detail: "Full access · last used 4 min ago",
  mine: true,
  status: "ok",
};

function renderRow(client: ConsoleClient): { text: string; labels: string[] } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host, { onUncaughtError: () => {}, onCaughtError: () => {} });
  act(() => {
    root.render(createElement(ClientRow as never, { client } as never));
  });
  const text = host.textContent ?? "";
  const labels = Array.from(host.querySelectorAll("[aria-label]")).map(
    (node) => node.getAttribute("aria-label") ?? "",
  );
  act(() => root.unmount());
  host.remove();
  return { text, labels };
}

describe("a connected client says whose it is", () => {
  test("your own row is unmarked", () => {
    const { text, labels } = renderRow(BASE);
    expect(text).toContain("@nora");
    expect(text).not.toContain(MARK);
    expect(labels.join(" ")).toContain("Remove Claude Desktop's access to @nora");
  });

  test("a legacy fixture still labels another member’s row and its Remove button", () => {
    const { text, labels } = renderRow({ ...BASE, mine: false });
    expect(text).toContain(MARK);
    // The label matters more than the pill: a screen reader gets the button's
    // name and nothing of the row above it, so an unqualified "Remove Claude
    // Desktop" is the same button with none of the warning.
    expect(labels.join(" ")).toContain("Remove another member's Claude Desktop");
  });
});

const WORKSPACE_ID = "ws_1";

const GRANTS = [
  {
    grantId: "g_own",
    workspaceId: WORKSPACE_ID,
    userId: "u_me",
    clientId: "claude",
    clientName: "Claude Desktop",
    scopes: ["context:read", "context:write"],
    status: "active",
    isMine: true,
    createdAt: 2,
  },
  {
    grantId: "g_theirs",
    workspaceId: WORKSPACE_ID,
    userId: "u_them",
    clientId: "codex",
    clientName: "Codex",
    scopes: ["context:read"],
    status: "active",
    isMine: false,
    createdAt: 1,
  },
  {
    grantId: "g_unknown",
    workspaceId: WORKSPACE_ID,
    clientId: "unknown",
    clientName: "Unknown device",
    scopes: ["context:read"],
    status: "active",
    createdAt: 3,
  },
  {
    grantId: "g_revoked",
    workspaceId: WORKSPACE_ID,
    clientId: "retired",
    clientName: "Retired device",
    scopes: ["context:read"],
    status: "revoked",
    isMine: true,
    createdAt: 4,
  },
];

const QUERY_RESULTS: Record<string, unknown> = {
  [getFunctionName(api.functions.workspaces.listMyWorkspaces)]: [
    {
      workspaceId: WORKSPACE_ID,
      slug: "team",
      displayName: "Team",
      kind: "shared",
      role: "owner",
    },
  ],
  [getFunctionName(api.functions.storage.getStorageBinding)]: null,
  [getFunctionName(api.functions.grants.listGrants)]: GRANTS,
  [getFunctionName(api.functions.workspaces.listMembers)]: [],
  [getFunctionName(api.functions.invitations.listInvitations)]: [],
  [getFunctionName(api.functions.invitations.listMyInvitations)]: [],
};

/** The smallest client `useQueries` accepts, answering by function name. */
function fakeConvexClient() {
  const watchFor = (query: unknown) => {
    const result = QUERY_RESULTS[getFunctionName(query as never)];
    return {
      localQueryResult: () => result,
      onUpdate: () => () => {},
      journal: () => undefined,
    };
  };
  return {
    watchQuery: watchFor,
    watchPaginatedQuery: watchFor,
    mutation: async () => undefined,
    action: () => new Promise(() => {}),
    connectionState: () => ({ isWebSocketConnected: true }),
  } as never;
}

describe("the live console carries the server's answer", () => {
  test("an owner sees only their own active apps in the list and map", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let clients: ConsoleClient[] = [];
    let map = "";

    function Harness() {
      const data = useLiveConsoleData();
      clients = data.clients;
      map = JSON.stringify(data.graph);
      return null;
    }

    const root = createRoot(host, { onUncaughtError: () => {}, onCaughtError: () => {} });
    act(() => {
      root.render(
        createElement(ConvexProvider, { client: fakeConvexClient() }, createElement(Harness)),
      );
    });
    act(() => root.unmount());
    host.remove();

    expect(clients.map((client) => [client.name, client.mine])).toEqual([
      ["Claude Desktop", true],
    ]);
    expect(map).toContain("Claude Desktop");
    expect(map).not.toMatch(/Codex|Unknown device|Retired device/);
  });
});

test("browsing releases all grant subscriptions except while a welcome or settings needs them", () => {
  let latest!: ReturnType<typeof useLiveConsoleData>;
  function Harness({ browse }: { browse: boolean }) {
    latest = useLiveConsoleData({ deferConnections: browse });
    return null;
  }
  const client = fakeConvexClient();
  const root = createRoot(document.createElement("div"));
  const show = (browse: boolean) => act(() => {
    root.render(createElement(ConvexProvider, { client }, createElement(Harness, { browse })));
  });
  show(true);
  expect(latest.clients).toEqual([]);
  let release!: () => void;
  let second!: () => void;
  act(() => { release = latest.watchWelcomeConnections!(); });
  expect(latest.clients.map(c => c.mine)).toEqual([true]);
  act(() => { second = latest.watchWelcomeConnections!(); });
  act(release);
  expect(latest.clients).toHaveLength(1);
  act(second);
  expect(latest.clients).toEqual([]);
  show(false);
  expect(latest.clients.map(c => c.mine)).toEqual([true]);
  show(true);
  expect(latest.clients).toEqual([]);
  act(() => root.unmount());
});
