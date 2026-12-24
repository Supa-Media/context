/**
 * @jest-environment jsdom
 *
 * Settings › Website (the domain card), mounted in every state it can be in.
 *
 * What this holds: an owner sees the records and every control, a member sees
 * the address and no control at all (absent, not disabled), a domain paused
 * before Context became free (2026-10-20) says so plainly with no button and
 * no Premium, and the removal warning says that nothing is deleted. The copy itself is held in `domain.test.ts`.
 */

import { Platform } from "react-native";
import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { DomainPanel } from "../features/console/settings/panels/DomainPanel";
import type { DomainSettings, DomainView } from "../features/console/domain/domain";
import type { DomainActions, DomainPanelView } from "../features/console/domain/useDomain";

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

function mount(view: DomainPanelView): HTMLElement {
  return mountWithRerender(view).container;
}

function mountWithRerender(view: DomainPanelView) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const render = (next: DomainPanelView) =>
    act(() => {
      root.render(createElement(DomainPanel, { view: next, handle: "acme" }));
    });
  render(view);
  return { container, render };
}

const actions = (): DomainActions => ({
  connect: jest.fn(async () => {}) as DomainActions["connect"],
  checkNow: jest.fn(async () => {}) as DomainActions["checkNow"],
  setHomepage: jest.fn(async () => {}) as DomainActions["setHomepage"],
  remove: jest.fn(async () => {}) as DomainActions["remove"],
  lookup: jest.fn(async () => ({ ok: false as const, message: "" })) as DomainActions["lookup"],
  emailSteps: jest.fn(async () => {}) as DomainActions["emailSteps"],
});

const pending = (over: Partial<DomainView> = {}): DomainView => ({
  id: "d1",
  hostname: "docs.acme.com",
  apex: false,
  status: "pending",
  stage: "ownership",
  ownershipVerified: false,
  routingVerified: false,
  httpsReady: false,
  problem: null,
  homeSlug: null,
  checkedAt: Date.now() - 20_000,
  checkingSince: Date.now() - 60_000,
  oneClick: null,
  www: null,
  zone: null,
  dnsHost: null,
  hints: [],
  forwarding: null,
  stepsSent: null,
  records: [
    { purpose: "routing", type: "CNAME", name: "docs.acme.com", host: "docs", value: "customers.context.lc", done: false },
    {
      purpose: "ownership",
      type: "TXT",
      name: "_context.docs.acme.com",
      host: "_context.docs",
      value: "context-verification=0123456789abcdef0123456789abcdef",
      done: true,
    },
  ],
  ...over,
});

const settings = (over: Partial<DomainSettings> = {}): DomainSettings => ({
  available: true,
  paying: true,
  canManage: true,
  domain: null,
  ...over,
});

const byTest = (root: HTMLElement, id: string) => root.querySelector(`[data-testid="${id}"]`);

