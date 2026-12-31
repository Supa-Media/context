/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

/*
  Same boundary as `onboardingManaged.test.ts`: the storage choice reaches for
  a Convex client, and there is no backend behind
  a step being asked what it draws.
*/
jest.mock("convex/react", () => ({
  useAction: () => async () => undefined,
  useMutation: () => async () => undefined,
  useQuery: () => undefined,
  useQueries: () => ({}),
  useConvex: () => undefined,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { WorkspaceStorageStepBody } from "../features/workspace/steps/WorkspaceStorageStep";
import { WORKSPACE_AFTER_PAY } from "../features/workspace/create";
import { FIRST_RUN_AFTER_PAY } from "../features/onboarding/steps/ManagedConfirm";
import { EXPORT_PROMISE, type PremiumStatus } from "../features/console/settings/panels/premium";
import type { ManagedOffer } from "../features/onboarding/useManagedOffer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

/** A deployment that sells: the priced path, dormant while Context is free. */
const status: PremiumStatus = {
  free: false,
  status: "none",
  selected: { managedStorage: true, fastSearch: false },
  active: { managedStorage: false, fastSearch: false },
  canManage: true,
  configured: true,
  priceCents: 500,
  currency: "usd",
  interval: "month",
  ceilingBytes: 50_000_000_000,
  storageIsManaged: false,
  managedStorageAvailable: true,
};

function offer(over: Partial<ManagedOffer> = {}): ManagedOffer {
  return {
    available: true,
    price: "$5 a month",
    status,
    mode: "choose",
    session: "choosing",
    paid: false,
    slow: false,
    choose: () => {},
    back: () => {},
    toggle: () => {},
    proceed: () => {},
    retry: () => {},
    free: null,
    startedFree: false,
    startFree: () => {},
    startingFree: false,
    ours: null,
    selling: true,
    ...over,
  };
}

function mount(managed: ManagedOffer): HTMLElement {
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
    root.render(
      createElement(WorkspaceStorageStepBody, {
        slug: "acme",
        managed,
        onSkip: () => {},
      }),
    );
  });
  return container;
}

describe("Context Cloud setup", () => {
  test("starts included storage automatically without asking for credentials or a payment", () => {
    const start = jest.fn();
    const container = mount(offer({ selling: false, ours: { onChoose: start } }));
    expect(start).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="choose-own-storage"]')).toBeNull();
    expect(container.textContent).not.toMatch(/bucket|Premium|\$5/i);
  });

  test("a failed setup retries provisioning without offering a bucket", () => {
    const retry = jest.fn();
    const container = mount(offer({
      mode: "settling", retry,
      provisionFailure: { title: "Couldn’t start", body: "Try again.", canRetry: true },
    }));
    expect(container.textContent).not.toMatch(/bucket|S3/i);
    act(() => container.querySelector<HTMLElement>('[data-testid="workspace-cloud-retry"]')!.click());
    expect(retry).toHaveBeenCalledTimes(1);
  });

  test("only offers payment on a selling deployment that can provide it", () => {
    const choose = jest.fn();
    const container = mount(offer({ choose }));
    expect(container.textContent).toContain("$5 a month");
    expect(choose).not.toHaveBeenCalled();
    act(() => container.querySelector<HTMLElement>('[data-testid="choose-managed"]')!.click());
    expect(choose).toHaveBeenCalledTimes(1);
    const unavailable = mount(offer({ available: false }));
    expect(unavailable.textContent).not.toMatch(/bucket|\$5/i);
    expect(unavailable.querySelector('[data-testid="workspace-storage-skip"]')).not.toBeNull();
  });
});

describe("the screen before Stripe, in this flow", () => {
  const confirming = () => mount(offer({ mode: "confirm" }));

  test("names the workspace as the billable unit, not the person", () => {
    const words = confirming().textContent ?? "";
    expect(words).toContain("@acme");
    expect(words).toContain("nothing else");
  });

  test("states the price and the promise that is never conditional", () => {
    const words = confirming().textContent ?? "";
    expect(words).toContain("$5 a month");
    expect(words).toContain(EXPORT_PROMISE);
  });

  /**
   * The one sentence this flow cannot borrow. `origin: "settings"` sends the
   * return to `/console/@acme?settings=premium`, so "back here" would be a
   * promise the redirect does not keep — and the two remaining steps of this
   * flow are skipped by the trip, which is what the sequence has to say.
   */
  test("says where the payment actually returns to", () => {
    const words = confirming().textContent ?? "";
    for (const line of WORKSPACE_AFTER_PAY) expect(words).toContain(line);
    expect(words).toContain("settings");
    expect(words).not.toContain(FIRST_RUN_AFTER_PAY[0]);
  });
});
