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
const row = { workspaceId: "team", status: "active", machine: false, clientId: "ai", clientName: "Claude", lastUsedAt: 1 };
let result: ReturnType<typeof useSetupConnections>;
function Probe({list}: {list: typeof contexts}) {
  result = useSetupConnections(list);
  return null;
}
const root = createRoot(document.createElement("div"));
const render = (rows: unknown, list = contexts) => {
  mockTopic.mockReturnValue({served: rows !== undefined, pending: false, rows});
  act(() => root.render(createElement(Probe, {list})));
};
afterEach(() => { act(() => root.render(null)); });

test("setup asks the signed-in person's socket and excludes departed, pinned and revoked connections", () => {
  render([row, {...row, workspaceId: "left"}, {...row, workspaceId: "pin"}, {...row, status: "revoked"}]);
  expect(mockTopic).toHaveBeenLastCalledWith("person", "personal", "connections");
  expect(result.grants).toEqual([expect.objectContaining({isMine: true, workspaceId: "team", clientName: "Claude"})]);
  expect(result.fallback).toBe(false);
  render([]);
  expect(result.grants).toEqual([]);
  expect(result.fallback).toBe(false);
});

test("fallback on disconnect, ambiguous personal workspace, missing machine detail or a possibly truncated list", () => {
  render(undefined);
  expect(result.fallback).toBe(true);
  render([row], [...contexts, {...contexts[0]!, id: "other"}]);
  expect(mockTopic).toHaveBeenLastCalledWith("person", null, "connections");
  expect(result.fallback).toBe(true);
  render([{...row, machine: null}]);
  expect(result.fallback).toBe(true);
  render(Array(200).fill(row));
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