describe("DomainPanel", () => {
  test("an owner with Premium and no domain gets one field and one button", () => {
    const root = mount({ settings: settings(), failed: false, homepageChoices: [], actions: actions() });
    expect(byTest(root, "domain-input")).toBeNull();
    act(() => (byTest(root, "domain-open") as HTMLElement).click());
    expect(byTest(root, "domain-input")).not.toBeNull();
    expect(root.textContent).toContain("Connect");
    expect(root.textContent).not.toContain("Only an owner");
  });

  test("a workspace without the feature on (dormant while Context is free) gets no form and nothing to press", () => {
    const root = mount({ settings: settings({ paying: false }), failed: false, homepageChoices: [], actions: actions() });
    expect(byTest(root, "domain-input")).toBeNull();
    expect(root.textContent).not.toContain("See Premium");
    expect(root.querySelectorAll("button, [role=button]").length).toBe(0);
    expect(root.textContent).not.toMatch(/\$\d/);
  });

  test("while pending, an owner sees both records with a status each, and Check again", () => {
    const root = mount({
      settings: settings({ domain: pending() }),
      failed: false,
      homepageChoices: [],
      actions: actions(),
    });
    expect(byTest(root, "domain-pill")?.textContent).toBe("docs.acme.com · Add records");
    expect(byTest(root, "domain-record-routing")?.textContent).toContain("customers.context.lc");
    expect(byTest(root, "domain-record-routing-status")?.textContent).toBe("Not seen yet");
    expect(byTest(root, "domain-records-toggle")).toBeNull();
    expect(root.textContent).toContain("Check again");
    expect(root.textContent).toContain("Remove");
  });

  test("once the domain is proved theirs, it says nothing more is needed and folds the records", () => {
    const root = mount({
      settings: settings({ domain: pending({ ownershipVerified: true, stage: "routing" }) }),
      failed: false,
      homepageChoices: [],
      actions: actions(),
    });
    expect(byTest(root, "domain-pill")?.textContent).toBe("docs.acme.com · Connecting");
    expect(byTest(root, "domain-steps")?.getAttribute("aria-label")).toBe("Step 2 of 3: connected");
    expect(root.textContent).toContain("there's nothing more to do");
    expect(byTest(root, "domain-record-routing")).toBeNull();
    expect(byTest(root, "domain-records-toggle")?.textContent).toContain("Your DNS records");

    act(() => (byTest(root, "domain-records-toggle") as HTMLElement).click());
    expect(byTest(root, "domain-record-routing-status")?.textContent).toBe("Checking");
  });

  test("a live domain shows its address and the homepage, and no records", () => {
    const root = mount({
      settings: settings({
        domain: pending({ status: "active", stage: "live", ownershipVerified: true, routingVerified: true, httpsReady: true, homeSlug: "intake" }),
      }),
      failed: false,
      homepageChoices: [{ slug: "intake", title: "Intake form" }],
      actions: actions(),
    });
    expect(byTest(root, "domain-pill")?.textContent).toBe("docs.acme.com · Live");
    act(() => (byTest(root, "domain-open") as HTMLElement).click());
    expect(byTest(root, "domain-copy")).not.toBeNull();
    expect(root.textContent).toContain("/intake · Intake form");
    expect(byTest(root, "domain-record-routing")).toBeNull();
  });

  test("a live root domain says what its www. does, or the one record it still needs", () => {
    const live = { status: "active" as const, stage: "live" as const, ownershipVerified: true, routingVerified: true, httpsReady: true };
    const wwwRecord = { purpose: "www" as const, type: "CNAME", name: "www.acme.com", host: "www", value: "customers.context.lc", done: false };
    const waiting = mount({
      settings: settings({
        domain: pending({ ...live, hostname: "acme.com", apex: true, records: [wwwRecord], www: { hostname: "www.acme.com", live: false, stage: "routing", problem: null } }),
      }),
      failed: false,
      homepageChoices: [],
      actions: actions(),
    });
    act(() => (byTest(waiting, "domain-open") as HTMLElement).click());
    expect(byTest(waiting, "domain-www")?.textContent).toContain(
      "To send www.acme.com here too, add a CNAME for www pointing at customers.context.lc.",
    );

    const done = mount({
      settings: settings({
        domain: pending({ ...live, hostname: "acme.com", apex: true, records: [{ ...wwwRecord, done: true }], www: { hostname: "www.acme.com", live: true, stage: "live", problem: null } }),
      }),
      failed: false,
      homepageChoices: [],
      actions: actions(),
    });
    act(() => (byTest(done, "domain-open") as HTMLElement).click());
    expect(byTest(done, "domain-www")?.textContent).toContain("Live · www.acme.com sends visitors to acme.com.");
  });

  test("a live root whose www. certificate is still on its way says so, and can be checked again", () => {
    const live = { status: "active" as const, stage: "live" as const, ownershipVerified: true, routingVerified: true, httpsReady: true };
    const wwwRecord = { purpose: "www" as const, type: "CNAME", name: "www.acme.com", host: "www", value: "customers.context.lc", done: true };
    const owner = actions();
    const root = mount({
      settings: settings({
        domain: pending({
          ...live,
          hostname: "acme.com",
          apex: true,
          records: [wwwRecord],
          www: { hostname: "www.acme.com", live: false, stage: "https", problem: null },
        }),
      }),
      failed: false,
      homepageChoices: [],
      actions: owner,
    });
    expect(byTest(root, "domain-pill")?.textContent).toBe("acme.com · Live");
    act(() => (byTest(root, "domain-open") as HTMLElement).click());
    expect(byTest(root, "domain-www")?.textContent).toContain("Securing · ");
    expect(byTest(root, "domain-www")?.textContent).toContain("visitors who type it see a security error");
    expect(byTest(root, "domain-www")?.textContent).not.toContain("sends visitors");
    const check = byTest(root, "domain-check");
    expect(check).not.toBeNull();
    act(() => (check as HTMLElement).click());
    expect(owner.checkNow).toHaveBeenCalledTimes(1);
  });

  test("a member of a live domain gets no Check again", () => {
    const root = mount({
      settings: settings({
        canManage: false,
        domain: pending({ status: "active", stage: "live", ownershipVerified: true, routingVerified: true, httpsReady: true, records: [] }),
      }),
      failed: false,
      homepageChoices: [],
    });
    expect(byTest(root, "domain-check")).toBeNull();
  });

  test("a stuck domain says what to do, in our words", () => {
    const root = mount({
      settings: settings({ domain: pending({ problem: "TIMED_OUT" }) }),
      failed: false,
      homepageChoices: [],
      actions: actions(),
    });
    expect(byTest(root, "domain-pill")?.textContent).toBe("docs.acme.com · Needs attention");
    expect(root.textContent).toContain("We stopped checking");
  });

  test("a member sees the address and status, and nothing that changes it", () => {
    const root = mount({
      settings: settings({ canManage: false, domain: pending({ records: [] }) }),
      failed: false,
      homepageChoices: [],
    });
    expect(root.textContent).toContain("docs.acme.com");
    expect(root.textContent).toContain("Being set up by an owner");
    // The one press folds the row again; nothing here checks, changes or removes the domain.
    expect([...root.querySelectorAll("button, [role=button]")].map((node) => node.getAttribute("data-testid"))).toEqual(["domain-open"]);
  });

  test("a paused domain promises that nothing was deleted", () => {
    const root = mount({
      settings: settings({ paying: false, domain: pending({ status: "suspended" }) }),
      failed: false,
      homepageChoices: [],
      actions: actions(),
    });
    expect(byTest(root, "domain-pill")?.textContent).toBe("docs.acme.com · Paused");
    act(() => (byTest(root, "domain-open") as HTMLElement).click());
    expect(root.textContent).toContain(
      "isn't serving right now. Your links still work at context.lc, and nothing has been deleted.",
    );
    // Context is free: no plan to turn back on, and no button that opens one.
    expect(root.textContent).not.toMatch(/Premium|turn.*back on/i);
    expect(root.textContent).not.toContain("Open Premium");
  });

  test("a deployment without domains says so and offers nothing", () => {
    const root = mount({ settings: settings({ available: false }), failed: false, homepageChoices: [], actions: actions() });
    expect(byTest(root, "domain-unavailable")).not.toBeNull();
    expect(byTest(root, "domain-input")).toBeNull();
  });

  describe("one-click setup at the DNS provider", () => {
    const oneClick = { provider: "GoDaddy", url: "https://dcc.provider.example/apply?x=1" };

    test("leads with the provider's button and folds the records away", () => {
      const root = mount({
        settings: settings({ domain: pending({ oneClick }) }),
        failed: false,
        homepageChoices: [],
        actions: actions(),
      });
      expect(byTest(root, "domain-one-click")?.textContent).toBe("Set up with GoDaddy");
      expect(root.textContent).toContain("Your DNS is at GoDaddy.");
      expect(byTest(root, "domain-record-routing")).toBeNull();
      expect(byTest(root, "domain-records-toggle")?.textContent).toContain("1 of 2 found");

      act(() => (byTest(root, "domain-records-toggle") as HTMLElement).click());
      expect(byTest(root, "domain-record-routing")).not.toBeNull();
    });

    test("a link that arrives while the records are showing does not fold them", () => {
      const { container, render } = mountWithRerender({
        settings: settings({ domain: pending() }),
        failed: false,
        homepageChoices: [],
        actions: actions(),
      });
      expect(byTest(container, "domain-record-routing")).not.toBeNull();
      render({ settings: settings({ domain: pending({ oneClick }) }), failed: false, homepageChoices: [], actions: actions() });
      expect(byTest(container, "domain-one-click")).not.toBeNull();
      expect(byTest(container, "domain-record-routing")).not.toBeNull();
    });

    test("a stuck domain shows its records, whatever the provider offers", () => {
      const root = mount({
        settings: settings({ domain: pending({ oneClick, problem: "TIMED_OUT" }) }),
        failed: false,
        homepageChoices: [],
        actions: actions(),
      });
      expect(byTest(root, "domain-record-routing")).not.toBeNull();
    });

    test("once both records are found, the button and the records are gone", () => {
      const root = mount({
        settings: settings({
          domain: pending({ oneClick, ownershipVerified: true, routingVerified: true, stage: "https" }),
        }),
        failed: false,
        homepageChoices: [],
        actions: actions(),
      });
      expect(byTest(root, "domain-one-click")).toBeNull();
      expect(byTest(root, "domain-records-toggle")).toBeNull();
      expect(root.textContent).toContain("Your records are in.");
    });
  });
});

for (const os of ["ios", "android"] as const) {
  test(`${os} shows domain status without paid offers or reactivation instructions, as the web does`, () => {
    const before = Platform.OS;
    Object.defineProperty(Platform, "OS", { configurable: true, value: os });
    try {
      for (const domain of [null, pending({ status: "suspended" })]) {
        const root = mount({ settings: settings({ paying: false, domain }), failed: false, homepageChoices: [], actions: actions() });
        expect(root.textContent).not.toMatch(/Premium|turn.*back on/i);
        expect(root.querySelector('[data-testid="domain-upsell"]')).toBeNull();
        expect(root.textContent).toContain(domain === null ? "None · opens at context.lc/@acme" : "docs.acme.com · Paused");
      }
    } finally { Object.defineProperty(Platform, "OS", { configurable: true, value: before }); }
  });
}
