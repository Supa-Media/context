/**
 * @jest-environment jsdom
 */

/**
 * THE CONSOLE OPENS ON THE WORKSPACE THE ADDRESS NAMES (SUPA-292). It used to select the person's own workspace for one
 * commit first, and loading it took an access token of its own, out of 100 an hour, for a workspace nobody had asked for.
 *
 * Checked by breaking it: without `openSlug` in the first selection the first test fails, and without keeping it the
 * second does.
 */

import { afterEach, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexProvider } from "convex/react";
import { getFunctionName } from "convex/server";
import { api } from "@context/convex/_generated/api";
import { useLiveConsoleData } from "../features/console/useLiveConsoleData";

const WORKSPACES = [
  { workspaceId: "ws_own", slug: "nora", displayName: "nora", kind: "personal", role: "owner" },
  { workspaceId: "ws_team", slug: "lumio", displayName: "lumio", kind: "shared", role: "editor" },
];
const RESULTS: Record<string, unknown> = {
  [getFunctionName(api.functions.workspaces.listMyWorkspaces)]: WORKSPACES,
  [getFunctionName(api.functions.storage.getStorageBinding)]: null,
  [getFunctionName(api.functions.grants.listGrants)]: [],
  [getFunctionName(api.functions.workspaces.listMembers)]: [],
  [getFunctionName(api.functions.invitations.listInvitations)]: [],
};
const watch = (query: unknown) => ({ localQueryResult: () => RESULTS[getFunctionName(query as never)], onUpdate: () => () => {}, journal: () => undefined });
const client = {
  watchQuery: watch,
  watchPaginatedQuery: watch,
  mutation: async () => undefined,
  action: () => new Promise(() => {}),
  connectionState: () => ({ isWebSocketConnected: true }),
} as never;

let root: Root;
/** Every workspace selected, in order, one entry per change. */
const selected: (string | null)[] = [];
let select: (id: string) => void = () => {};
function Harness({ openSlug }: { openSlug?: string }) {
  const data = useLiveConsoleData({ openSlug });
  select = data.selectContext;
  if (selected.at(-1) !== data.selectedContextId) selected.push(data.selectedContextId);
  return null;
}
const render = (openSlug?: string) => act(async () => root.render(createElement(ConvexProvider, { client }, createElement(Harness, { openSlug }))));
const open = (openSlug?: string) => {
  selected.length = 0;
  root = createRoot(document.createElement("div"), { onUncaughtError: () => {}, onCaughtError: () => {} });
  return render(openSlug);
};
afterEach(() => act(async () => root.unmount()));

test("the named workspace is the first one selected, never the person's own on the way", async () => {
  await open("lumio");
  expect(selected).toEqual(["ws_team"]);
});

test("it stays selected where the address names none, and a later choice moves it", async () => {
  await open("lumio");
  await render(undefined);
  expect(selected).toEqual(["ws_team"]);
  await act(async () => select("ws_own"));
  expect(selected).toEqual(["ws_team", "ws_own"]);
});

test("an address naming none, or one the person is not in, opens on their own", async () => {
  await open(undefined);
  expect(selected).toEqual(["ws_own"]);
  await act(async () => root.unmount());
  await open("not-theirs");
  expect(selected).toEqual(["ws_own"]);
});
