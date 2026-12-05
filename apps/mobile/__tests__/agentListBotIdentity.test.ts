/**
 * @jest-environment jsdom
 */

/**
 * The foot line's "N agents active" list and its stack draw each agent as its bot, by the bot's own name and picture,
 * never as the app it runs in ("@seyi's Cursor"), a robot, or a colour square (Seyi, 2026-12-03: he still saw "@seyi's
 * Cursor · Wrote finance" with a pink square). Where no bot says it is one, the row is the connection's person, by
 * their own face and handle. The gateway sends the bot's mail name beside its name (`apps/mcp/src/agentActivity.js`),
 * which is the key the bot directory draws its picture by.
 *
 * ## Sabotage record
 *
 *   `AgentList` drawing `AgentSwatch` again                     → "a row is the bot's own picture and name"
 *   `agentShown` ignoring `bot`                                  → "a bot the directory knows by its key…"
 *   `agentShown` keeping the possessive                          → "an older gateway's '@seyi's Cursor' is @seyi, unbound"
 *   (2026-12-05) an unbound row drawn as the plain person again  → see `peopleVsAgents.test.ts`
 *   `decodeAgentActivity` dropping `bot`                         → "the answer keeps the bot's key"
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AgentList, AgentStack } from "../features/console/agents/AgentList";
import { decodeAgentActivity, type ActiveAgent } from "../features/console/agents/agentActivity";
import { agentShown, agentShownName, clearBots, setBots } from "../features/console/faces/botIdentity";

const LOGO = "data:image/png;base64,AAAA";
const NOW = 1_000_000;

afterEach(() => clearBots());

const agent = (overrides: Partial<ActiveAgent> = {}): ActiveAgent => ({
  id: "a:0123456789abcdef",
  name: "Finance",
  bot: "finance",
  color: "#ec4899",
  at: NOW - 4_000,
  kind: "write",
  path: "areas/finance/budget.md",
  reads: 0,
  writes: 1,
  doing: "edit",
  ...overrides,
});

function mount(element: ReturnType<typeof createElement>): { container: HTMLElement; done: () => void } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  act(() => root.render(element));
  return {
    container,
    done: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe("who an agent is drawn as", () => {
  test("a bot the directory knows by its key is that bot, with its logo", () => {
    setBots([{ name: "Finance", keys: ["Finance", "finance"], src: LOGO }]);
    expect(agentShown("Finance", "finance")).toEqual({ kind: "bot", bot: { name: "Finance", src: LOGO } });
  });

  test("a bot the gateway named but the directory has not read is its initial, never a robot", () => {
    expect(agentShown("Finance", "finance")).toEqual({ kind: "bot", bot: { name: "Finance", src: null } });
  });

  test("an unbound connection is its person's agent, marked unbound, never the person", () => {
    expect(agentShown("@seyi")).toEqual({ kind: "unbound", person: "@seyi", name: "@seyi (unbound)" });
  });

  test("an older gateway's '@seyi's Cursor' is @seyi, unbound: the app's name is never drawn", () => {
    expect(agentShown("@seyi's Cursor")).toEqual({ kind: "unbound", person: "@seyi", name: "@seyi (unbound)" });
    expect(agentShownName("@seyi's Claude")).toBe("@seyi (unbound)");
  });

  test("the answer keeps the bot's key, and drops one that is not a mail name", () => {
    const view = decodeAgentActivity({
      agents: [
        { id: "a:1", name: "Finance", bot: "finance", kind: "write", path: "a.md", at: 1 },
        { id: "a:2", name: "@seyi", bot: "<b>", kind: "read", path: "b.md", at: 2 },
      ],
      events: [{ at: 1, kind: "edit", path: "a.md", actor: { id: "a:1", kind: "agent", name: "Finance", bot: "finance" } }],
    });
    expect(view.agents.find((one) => one.id === "a:1")?.bot).toBe("finance");
    expect(view.agents.find((one) => one.id === "a:2")?.bot).toBeUndefined();
    expect(view.events?.[0]?.actor.bot).toBe("finance");
  });
});

describe("the agents list", () => {
  test("a row is the bot's own picture and name, never a colour square", () => {
    setBots([{ name: "Finance", keys: ["Finance", "finance"], src: LOGO }]);
    const { container, done } = mount(createElement(AgentList, { agents: [agent()], now: NOW, onOpen: () => {} }));
    try {
      const row = container.querySelector('[data-testid="agent-row-a:0123456789abcdef"]')!;
      expect(row.textContent).toContain("Finance");
      expect(row.textContent).toContain("Wrote");
      expect(row.querySelector('[data-testid="bot-avatar-logo"]')).not.toBeNull();
      expect(row.innerHTML).not.toContain("rgb(236, 72, 153)");
    } finally {
      done();
    }
  });

  test("an unbound row from an older gateway is its person's agent, marked, and 'Cursor' is nowhere", () => {
    const { container, done } = mount(
      createElement(AgentList, { agents: [agent({ name: "@seyi's Cursor", bot: undefined })], now: NOW, onOpen: () => {} }),
    );
    try {
      const row = container.querySelector('[data-testid="agent-row-a:0123456789abcdef"]')!;
      expect(row.textContent).toContain("@seyi (unbound)");
      expect(row.textContent).not.toContain("Cursor");
      expect(row.getAttribute("aria-label") ?? "").not.toContain("Cursor");
      expect(row.querySelector('[data-testid="agent-unbound-mark"] [data-testid="person-face"]')).not.toBeNull();
    } finally {
      done();
    }
  });

  test("the foot line's stack draws the same faces", () => {
    setBots([{ name: "Finance", keys: ["Finance", "finance"], src: LOGO }]);
    const { container, done } = mount(createElement(AgentStack, { agents: [agent(), agent({ id: "a:2", name: "@seyi", bot: undefined })] }));
    try {
      expect(container.querySelector('[data-testid="agent-stack-a:0123456789abcdef"] [data-testid="bot-avatar-logo"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="agent-stack-a:2"] [data-testid="agent-unbound-mark"] [data-testid="person-face"]')).not.toBeNull();
    } finally {
      done();
    }
  });
});
