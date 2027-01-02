/** @jest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, jest, test } from "@jest/globals";
import { getFunctionName } from "convex/server";
import type { RequestForQueries } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useSharingSettings } from "../features/console/liveConsole/useSharingSettings";

const mockQueries: RequestForQueries[] = [];
jest.mock("convex/react", () => ({
  useMutation: () => jest.fn(),
  useQueries: (spec: RequestForQueries) => {
    mockQueries.push(spec);
    return {};
  },
}));

const mockTopics: unknown[] = [];
jest.mock("../features/access/useObjectAccess", () => ({
  useObjectAccess: (_side: string, workspaceId: string | null, topic: string) => {
    if (workspaceId !== null) mockTopics.push([topic, workspaceId]);
    return { served: false, pending: true, rows: undefined, run: async () => null };
  },
}));

test("only an owner viewing sharing settings subscribes to links and legacy groups", () => {
  const root = createRoot(document.createElement("div"));
  let actions: string[] = [];
  function Probe({ open, role, id }: { open: boolean; role: string; id: string | null }) {
    const { groups } = useSharingSettings(id as Id<"workspaces"> | null, role, open);
    actions = Object.keys(groups.actions ?? {}).sort();
    return null;
  }
  function show(open: boolean, role = "owner", id: string | null = "alpha") {
    mockQueries.length = mockTopics.length = 0;
    act(() => root.render(createElement(Probe, { open, role, id })));
    const queries = Object.values(Object.assign({}, ...mockQueries) as RequestForQueries).map(({ query, args }) => [getFunctionName(query), args.workspaceId]);
    return [...queries, ...new Map(mockTopics.map((topic) => [String(topic), topic])).values()];
  }
  try {
    expect(show(false)).toEqual([]);
    expect(show(true)).toEqual([["functions/groups:listGroups", "alpha"], ["share_links", "alpha"]]);
    expect(actions).toEqual(["remove", "removeMember"]);
    expect(show(true, "owner", "beta")).toEqual([["functions/groups:listGroups", "beta"], ["share_links", "beta"]]);
    expect(show(true, "member")).toEqual([]);
    expect(actions).toEqual([]);
    expect(show(true, "owner", null)).toEqual([]);
    expect(show(false)).toEqual([]);
    expect(actions).toEqual([]);
  } finally {
    act(() => root.unmount());
  }
});
