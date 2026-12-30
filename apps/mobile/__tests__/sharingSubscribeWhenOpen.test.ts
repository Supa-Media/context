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

test("only an owner viewing sharing settings subscribes to links and legacy groups", () => {
  const root = createRoot(document.createElement("div"));
  let actions: string[] = [];
  function Probe({ open, role, id }: { open: boolean; role: string; id: string | null }) {
    const { groups } = useSharingSettings(id as Id<"workspaces"> | null, role, open);
    actions = Object.keys(groups.actions ?? {}).sort();
    return null;
  }
  function show(open: boolean, role = "owner", id: string | null = "alpha") {
    mockQueries.length = 0;
    act(() => root.render(createElement(Probe, { open, role, id })));
    return Object.values(Object.assign({}, ...mockQueries) as RequestForQueries)
      .map(({ query, args }) => [getFunctionName(query), args.workspaceId]).sort();
  }
  try {
    expect(show(false)).toEqual([]);
    expect(show(true)).toEqual([["functions/groups:listGroups", "alpha"], ["functions/shares:listShares", "alpha"]]);
    expect(actions).toEqual(["remove", "removeMember"]);
    expect(show(true, "owner", "beta")).toEqual([["functions/groups:listGroups", "beta"], ["functions/shares:listShares", "beta"]]);
    expect(show(true, "member")).toEqual([]);
    expect(actions).toEqual([]);
    expect(show(true, "owner", null)).toEqual([]);
    expect(show(false)).toEqual([]);
    expect(actions).toEqual([]);
  } finally {
    act(() => root.unmount());
  }
});
