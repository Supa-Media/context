/**
 * @jest-environment jsdom
 */

/**
 * The staff console's Waitlist tab, actually rendered.
 *
 * Mounted the way `adminSecretsRender.test.ts` mounts the Credentials tab:
 * the whole pane, with `convex/react` answered from a table keyed by function
 * name. The rules:
 *
 *  1. **Rows reach the screen**, the answer to "what would you use it for?"
 *     included, and a dash where there is none.
 *  2. **Let in on a row lets in that row**, and the sentence after it counts
 *     what the server changed.
 *  3. **Bulk Remove removes the selection** and nothing else.
 *  4. **Add emails names what it skipped** rather than dropping it quietly.
 *  5. **The signup-alerts switch** names the address it mails and flips the
 *     caller's own setting.
 *  6. **Searching answers asks the server**, once typing pauses, marks the
 *     term in each answer, says how many matched, and offers a way back
 *     when nothing did (Tex launch, 2026-10-20).
 *
 * Each runs twice: at a phone's width, where the rows stack, and at a
 * desk's, where they are a table. jsdom does no layout and reports a width
 * of 0, so without `setWidth` every case would run on the phone layout only.
 *
 * Addresses here are fake and exist only in this file.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   row Let in passing every row's id                             2
 *   bulk Remove calling `admitWaitlist`                           2
 *   the `invalid` list left out of the outcome notice             2
 *   the search left out of `listWaitlist`'s arguments             2
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

/** Keyed by the Convex function's own name; see `adminPaneRender.test.ts`. */
const mockAnswers = new Map<string, unknown>();
/** The arguments each query was last read with. */
const mockQueryArgs = new Map<string, unknown>();
/** Every call the pane makes to a mutation, with its arguments. */
const mockCalls: { name: string; args: Record<string, unknown> }[] = [];
/** What the next mutation call does; throws unless a test says. */
let mockCall: (name: string, args: Record<string, unknown>) => Promise<unknown> = async () => {
  throw new Error("not used in this test");
};

// The admin reports are read once (`useReportOnce`); here they answer like every other query.
jest.mock("../features/admin/useReportOnce", () => ({
  useReportOnce: (query: never, args: never) =>
    (jest.requireMock("convex/react") as { useQuery: (q: never, a: never) => unknown }).useQuery(query, args),
  useActionOnce: (query: never, args: never) =>
    (jest.requireMock("convex/react") as { useQuery: (q: never, a: never) => unknown }).useQuery(query, args),
}));

// Tex's basics on Growth ask Cloudflare through an action of their own (`adminPaneRender.test.ts` covers them);
// this file is about another tab, so they are left out of its calls.
jest.mock("../features/admin/TexBasics", () => ({ TexBasics: () => null }));

jest.mock("convex/react", () => {
  const { getFunctionName } = jest.requireActual<
    typeof import("convex/server")
  >("convex/server");
  const callable = (reference: never) => async (args: Record<string, unknown>) => {
    const name = getFunctionName(reference);
    mockCalls.push({ name, args });
    return mockCall(name, args);
  };
  return {
    useQuery: (reference: never, args: unknown) => {
      mockQueryArgs.set(getFunctionName(reference), args);
      return mockAnswers.get(getFunctionName(reference));
    },
    useAction: callable,
    useMutation: callable,
  };
});

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: () => {}, push: () => {}, back: () => {} }),
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AdminPane } from "../features/admin/AdminPane";

const roots: (() => void)[] = [];

afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  mockAnswers.clear();
  mockQueryArgs.clear();
  mockCalls.length = 0;
  mockCall = async () => {
    throw new Error("not used in this test");
  };
});

function mount(): void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, {
    onUncaughtError: () => {},
    onCaughtError: () => {},
  });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => {
    root.render(createElement(AdminPane));
  });
}

function find(testID: string): HTMLElement | null {
  return document.querySelector(`[data-testid="${testID}"]`);
}

function click(testID: string): void {
  const node = find(testID);
  if (node === null) throw new Error(`no control called ${testID}`);
  act(() => {
    node.click();
  });
}

