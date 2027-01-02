/**
 * @jest-environment jsdom
 */

/**
 * The staff console, actually rendered.
 *
 * `adminReport.test.ts` next door covers the arithmetic, and that is exactly
 * the coverage that lets whole limbs of this page be deleted with the suite
 * still green: `compositionOf` can be perfect while nothing calls it. These
 * are the four claims the screen itself makes, each of which is a rule from
 * the redesign rather than a rendering detail:
 *
 *  1. **A non-admin sees the app's ordinary dead link**, and none of the
 *     figures — the server refuses them too, but a screen that leaked one
 *     before the refusal landed would be a leak all the same. Nothing names
 *     the page before the check resolves.
 *  2. **A truncated census withholds the growth curves.** The notice alone is
 *     not the rule; drawing a cumulative line from an arbitrary slice of rows
 *     is, and it is the one that would survive a careless edit.
 *  3. **The tabs actually separate the errands.** The credential form must not
 *     be on the growth tab — that separation is the redesign, and a `show()`
 *     that returned everything would pass every other test in this repo.
 *  4. **Figures reach the screen**, so the census query being dropped or
 *     renamed is a red test rather than a page of zeroes.
 *
 * The Credentials tab's own rules — delete only on a confirmation, a value
 * that never outlives its write — are in `adminSecretsRender.test.ts`.
 *
 * The redesign (2026-09) replaced the old period caption and "Not found" with
 * the headline cards' split caption and `DeadLinkScreen`; the assertions on
 * those strings changed with it, and the rules they guard did not.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   the `census.truncated` guard around the curves removed        1
 *   `Console` rendering every section regardless of the tab       5
 *   `AdminPane` rendering the console for a non-admin             1
 *   `AdminChrome` drawn while `amIAdmin` is unresolved            1
 *   the Credentials count hard-wired to zero                      2
 *   the waitlist filter keeping every account                     1
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

/**
 * Whatever the pane asks for, answered from a table this file sets per test.
 *
 * Keyed by the Convex function's own name rather than by reference identity:
 * `api.functions.admin.usageReport` is a proxy and two reads of it are not
 * `===`, so a reference map would have silently answered `undefined` to
 * everything and rendered a page of loading states that still passed.
 */
const mockAnswers = new Map<string, unknown>();

jest.mock("convex/react", () => {
  const { getFunctionName } = jest.requireActual<
    typeof import("convex/server")
  >("convex/server");
  return {
    useQuery: (reference: never) =>
      mockAnswers.get(getFunctionName(reference)),
    // The Estate tab's encryption card reads through `useQueries`, so a
    // failed read is a value. Answered from the same table.
    useQueries: (spec: Record<string, { query: never }>) =>
      Object.fromEntries(
        Object.entries(spec).map(([key, request]) => [
          key,
          mockAnswers.get(getFunctionName(request.query)),
        ]),
      ),
    useAction: () => async () => {
      throw new Error("not used in this test");
    },
    useMutation: () => async () => {
      throw new Error("not used in this test");
    },
  };
});

