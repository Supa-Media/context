/** @jest-environment jsdom */
import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Id } from "@context/convex/_generated/dataModel";
import { useContextPlugins } from "../features/console/plugins/useContextPlugins";
import { appInstalled, type ContextPluginsView } from "../features/console/plugins/contextPlugins";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockWrites = 0;
const mockAction = async ({ pluginId }: { pluginId?: string }) => {
  if (pluginId && ++mockWrites === 1) throw new Error("could not save");
  return {
    canManage: true, settingsError: null,
    plugins: [{ id: "context-app-projects", enabled: !!pluginId }, { id: "context-projects", enabled: !!pluginId }],
  };
};
jest.mock("convex/react", () => ({ useAction: () => mockAction }));

test("settings that never loaded say nothing about an app, so it stays on screen", () => {
  expect(appInstalled({ state: "failed", reason: "Could not reach it" }, "projects")).toBe(true);
  expect(appInstalled({ state: "loading" }, "projects")).toBe(false);
});

test("a failed app switch keeps the previous catalog and hides inactive tools", async () => {
  let view!: ContextPluginsView;
  function Probe() {
    view = useContextPlugins({ workspaceId: "ws" as Id<"workspaces"> });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const enable = async () => act(async () => {
    if (view.state !== "ready") throw new Error("catalog lost");
    view.actions?.setEnabled("context-app-projects", true);
  });
  try {
    await act(async () => root.render(createElement(Probe)));
    expect(appInstalled(view, "projects")).toBe(false);
    expect(view.state === "ready" && view.plugins.map(p => p.id)).toEqual(["context-app-projects"]);
    await enable();
    expect(view.state).toBe("failed");
    expect(appInstalled(view, "projects")).toBe(false);
    expect(mockWrites).toBe(1);
  } finally {
    act(() => root.unmount());
  }
});