/** A multi-line `TextField` renders as a `textarea` on the web. */
function type(testID: string, text: string): void {
  const field = find(testID);
  if (field === null) throw new Error(`no field called ${testID}`);
  act(() => {
    const proto =
      field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** See `contextIntroNotice.test.ts`: react-native-web measures the element. */
function setWidth(width: number): void {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 800, configurable: true });
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

const day = 86_400_000;
const waiting = [
  {
    id: "wl_one",
    email: "ada@example.test",
    status: "waiting",
    joinedAt: Date.UTC(2026, 8, 20),
    source: "login",
    useFor: "Notes for my research group",
    useForAt: null,
    admittedAt: null,
  },
  {
    id: "wl_two",
    email: "grace@example.test",
    status: "waiting",
    joinedAt: Date.UTC(2026, 8, 20) - day,
    source: "home",
    useFor: null,
    useForAt: null,
    admittedAt: null,
  },
  {
    id: "wl_three",
    email: "linus@example.test",
    status: "waiting",
    joinedAt: Date.UTC(2026, 8, 20) - 2 * day,
    source: "home",
    useFor: null,
    useForAt: null,
    admittedAt: null,
  },
];

describe.each([
  { layout: "phone", width: 390 },
  { layout: "desk", width: 1280 },
])("waitlist on a $layout", ({ layout, width }) => {
  beforeEach(() => {
    setWidth(width);
    mockAnswers.set("functions/admin:amIAdmin", true);
    mockAnswers.set("functions/admin:listSecrets", []);
    mockAnswers.set("functions/admin:listWaitlist", {
      rows: waiting,
      more: false,
      counts: { waiting: 3, admitted: 5 },
    });
  });

  test("each row names the landing page it came from, and the summary counts them", () => {
    mockAnswers.set("functions/admin:listWaitlist", {
      rows: [{ ...waiting[0], landing: "c" }, waiting[1]],
      more: false,
      counts: { waiting: 2, admitted: 0 },
    });
    mockAnswers.set("functions/admin:waitlistLandingCounts", [
      { landing: "a", joined: 1, admitted: 0 },
      { landing: "c", joined: 1, admitted: 0 },
    ]);
    mount();
    click("admin-tab-waitlist");
    expect(find("admin-waitlist-row-wl_one")?.textContent).toContain("page c");
    expect(find("admin-waitlist-row-wl_two")?.textContent).not.toContain("page");
    expect(find("admin-waitlist-landing")?.textContent).toBe("Joined from: a 1 · c 1");
    expect(find("admin-waitlist-ads")).toBeNull();
  });

  test("a row an ad sent names the ad, and the summary counts each page and ad", () => {
    mockAnswers.set("functions/admin:listWaitlist", {
      rows: [{ ...waiting[0], landing: "b", campaign: "meta / spring" }, waiting[1]],
      more: false,
      counts: { waiting: 2, admitted: 0 },
    });
    mockAnswers.set("functions/admin:waitlistLandingCounts", [
      { landing: "a", joined: 2, admitted: 0 },
      { landing: "b", joined: 1, admitted: 0 },
      { landing: "b", campaign: "meta / spring", joined: 3, admitted: 1 },
    ]);
    mount();
    click("admin-tab-waitlist");
    expect(find("admin-waitlist-row-wl_one")?.textContent).toContain("page b · meta / spring");
    expect(find("admin-waitlist-landing")?.textContent).toBe("Joined from: a 2 · b 4");
    expect(find("admin-waitlist-ads")?.textContent).toBe("From ads: b meta / spring 3");
  });

  test("rows render, with the answer or a dash", () => {
    mount();
    click("admin-tab-waitlist");
    expect(find("admin-waitlist-filter-waiting")?.textContent).toBe("Waiting 3");
    expect(find("admin-waitlist-filter-admitted")?.textContent).toBe("Let in 5");
    const first = find("admin-waitlist-row-wl_one")?.textContent ?? "";
    expect(first).toContain("ada@example.test");
    expect(first).toContain("Notes for my research group");
    expect(first).toContain("20 Sep");
    // A dash in the table's column; on a phone the line is left out instead.
    const second = find("admin-waitlist-row-wl_two")?.textContent ?? "";
    if (layout === "desk") expect(second).toContain("—");
    else expect(second).not.toContain("—");
  });

  test("Let in on a row lets in that row, and says so", async () => {
    mount();
    click("admin-tab-waitlist");
    mockCall = async () => ({ changed: 1 });
    click("admin-waitlist-admit-wl_two");
    await settle();
    expect(mockCalls).toEqual([
      { name: "functions/admin:admitWaitlist", args: { ids: ["wl_two"] } },
    ]);
    expect(find("admin-waitlist-outcome")?.textContent).toContain(
      "Let 1 person in. They'll get an email, or a text if they joined by phone.",
    );
  });

  test("bulk Remove removes the selection and nothing else", async () => {
    mount();
    click("admin-tab-waitlist");
    expect(find("admin-waitlist-bulk")).toBeNull();
    click("admin-waitlist-pick-wl_one");
    click("admin-waitlist-pick-wl_three");
    expect(find("admin-waitlist-bulk")?.textContent).toContain("2 selected");
    mockCall = async () => ({ changed: 2 });
    click("admin-waitlist-bulk-remove");
    await settle();
    expect(mockCalls).toEqual([
      { name: "functions/admin:removeFromWaitlist", args: { ids: ["wl_one", "wl_three"] } },
    ]);
    expect(find("admin-waitlist-outcome")?.textContent).toContain("Removed 2 people.");
    // The selection is spent once it has been acted on.
    expect(find("admin-waitlist-bulk")).toBeNull();
  });

  test("Add emails lets them in and names what was not an address", async () => {
    mount();
    click("admin-tab-waitlist");
    click("admin-waitlist-add-open");
    type("admin-waitlist-add-emails", "new@example.test, not-an-email\nother@example.test");
    mockCall = async () => ({ changed: 2, invalid: ["not-an-email"] });
    click("admin-waitlist-add-submit");
    await settle();
    expect(mockCalls).toEqual([
      {
        name: "functions/admin:addToWaitlist",
        args: { emails: "new@example.test, not-an-email\nother@example.test" },
      },
    ]);
    expect(find("admin-waitlist-add")).toBeNull();
    const said = find("admin-waitlist-outcome")?.textContent ?? "";
    expect(said).toContain("Let 2 people in. They'll get an email, or a text if they joined by phone.");
    expect(said).toContain("Not an email or a phone with its country code, so skipped: not-an-email.");
  });

  test("Never told shows only while someone is untold, and Text them texts them", async () => {
    mount();
    click("admin-tab-waitlist");
    expect(find("admin-waitlist-untold")).toBeNull();
    roots.pop()!();
    mockAnswers.set("functions/admin:untoldPhoneWaitlist", 3);
    mount();
    click("admin-tab-waitlist");
    expect(find("admin-waitlist-untold")?.textContent).toContain(
      "3 people let in by phone before we sent texts never heard they're in.",
    );
    mockCall = async () => ({ texted: 3, left: 0 });
    click("admin-waitlist-untold-text");
    await settle();
    expect(mockCalls).toEqual([{ name: "functions/admin:textUntoldPhoneWaitlist", args: {} }]);
    expect(find("admin-waitlist-outcome")?.textContent).toContain("Texted 3 people that they're in.");
  });

  test("the signup-alerts switch names the address and turns alerts on", async () => {
    mockAnswers.set("functions/admin:getSignupAlerts", { on: false, email: "staff@example.test" });
    mount();
    click("admin-tab-waitlist");
    expect(find("admin-signup-alerts")?.textContent).toContain("sent to staff@example.test");
    mockCall = async () => ({ on: true, email: "staff@example.test" });
    click("admin-signup-alerts-switch");
    await settle();
    expect(mockCalls).toEqual([{ name: "functions/admin:setSignupAlerts", args: { on: true } }]);
  });

  test("searching answers asks the server, marks the term and says how many", async () => {
    jest.useFakeTimers();
    try {
      mount();
      click("admin-tab-waitlist");
      expect(mockQueryArgs.get("functions/admin:listWaitlist")).toEqual({ status: "waiting" });
      expect(find("admin-waitlist-filter-sentence")).toBeNull();
      type("admin-waitlist-search", "research");
      // Not on every keystroke: the server scans for each search.
      expect(mockQueryArgs.get("functions/admin:listWaitlist")).toEqual({ status: "waiting" });
      mockAnswers.set("functions/admin:listWaitlist", {
        rows: [{ ...waiting[0], useForAt: Date.now() - 2 * 3_600_000 }],
        more: false,
        counts: { waiting: 3, admitted: 5 },
        filter: { matches: 1, capped: false },
      });
      act(() => {
        jest.advanceTimersByTime(300);
      });
      expect(mockQueryArgs.get("functions/admin:listWaitlist")).toEqual({ status: "waiting", search: "research" });
      expect(find("admin-waitlist-filter-sentence")?.textContent).toBe("1 person mentions “research”");
      const row = find("admin-waitlist-row-wl_one")?.textContent ?? "";
      expect(row).toContain("Notes for my research group");
      expect(row).toContain("edited 2h ago");
      expect(find("admin-waitlist-row-wl_two")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test("Answered only asks for answered rows and counts them against the list", () => {
    mount();
    click("admin-tab-waitlist");
    mockAnswers.set("functions/admin:listWaitlist", {
      rows: [waiting[0]],
      more: false,
      counts: { waiting: 3, admitted: 5 },
      filter: { matches: 1, capped: false },
    });
    click("admin-waitlist-answered");
    expect(mockQueryArgs.get("functions/admin:listWaitlist")).toEqual({ status: "waiting", answered: true });
    expect(find("admin-waitlist-filter-sentence")?.textContent).toBe("1 of 3 answered");
  });

  test("a search nothing matches says so and clears", () => {
    jest.useFakeTimers();
    try {
      mount();
      click("admin-tab-waitlist");
      mockAnswers.set("functions/admin:listWaitlist", {
        rows: [],
        more: false,
        counts: { waiting: 3, admitted: 5 },
        filter: { matches: 0, capped: false },
      });
      type("admin-waitlist-search", "zebra");
      act(() => {
        jest.advanceTimersByTime(300);
      });
      expect(find("admin-waitlist-no-match")?.textContent).toContain("No answers mention “zebra”.");
      expect(find("admin-waitlist-empty")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