// The reports are read once, not subscribed to (`useReportOnce`): answered
// from the same table, at once, so the page renders as it did under `useQuery`.
jest.mock("../features/admin/useReportOnce", () => {
  const { getFunctionName } = jest.requireActual<
    typeof import("convex/server")
  >("convex/server");
  return {
    useReportOnce: (reference: never) => mockAnswers.get(getFunctionName(reference)),
    useActionOnce: (reference: never) => mockAnswers.get(getFunctionName(reference)),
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
});

function mount(): HTMLElement {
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
  return container;
}

/*
  These look in the whole document rather than the mount point: the
  credential dialogs are `Modal`s, which react-native-web portals to the body.
*/
function find(testID: string): HTMLElement | null {
  return document.querySelector(`[data-testid="${testID}"]`);
}

function click(_container: HTMLElement, testID: string): void {
  const node = find(testID);
  if (node === null) throw new Error(`no control called ${testID}`);
  act(() => {
    node.click();
  });
}

function has(_container: HTMLElement, testID: string): boolean {
  return find(testID) !== null;
}

const WINDOW = ["2026-09-13", "2026-09-14"];

function points(counts: number[]) {
  return counts.map((count, index) => ({ day: WINDOW[index], count }));
}

function census(over: Record<string, unknown> = {}) {
  return {
    days: 2,
    window: WINDOW,
    truncated: false,
    accounts: {
      total: { count: 4, isFloor: false },
      added: points([1, 0]),
      cumulative: points([3, 4]),
      newInWindow: 1,
      newInPriorWindow: 0,
    },
    contexts: {
      total: { count: 7, isFloor: false },
      added: points([0, 2]),
      cumulative: points([5, 7]),
      newInWindow: 2,
      newInPriorWindow: 1,
      personal: 5,
      shared: 2,
      perAccount: 1.8,
      membersPerShared: 2.5,
    },
    storage: {
      managed: 2,
      customer: 3,
      unbound: 2,
      byProvider: [{ provider: "r2", managed: 2, customer: 1 }],
      byStatus: [{ status: "connected", count: 4 }],
    },
    plans: {
      paying: 2,
      pastDue: 1,
      canceled: 0,
      unresolved: 0,
      free: 4,
      mrrCents: 1_000,
      servingManagedStorage: 2,
      servingFastSearch: 1,
      provisioningRunning: 0,
      provisioningFailed: 0,
    },
    clients: [
      {
        clientId: "cid-desk",
        clientName: "A Desktop Client",
        active: 3,
        revoked: 1,
        contexts: 2,
        accounts: 2,
        lastUsedAt: Date.now(),
      },
    ],
    sources: {
      googleAccounts: 1,
      gmail: 1,
      calendar: 1,
      chat: 0,
      mailOpen: 0,
      mailAllowlisted: 2,
      obsidian: 1,
    },
    funnel: [
      { step: "signed-up", count: 4 },
      { step: "made-a-context", count: 3 },
      { step: "connected-storage", count: 2 },
      { step: "connected-a-client", count: 2 },
      { step: "paying", count: 2 },
    ],
    roster: [
      {
        joinedAt: Date.now() - 86_400_000,
        email: "someone@example.test",
        contexts: 2,
        owned: 2,
        connectedStorage: 1,
        clients: 1,
        plan: "active",
        lastSeenAt: Date.now(),
        aiSpendMicroUsd: 420_000,
        aiSpendPartial: false,
        letInAt: null,
      },
      {
        joinedAt: Date.now() - 2 * 86_400_000,
        email: "lettin@example.test",
        contexts: 0,
        owned: 0,
        connectedStorage: 0,
        clients: 0,
        plan: "none",
        lastSeenAt: null,
        aiSpendMicroUsd: 0,
        aiSpendPartial: false,
        letInAt: Date.now() - 3 * 86_400_000,
      },
    ],
    waitlist: {
      letIn: { count: 2, isFloor: false },
      signedUp: 1,
      funnel: [
        { step: "let-in", count: 2 },
        { step: "signed-up", count: 1 },
        { step: "made-a-context", count: 0 },
        { step: "connected-storage", count: 0 },
        { step: "connected-a-client", count: 0 },
        { step: "paying", count: 0 },
      ],
      notSignedUp: [{ email: "pending@example.test", letInAt: Date.now() - 3_600_000 }],
      notSignedUpTotal: 1,
    },
    ...over,
  };
}

function usage() {
  return {
    days: 2,
    window: WINDOW,
    series: [{ metric: "mcp.tool_call", points: points([4, 9]), total: 13 }],
    activeContexts: { points: points([1, 3]), distinctInWindow: 3 },
    totals: {
      workspaces: { count: 7, isFloor: false },
      users: { count: 4, isFloor: false },
    },
  };
}

function asAdmin(over: Record<string, unknown> = {}): void {
  mockAnswers.set("functions/admin:amIAdmin", true);
  mockAnswers.set("functions/admin:censusReport", census(over));
  mockAnswers.set("functions/admin:usageReport", usage());
  mockAnswers.set("functions/admin:listSecrets", []);
}

describe("who the page renders for", () => {
  test("the mock answers the queries the pane actually asks", () => {
    // Without this every test below would render loading states and pass.
    asAdmin();
    const container = mount();
    expect(has(container, "admin-stat-accounts")).toBe(true);
  });

  test("a non-admin sees the ordinary dead link and not one figure", () => {
    mockAnswers.set("functions/admin:amIAdmin", false);
    // Deliberately present, so this asserts the *screen* withholds them rather
    // than there being nothing to withhold.
    mockAnswers.set("functions/admin:censusReport", census());
    mockAnswers.set("functions/admin:usageReport", usage());
    mockAnswers.set("functions/admin:listSecrets", []);
    const container = mount();
    // The same screen as any address that does not exist — not a refusal
    // that confirms there is something here to be refused.
    expect(has(container, "dead-link")).toBe(true);
    expect(container.textContent).toContain("Link not found");
    expect(container.textContent).not.toContain("Staff console");
    expect(has(container, "admin-pane")).toBe(false);
    expect(has(container, "admin-stat-accounts")).toBe(false);
    expect(has(container, "admin-roster")).toBe(false);
    expect(has(container, "admin-tab-credentials")).toBe(false);
    expect(container.textContent).not.toContain("someone@example.test");
  });

  test("staff whose session owes an authenticator code get the code screen, and not one figure", () => {
    mockAnswers.set("functions/admin:amIAdmin", false);
    mockAnswers.set("functions/admin:censusReport", census());
    mockAnswers.set("functions/staffSecondFactor:myStaffFactor", {
      staff: true,
      enrolled: true,
      required: false,
      standing: "step_up",
    });
    const container = mount();
    expect(has(container, "staff-factor-gate")).toBe(true);
    expect(has(container, "staff-factor-code")).toBe(true);
    expect(has(container, "admin-stat-accounts")).toBe(false);
    expect(has(container, "dead-link")).toBe(false);
    mockAnswers.delete("functions/staffSecondFactor:myStaffFactor");
  });

  test("a stranger told nothing by the second factor still sees the dead link", () => {
    mockAnswers.set("functions/admin:amIAdmin", false);
    mockAnswers.set("functions/staffSecondFactor:myStaffFactor", { staff: false });
    const container = mount();
    expect(has(container, "dead-link")).toBe(true);
    expect(has(container, "staff-factor-gate")).toBe(false);
    mockAnswers.delete("functions/staffSecondFactor:myStaffFactor");
  });

  test("staff who have not enrolled get the console, with a one-line offer to set up", () => {
    asAdmin();
    mockAnswers.set("functions/staffSecondFactor:myStaffFactor", {
      staff: true,
      enrolled: false,
      required: false,
      standing: "open",
    });
    const container = mount();
    expect(has(container, "admin-stat-accounts")).toBe(true);
    expect(has(container, "staff-factor-offer")).toBe(true);
    mockAnswers.delete("functions/staffSecondFactor:myStaffFactor");
  });

  test("an unresolved check names nothing: no console, no refusal, no frame", () => {
    // `undefined` is not `false`. Flashing the dead link at an admin on every
    // cold load is one bug; drawing the console's title while the check is in
    // flight tells a non-admin what the page is, and is the other.
    mockAnswers.set("functions/admin:amIAdmin", undefined);
    const container = mount();
    expect(has(container, "dead-link")).toBe(false);
    expect(has(container, "admin-pane")).toBe(false);
    expect(container.textContent).not.toContain("Staff console");
    expect(container.textContent).not.toContain("Credentials");
    expect(has(container, "admin-stat-accounts")).toBe(false);
  });
});

describe("growth is what the page opens on", () => {
  beforeEach(() => asAdmin());

  test("the headline figures reach the screen", () => {
    const container = mount();
    const text = container.textContent ?? "";
    expect(text).toContain("Accounts");
    expect(text).toContain("Paying contexts");
    // Contexts outnumber accounts, which is the fact this page was asked for.
    expect(text).toContain("Contexts each1.8");
    // The phone's shorter label, or the full one: jsdom has no width.
    expect(text).toMatch(/(Members per shared|Per shared)2\.5/);
    // $10, from two paying contexts at the one price.
    expect(text).toContain("$10 a month");
  });

  test("Tex's basics sit above Growth, the card tex.lc/admin draws (Dev2, 2026-11-11)", () => {
    // Sabotage: drop `<TexBasics />` from `AdminPane.tsx` → this fails.
    const container = mount();
    const card = container.querySelector('[data-testid="admin-tex-basics"]');
    expect(card?.textContent).toContain("The basics");
    expect(container.querySelector('[data-testid="tex-dashboard-basics-window"]')).not.toBeNull();
  });

  test("the period comparison is absolute, not a percentage", () => {
    const container = mount();
    const text = container.textContent ?? "";
    expect(text).toContain("1 new in 2 days");
    expect(text).toContain("+1 on the 2 before");
    expect(text).not.toMatch(/\d%/);
  });

  test("the arrival facts come from the window the census sent", () => {
    // One arrival, on the first of two days: one day of two, and yesterday.
    const container = mount();
    const text = container.textContent ?? "";
    expect(text).toMatch(/(Days with arrivals|Arrival days)1 of 2/);
    expect(text).toContain("Last arrivalyesterday");
  });

  test("needs a nudge reads the roster person by person", () => {
    asAdmin({
      roster: [
        { joinedAt: 1, email: "a@example.test", contexts: 1, owned: 1, connectedStorage: 0, clients: 0, plan: "none", lastSeenAt: null, aiSpendMicroUsd: 0, aiSpendPartial: false },
        { joinedAt: 2, email: "b@example.test", contexts: 1, owned: 1, connectedStorage: 1, clients: 1, plan: "past_due", lastSeenAt: 2, aiSpendMicroUsd: 0, aiSpendPartial: false },
      ],
    });
    const container = mount();
    expect(find("admin-nudge-storage")?.textContent).toContain("No storage connected1");
    expect(find("admin-nudge-client")?.textContent).toContain("No client connected1");
    expect(find("admin-nudge-seen")?.textContent).toContain("Never came back1");
    expect(find("admin-nudge-due")?.textContent).toContain("Payment past due1");
    expect(container.textContent).toContain("of the 2 newest");
  });

  test("the curves, the funnel and the roster are all drawn", () => {
    const container = mount();
    expect(has(container, "admin-curve-accounts")).toBe(true);
    expect(has(container, "admin-curve-contexts")).toBe(true);
    expect(has(container, "admin-funnel")).toBe(true);
    expect(has(container, "admin-roster")).toBe(true);
    expect(container.textContent).toContain("someone@example.test");
  });

  test("the roster shows each account's AI spend for the census window", () => {
    const container = mount();
    const roster = find("admin-roster")?.textContent ?? "";
    expect(roster).toContain("$0.42");
    // The table's header, or the phone row's fact: either way, the window.
    expect(roster).toMatch(/AI \(2d\)|AI \$0\.42 \(2d\)/);
    expect(container.textContent).not.toContain("NaN");
  });

  test("somebody let in from the waitlist is listed before they sign up", () => {
    // Dev2, 2026-10-07: letting somebody in writes no account, so a roster of
    // accounts alone looked as if nobody had been let in.
    const container = mount();
    expect(has(container, "admin-roster-not-signed-up")).toBe(true);
    const roster = find("admin-roster")?.textContent ?? "";
    expect(roster).toContain("pending@example.test");
    expect(roster).toContain("1 let in, not signed up");
  });

  test("the waitlist filter narrows the funnel, the nudges and the roster", () => {
    const container = mount();
    expect(find("admin-audience-waitlist")?.textContent).toContain("From the waitlist 2");
    click(container, "admin-audience-waitlist");
    const funnel = find("admin-funnel")?.textContent ?? "";
    expect(funnel).toContain("Let in from the waitlist");
    const roster = find("admin-roster")?.textContent ?? "";
    expect(roster).toContain("lettin@example.test");
    expect(roster).toContain("pending@example.test");
    expect(roster).not.toContain("someone@example.test");
    expect(container.textContent).toContain("of the 1 newest");

    click(container, "admin-audience-everyone");
    expect(find("admin-roster")?.textContent ?? "").toContain("someone@example.test");
  });

  test("the credential form is NOT here", () => {
    // The split is the redesign. A page that renders everything at once passes
    // every other assertion in this file.
    const container = mount();
    expect(has(container, "admin-secret-value")).toBe(false);
    expect(has(container, "admin-storage")).toBe(false);
  });
});

describe("a census that stopped counting", () => {
  test("says so, and withholds the curves rather than drawing a partial one", () => {
    // The rule, not the notice. A cumulative line missing an arbitrary slice
    // of its rows is a different and wrong shape, not a rough one.
    asAdmin({ truncated: true });
    const container = mount();
    expect(has(container, "admin-census-truncated")).toBe(true);
    expect(has(container, "admin-curve-accounts")).toBe(false);
    expect(has(container, "admin-curve-contexts")).toBe(false);
    // The snapshot figures stay: they are floors, which is still an answer.
    expect(has(container, "admin-stat-accounts")).toBe(true);
    expect(has(container, "admin-funnel")).toBe(true);
  });

  test("an untruncated census draws them and says nothing", () => {
    asAdmin();
    const container = mount();
    expect(has(container, "admin-census-truncated")).toBe(false);
    expect(has(container, "admin-curve-accounts")).toBe(true);
  });
});

describe("the tabs separate the errands", () => {
  beforeEach(() => asAdmin());

  test("estate carries storage, plans, clients and sources — and growth leaves", () => {
    const container = mount();
    click(container, "admin-tab-estate");
    expect(has(container, "admin-storage")).toBe(true);
    expect(has(container, "admin-plans")).toBe(true);
    expect(has(container, "admin-clients")).toBe(true);
    expect(has(container, "admin-sources")).toBe(true);
    expect(has(container, "admin-roster")).toBe(false);
    expect(container.textContent).toContain("A Desktop Client");
  });

  test("managed and customer-owned storage are both named", () => {
    const container = mount();
    click(container, "admin-tab-estate");
    const text = container.textContent ?? "";
    expect(text).toContain("Managed by us");
    expect(text).toContain("Customer's own bucket");
    expect(text).toContain("Cloudflare R2");
  });

  test("activity carries the counters and not the census", () => {
    const container = mount();
    click(container, "admin-tab-activity");
    expect(has(container, "admin-metric-mcp.tool_call")).toBe(true);
    expect(has(container, "admin-active")).toBe(true);
    expect(has(container, "admin-stat-accounts")).toBe(false);
  });

  test("token counters draw the Token usage panel, never Events rows", () => {
    mockAnswers.set("functions/admin:usageReport", {
      ...usage(),
      series: [
        { metric: "mcp.tool_call", points: points([4, 9]), total: 13 },
        { metric: "mcp.calls.claude", points: points([2, 4]), total: 6 },
        { metric: "mcp.request_tokens.claude", points: points([100, 200]), total: 300 },
        { metric: "mcp.response_tokens.claude", points: points([1000, 3000]), total: 4000 },
      ],
    });
    const container = mount();
    click(container, "admin-tab-activity");
    expect(has(container, "admin-tokens")).toBe(true);
    expect(has(container, "admin-tokens-per-call")).toBe(true);
    expect(has(container, "admin-tokens-agent-claude")).toBe(true);
    // The counts are estimates, and the panel says so (Billy for Sayo, 2026-12-05).
    expect(container.textContent).toContain("Tokens into Context (estimated)");
    expect(container.textContent).toContain("Tokens out of Context (estimated)");
    expect(has(container, "admin-metric-mcp.tool_call")).toBe(true);
    expect(has(container, "admin-metric-mcp.calls.claude")).toBe(false);
    expect(has(container, "admin-metric-mcp.response_tokens.claude")).toBe(false);
    // An agent with no traffic gets no table row.
    expect(has(container, "admin-tokens-agent-gemini")).toBe(false);
  });

  test("no token traffic is an empty state, not zeros", () => {
    const container = mount();
    click(container, "admin-tab-activity");
    expect(container.textContent).toContain("No token usage yet");
  });

  test("credentials carries the form and no figures", () => {
    const container = mount();
    click(container, "admin-tab-credentials");
    // The form is a dialog now, behind "Add credential" — not open above the
    // list on every visit.
    expect(has(container, "admin-secret-value")).toBe(false);
    click(container, "admin-secret-add");
    expect(has(container, "admin-secret-value")).toBe(true);
    expect(has(container, "admin-stat-accounts")).toBe(false);
    expect(has(container, "admin-storage")).toBe(false);
  });

  test("the chosen window survives a tab change", () => {
    const container = mount();
    click(container, "admin-window-7");
    click(container, "admin-tab-activity");
    // Still offered, and still the one that was picked — re-choosing the
    // period every time you cross a tab is not a feature.
    expect(find("admin-window-7")?.getAttribute("aria-checked")).toBe("true");
    expect(find("admin-window-30")?.getAttribute("aria-checked")).toBe("false");
  });

  test("the credentials tab counts the known names not set, from any tab", () => {
    const container = mount();
    expect(find("admin-tab-credentials")?.getAttribute("aria-label")).toBe("Credentials, 5 not set");
    click(container, "admin-tab-estate");
    expect(find("admin-tab-credentials")?.getAttribute("aria-label")).toBe("Credentials, 5 not set");
  });
});

describe("an early deployment", () => {
  test("nobody yet is one calm card that points at credentials", () => {
    asAdmin({
      accounts: {
        total: { count: 0, isFloor: false },
        added: points([0, 0]),
        cumulative: points([0, 0]),
        newInWindow: 0,
        newInPriorWindow: 0,
      },
      roster: [],
    });
    const container = mount();
    expect(container.textContent).toContain("Nobody has signed up yet");
    expect(has(container, "admin-funnel")).toBe(false);
    click(container, "admin-empty-credentials");
    expect(has(container, "admin-secret-add")).toBe(true);
  });
});
