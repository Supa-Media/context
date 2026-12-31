/** @jest-environment jsdom */
import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useMapHub } from "../features/console/map/live/hooks/useMapHub";
import type { ConsoleData } from "../features/console/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockQueries: string[][] = [];
jest.mock("convex/react", () => ({
  useQueries: (spec: Record<string, unknown>) => {
    mockQueries.push(Object.keys(spec));
    return Object.fromEntries(Object.keys(spec).map(id => [id, [{ userId: "legacy", isMe: false }]]));
  },
}));

test("the map uses the live selected members and never queries visitor-only workspaces", () => {
  const root = createRoot(document.createElement("div"));
  const contexts = [{ id: "a" }, { id: "b" }, { id: "visitor", pinned: true }];
  let rows: unknown;
  function Probe({ id, loading, enabled }: { id: string; loading: boolean; enabled: boolean }) {
    const data = {
      contexts, selectedContextId: id,
      members: { members: [{ userId: "live-" + id, isMe: false }], loading, failure: null },
    } as unknown as ConsoleData;
    rows = useMapHub(data, enabled, [])?.workspaces;
    return null;
  }
  const render = (id: string, loading = false, enabled = true) =>
    act(() => root.render(createElement(Probe, { id, loading, enabled })));
  try {
    render("a");
    expect(mockQueries.at(-1)).toEqual(["b"]);
    expect(rows).toEqual({ a: { people: 1, faces: ["live-a"] }, b: { people: 1, faces: ["legacy"] } });
    render("b", true);
    expect(mockQueries.at(-1)).toEqual(["a"]);
    expect(rows).toEqual({ a: { people: 1, faces: ["legacy"] } });
    render("visitor");
    expect(mockQueries.at(-1)).toEqual(["a", "b"]);
    expect(rows).not.toHaveProperty("visitor");
    render("a", false, false);
    expect(mockQueries.at(-1)).toEqual([]);
    expect(rows).toBeUndefined();
  } finally {
    act(() => root.unmount());
  }
});
