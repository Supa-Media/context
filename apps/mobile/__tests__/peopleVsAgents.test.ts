/**
 * @jest-environment jsdom
 */

/**
 * People and agents are never confused in the activity bar, its popover, its face stacks and a note's presence pile
 * (Seyi, 2026-12-05, on the live "5 agents active" list: "@seyi Read 2 notes", "@seyi Read 30 notes" and "@shyoh
 * Wrote workhorse" were bots on a person's grant, drawn as that person, and the foot's stack showed his own face: "I'm
 * not an agent, I keep raising this, nobody tests it").
 *
 *  - An agent with no bot is drawn unbound: its person's face inside the unbound mark, named "@seyi (unbound)". It is
 *    never the person's plain face or bare handle, in the list, the foot's stack, or a note's pile.
 *  - A bot-bound agent is its bot, never its person.
 *  - The bar counts people and agents apart; a person is never in the agents number, an agent never in the people one.
 *  - A note's pile counts and names its people and agents apart.
 *
 * ## Sabotage record
 *
 *   `agentShown` naming an "@" agent as the bare person          → "an unbound agent's row…", "a note's pile counts
 *                                                                 and names…"
 *   `AgentIdentityFace` drawing `PersonFace` without the mark    → "an unbound agent's row…", "the foot's stack…"
 *   `activeParts` counting `people` into the agents half         → "the bar counts people and agents apart"
 *   `hereCount` counting every member as "others"                → "a note's pile counts…"
 *   `decodeAgentActivity` dropping `unbound` for a botless agent → "the answer marks a botless agent unbound"
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AgentList, AgentStack } from "../features/console/agents/AgentList";
import { activeParts, agentsLine, decodeAgentActivity, type ActiveAgent, type AgentActivityView } from "../features/console/agents/agentActivity";
import { clearBots, setBots } from "../features/console/faces/botIdentity";
import { hereCount, memberName, presenceLabel, presenceListTitle } from "../features/console/presence/pile";

const NOW = 1_000_000;
const LOGO = "data:image/png;base64,AAAA";

afterEach(() => clearBots());

const agent = (overrides: Partial<ActiveAgent> = {}): ActiveAgent => ({
  id: "a:1",
  name: "@seyi",
  color: null,
  at: NOW - 4_000,
  kind: "read",
  path: "areas/operations/plan.md",
  reads: 30,
  writes: 0,
  doing: "read",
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

describe("an agent is never drawn as a person", () => {
  test("an unbound agent's row is '@seyi (unbound)' with the mark around his face, never his bare handle", () => {
    const { container, done } = mount(createElement(AgentList, { agents: [agent()], now: NOW, onOpen: () => {} }));
    try {
      const row = container.querySelector('[data-testid="agent-row-a:1"]')!;
      expect(row.textContent).toContain("@seyi (unbound)");
      expect(row.getAttribute("aria-label") ?? "").toContain("@seyi (unbound)");
      expect(row.querySelector('[data-testid="agent-unbound-mark"]')).not.toBeNull();
      // Every face in the row is inside the mark: none is the person's plain face.
      const faces = [...row.querySelectorAll('[data-testid="person-face"]')];
      expect(faces.length).toBe(1);
      expect(faces.every((face) => face.closest('[data-testid="agent-unbound-mark"]') !== null)).toBe(true);
    } finally {
      done();
    }
  });

  test("a bot-bound agent is its bot, never its person, and carries no unbound mark", () => {
    setBots([{ name: "Workhorse", keys: ["Workhorse", "workhorse"], src: LOGO }]);
    const { container, done } = mount(
      createElement(AgentList, { agents: [agent({ name: "Workhorse", bot: "workhorse", kind: "write", writes: 2, doing: "edit" })], now: NOW, onOpen: () => {} }),
    );
    try {
      const row = container.querySelector('[data-testid="agent-row-a:1"]')!;
      expect(row.textContent).toContain("Workhorse");
      expect(row.textContent).not.toContain("@seyi");
      expect(row.querySelector('[data-testid="person-face"]')).toBeNull();
      expect(row.querySelector('[data-testid="agent-unbound-mark"]')).toBeNull();
    } finally {
      done();
    }
  });

  test("the foot's stack never shows a person's plain face for an agent", () => {
    const { container, done } = mount(
      createElement(AgentStack, { agents: [agent(), agent({ id: "a:2", name: "@shyoh", kind: "write", writes: 1, doing: "edit" })] }),
    );
    try {
      const faces = [...container.querySelectorAll('[data-testid="person-face"]')];
      expect(faces.length).toBe(2);
      expect(faces.every((face) => face.closest('[data-testid="agent-unbound-mark"]') !== null)).toBe(true);
    } finally {
      done();
    }
  });

  test("the answer marks a botless agent unbound, and a bot's not", () => {
    const view = decodeAgentActivity({
      agents: [
        { id: "a:1", name: "@seyi", kind: "read", path: "a.md", at: 1 },
        { id: "a:2", name: "Workhorse", bot: "workhorse", kind: "write", path: "b.md", at: 2 },
      ],
    });
    expect(view.agents.find((one) => one.id === "a:1")?.unbound).toBe(true);
    expect(view.agents.find((one) => one.id === "a:2")?.unbound).toBeUndefined();
  });
});

describe("people and agents are counted apart", () => {
  const view = (people: number, agents: number): AgentActivityView => ({
    marks: [],
    agents: Array.from({ length: agents }, (_, at) => agent({ id: `a:${at}` })),
    people: Array.from({ length: people }, (_, at) => ({ id: `p:${at}`, name: `@p${at}`, color: null, self: at === 0 })),
    peopleCount: people,
  });

  test("the bar counts people and agents apart", () => {
    expect(activeParts(view(2, 3))).toEqual({ people: "2 ppl,", agents: "3 agents active" });
    expect(agentsLine(view(2, 3))).toBe("2 people and 3 agents active");
    // Only the viewer here, five agents at work: no person is counted, and the viewer is not an agent.
    expect(agentsLine(view(1, 5))).toBe("5 agents active");
    // People and no agent: the agents half says nothing.
    expect(activeParts(view(3, 0)).agents).toBeNull();
  });

  test("a note's pile counts and names its people and agents apart", () => {
    const person = { id: "p1", name: "@ana", color: null, anchor: null, head: null, canWrite: true, isAgent: false, isYou: false };
    const bot = { ...person, id: "a1", name: "@seyi", isAgent: true };
    expect(hereCount([person, bot, { ...bot, id: "a2" }])).toBe("1 other, 2 agents");
    expect(hereCount([bot])).toBe("1 agent");
    expect(memberName(bot)).toBe("@seyi (unbound)");
    expect(memberName(person)).toBe("@ana");
    expect(presenceLabel({ phase: "live", summary: "2 here", members: [person, bot] })).toBe("@ana, @seyi (unbound) · 1 other, 1 agent here");
    expect(presenceListTitle({ members: [bot] })).toBe("1 agent here now");
  });
});
