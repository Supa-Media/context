/**
 * @jest-environment jsdom
 */

import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

/**
 * "How did you hear about us?" on the username page (`features/onboarding/steps/HeardChips.tsx`; boards
 * `signup-channel-chip/c1.png`, `c2.png`). The server half is `apps/convex/__tests__/signupChannels.test.ts`.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `HeardField` without `touchSaidWhere()`: "hidden when this browser saw where it came from" fails.
 * 2. `choose` ignored once an answer is picked, as it first shipped: "another answer replaces the pick" fails.
 */

let mockAsk: { ask: boolean; answered?: string } | undefined = { ask: true };
const mockAnswers: unknown[] = [];
let mockRefuse = false;
let mockTouch: Record<string, string> | undefined = {};

jest.mock("convex/react", () => ({
  useQuery: () => mockAsk,
  useMutation: () => async (args: Record<string, unknown>) => {
    mockAnswers.push(args);
    if (mockRefuse) throw new Error("offline");
    return true;
  },
}));
jest.mock("../features/auth/firstTouch", () => ({
  firstTouch: () => mockTouch,
  firstTouchSent: () => true,
  markFirstTouchSent: () => {},
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { HeardField } = require("../features/onboarding/steps/HeardChips") as typeof import("../features/onboarding/steps/HeardField");

/** The open menu's rows, drawn over the page. */
const rows = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
const open = async (container: HTMLElement) => {
  await act(async () => {
    (container.querySelector('[data-testid="welcome-heard"]') as HTMLElement).click();
  });
};

function mount() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(HeardField)));
  return {
    text: () => container.textContent ?? "",
    /** Opens the field and picks the row with these words. */
    pick: async (label: string) => {
      await open(container);
      const row = rows().find((el) => el.textContent === label);
      if (row === undefined) throw new Error(`no row says ${label}`);
      await act(async () => {
        row.click();
      });
    },
    open: () => open(container),
    answer: () => container.querySelector('[data-testid="welcome-heard"]')?.textContent,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

beforeEach(() => {
  mockAsk = { ask: true };
  mockTouch = {};
  mockAnswers.length = 0;
  mockRefuse = false;
});

describe("How did you hear about us?", () => {
  test("asks with the five choices, optional, and a pick sends the answer and shows it", async () => {
    const view = mount();
    expect(view.text()).toContain("How did you hear about us?optional");
    expect(view.answer()).toBe("Choose one");
    await view.open();
    expect(rows().map((el) => el.textContent)).toEqual(["Search", "ChatGPT or another AI", "X", "A friend or invite", "Other"]);
    await view.pick("X");
    expect(mockAnswers).toEqual([{ answer: "x" }]);
    expect(view.answer()).toBe("X");
    view.unmount();
  });

  test("another answer replaces the pick, and the pick again, or Clear answer, takes it back", async () => {
    const view = mount();
    await view.pick("Search");
    await view.pick("A friend or invite");
    expect(view.answer()).toBe("A friend or invite");
    await view.pick("A friend or invite");
    expect(view.answer()).toBe("Choose one");
    expect(mockAnswers).toEqual([{ answer: "search" }, { answer: "friend" }, { answer: null }]);
    await view.pick("Other");
    await view.pick("Clear answer");
    expect(view.answer()).toBe("Choose one");
    expect(mockAnswers.at(-1)).toEqual({ answer: null });
    view.unmount();
  });

  test("an answer from an earlier visit can be changed or taken back too", async () => {
    mockAsk = { ask: true, answered: "friend" };
    const view = mount();
    await view.pick("A friend or invite");
    expect(view.answer()).toBe("Choose one");
    await view.pick("X");
    expect(view.answer()).toBe("X");
    view.unmount();
  });

  test("a change that did not save goes back to the answer on the account", async () => {
    mockAsk = { ask: true, answered: "friend" };
    mockRefuse = true;
    const view = mount();
    await view.pick("X");
    expect(view.answer()).toBe("A friend or invite");
    view.unmount();
  });

  test("hidden when this browser saw where it came from", () => {
    mockTouch = { referrer: "https://www.google.com" };
    const view = mount();
    expect(view.text()).toBe("");
    view.unmount();
  });

  test("hidden when the server already knows the channel, and shows an earlier answer as picked", () => {
    mockAsk = { ask: false };
    const hidden = mount();
    expect(hidden.text()).toBe("");
    hidden.unmount();
    mockAsk = { ask: true, answered: "friend" };
    const answered = mount();
    expect(answered.answer()).toBe("A friend or invite");
    answered.unmount();
  });
});
