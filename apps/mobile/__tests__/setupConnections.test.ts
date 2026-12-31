/** @jest-environment jsdom */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useSetupConnections, needsGrantLists } from "../features/agentSetup/useSetupConnections";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mockTopic = jest.fn((_side: string, _id: unknown, _topic: string) => ({served: false, pending: true, rows: undefined as unknown}));
jest.mock("../features/access/useObjectAccess", () => ({ useObjectAccess: (...args: [string, unknown, string]) => mockTopic(...args) }));
const contexts = [
  { id: "personal", role: "owner", kind: "personal" },
  { id: "team", role: "editor", kind: "shared" },
  { id: "pin", role: "member", kind: "shared", pinned: true },
];
const row = { grantId: "g", isMine: true, scopes: [], workspaceId: "team", status: "active", isMachine: false, clientId: "ai", clientName: "Claude", lastUsedAt: 1 };
let result: ReturnType<typeof useSetupConnections>;
function Probe({list, target}: {list: typeof contexts; target?: string}) {
  result = useSetupConnections(list, target);
  return null;
}
const root = createRoot(document.createElement("div"));
const render = (rows: unknown, list = contexts, target?: string) => {
  mockTopic.mockReturnValue({served: rows !== undefined, pending: false, rows});
  act(() => root.render(createElement(Probe, {list, target})));
};
afterEach(() => { act(() => root.render(null)); });

test("setup asks the signed-in person's socket and excludes departed, pinned and revoked connections", () => {
  render({complete: true, grants: [row, {...row, grantId: "departed", workspaceId: "left"},
    {...row, grantId: "pinned", workspaceId: "pin"}, {...row, grantId: "own", clientId: "context_console"}]});
  expect(mockTopic).toHaveBeenLastCalledWith("person", "personal", "grant_list");
  expect(result.grants).toEqual([expect.objectContaining({isMine: true, workspaceId: "team", clientName: "Claude"})]);
  expect(result.fallback).toBe(false);
  render({ complete: true, grants: [] });
  expect(result.grants).toEqual([]);
  expect(result.fallback).toBe(false);
});

test("fallback on disconnect, ambiguous personal workspace, missing machine detail or a possibly truncated list", () => {
  render(undefined);
  expect(result.fallback).toBe(true);
  render({ complete: true, grants: [row] }, [...contexts, {...contexts[0]!, id: "other"}]);
  expect(mockTopic).toHaveBeenLastCalledWith("person", null, "grant_list");
  expect(result.fallback).toBe(true);
  render({complete: true, grants: [{...row, isMachine: null}]});
  expect(result.fallback).toBe(true);
  render({complete: true, grants: [{...row, status: "revoked"}]});
  expect(result.fallback).toBe(true);
  render({complete: false, grants: []});
  expect(result.fallback).toBe(true);
});

test("only management and map routes need workspace-wide grants", () => {
  expect(needsGrantLists({kind: "landing"}, null, false)).toBe(false);
  for (const section of ["shared", "search", "connections", "map"] as const) {
    expect(needsGrantLists({kind: "app", section}, null, false)).toBe(section === "map" || section === "connections");
  }
  const route = {kind: "context", slug: "s", view: "browse"} as const;
  expect(needsGrantLists(route, null, false)).toBe(false);
  expect(needsGrantLists(route, "account", false)).toBe(true);
  expect(needsGrantLists(route, null, true)).toBe(true);
});

test("a setup for one workspace can use the SDK even when the account-wide welcome needs more", () => {
  const partial = { complete: false, missingWorkspaces: ["personal"], grants: [row] };
  render(partial);
  expect(result.fallback).toBe(true);
  render(partial, contexts, "personal");
  expect(result.fallback).toBe(true);
  render(partial, contexts, "team");
  expect(result.fallback).toBe(false);
  expect(result.grants).toEqual([expect.objectContaining({workspaceId: "team", mine: true, machine: false})]);
  render({ ...partial, grants: [] }, contexts, "team");
  expect(result.grants).toEqual([]);
});
