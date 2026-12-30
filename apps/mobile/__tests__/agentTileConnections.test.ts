/** @jest-environment jsdom */
import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SharedWelcomeCard } from "../features/console/panes/browsePane/SharedWelcomeCard";
import type { GrantFacts } from "../features/onboarding/tools";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mockQuery = jest.fn();
jest.mock("convex/react", () => ({ useConvex: () => ({}), useQuery: () => mockQuery() }));
jest.mock("../features/agentSetup/useSetupProgress", () => ({ useSetupProgress: () => [undefined] }));

test("the welcome tiles follow their parent's connections without starting another subscription", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const show = async (grants?: GrantFacts[]) => {
    await act(async () => root.render(createElement(SharedWelcomeCard, {
      welcome: { handle: "@team", roleLabel: "Member", offerPersonal: false },
      text: "Team access",
      onDismiss: () => {},
      onConnectAgent: () => {},
      workspaceId: "team",
      grants,
    })));
    return host.querySelector('[data-testid="agent-tile-claude"]')?.textContent;
  };
  const grant = { isMine: true, clientId: "client", clientName: "Claude", status: "active", lastUsedAt: 10 };
  try {
    expect(await show()).toContain("Set up");
    expect(await show([grant])).toContain("Connected");
    expect(await show([{ ...grant, status: "revoked" }])).toContain("Set up");
    expect(await show([])).toContain("Set up");
    expect(await show()).toContain("Set up");
    expect(mockQuery).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});
