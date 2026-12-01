/**
 * What the money paths do when Stripe's deliveries come in an order nobody
 * chose, or a call to Stripe fails. Found by the state-machine audit
 * (2026-12-01): each test below failed before its fix.
 */

import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { asUser, seedAppSecret, setupTest } from "../fixtures.helpers";
import { STRIPE_API_KEY_SECRET, STRIPE_PRICE_ID_ENV_VAR } from "../../functions/lib/premium";
import {
  SIGNING_SECRET,
  FAKE_PRICE_ID,
  context,
  chooseBoth,
  postWebhook,
  checkoutCompleted,
  subscriptionEvent,
} from "./fixtures.helpers";

type T = ReturnType<typeof setupTest>;

async function paying(t: T, slug: string) {
  const { owner, workspaceId } = await context(t, slug);
  await chooseBoth(t, owner, workspaceId);
  const { sessionId } = await asUser(t, owner).mutation(api.functions.billing.startCheckout, { workspaceId });
  return { owner, workspaceId, sessionId };
}

async function statusOf(t: T, owner: Id<"users">, workspaceId: Id<"workspaces">) {
  return (await asUser(t, owner).query(api.functions.billing.status, { workspaceId })).status;
}

async function scheduledCancels(t: T) {
  const rows = await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
  return rows.filter((row) => row.name.includes("cancelSubscription")).map((row) => row.args[0] as { subscriptionId: string; attempt?: number });
}

describe("deliveries in an order nobody chose", () => {
  test("a cancellation is not undone by its own same-second update arriving after it", async () => {
    const t = setupTest();
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", SIGNING_SECRET);
    try {
      const { owner, workspaceId, sessionId } = await paying(t, "pair-reversed");
      await postWebhook(t, checkoutCompleted(sessionId));
      const sameSecond = 1_780_000_500;
      await postWebhook(t, subscriptionEvent({ id: "evt_del", type: "customer.subscription.deleted", created: sameSecond, status: "canceled" }));
      await postWebhook(t, subscriptionEvent({ id: "evt_upd", created: sameSecond, status: "active" }));
      expect(await statusOf(t, owner, workspaceId)).toBe("canceled");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("a cancellation that arrives before the checkout still ends the plan", async () => {
    const t = setupTest();
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", SIGNING_SECRET);
    try {
      const { owner, workspaceId, sessionId } = await paying(t, "cancel-first");
      const early = await postWebhook(t, subscriptionEvent({ id: "evt_del", type: "customer.subscription.deleted", created: 1_780_000_500, status: "canceled" }));
      expect(early.status).toBe(200);
      await postWebhook(t, checkoutCompleted(sessionId));
      expect(await statusOf(t, owner, workspaceId)).toBe("canceled");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("an early event for some other subscription is never applied", async () => {
    const t = setupTest();
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", SIGNING_SECRET);
    try {
      const { owner, workspaceId, sessionId } = await paying(t, "other-sub");
      await postWebhook(t, subscriptionEvent({ id: "evt_other", subscription: "sub_OTHER", created: 1_780_000_500, status: "canceled", type: "customer.subscription.deleted" }));
      await postWebhook(t, checkoutCompleted(sessionId));
      expect(await statusOf(t, owner, workspaceId)).toBe("active");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("a second subscription replaces the first, and the first is cancelled", async () => {
    const t = setupTest();
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", SIGNING_SECRET);
    try {
      const { owner, workspaceId, sessionId } = await paying(t, "second-sub");
      await postWebhook(t, checkoutCompleted(sessionId));
      // The card fails; the plan lapses to past_due and Upgrade is open again.
      await postWebhook(t, subscriptionEvent({ id: "evt_pd", created: 1_780_000_100, status: "past_due" }));
      const again = await asUser(t, owner).mutation(api.functions.billing.startCheckout, { workspaceId });
      await postWebhook(t, { ...checkoutCompleted(again.sessionId, { subscription: "sub_NEW" }), id: "evt_checkout_2", created: 1_780_000_200 });

      expect(await statusOf(t, owner, workspaceId)).toBe("active");
      const plan = await t.run(async (ctx) => await ctx.db.query("workspacePlans").first());
      expect(plan?.stripeSubscriptionId).toBe("sub_NEW");
      expect((await scheduledCancels(t)).map((c) => c.subscriptionId)).toEqual(["sub_FAKE"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

test("the new subscription is adopted even when the old one's last event is newer", async () => {
  // Ordering is per subscription: the old one's late news does not make the new checkout "older".
  const t = setupTest();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SIGNING_SECRET);
  try {
    const { owner, workspaceId, sessionId } = await paying(t, "adopt-older");
    await postWebhook(t, checkoutCompleted(sessionId));
    await postWebhook(t, subscriptionEvent({ id: "evt_pd", created: 1_780_000_300, status: "past_due" }));
    const again = await asUser(t, owner).mutation(api.functions.billing.startCheckout, { workspaceId });
    await postWebhook(t, { ...checkoutCompleted(again.sessionId, { subscription: "sub_NEW" }), id: "evt_checkout_2", created: 1_780_000_200 });
    const plan = await t.run(async (ctx) => await ctx.db.query("workspacePlans").first());
    expect(plan?.stripeSubscriptionId).toBe("sub_NEW");
    expect(plan?.status).toBe("active");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("an older checkout delivered late never replaces, or cancels, the newer subscription", async () => {
  // Two owners' checkouts, or a retry of the first one days later: the newest checkout wins,
  // and the older one's subscription is the one cancelled.
  const t = setupTest();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SIGNING_SECRET);
  try {
    const { owner, workspaceId, sessionId } = await paying(t, "late-old-checkout");
    await postWebhook(t, { ...checkoutCompleted(sessionId, { subscription: "sub_NEW" }), id: "evt_checkout_new", created: 1_780_000_200 });
    await postWebhook(t, { ...checkoutCompleted(sessionId, { subscription: "sub_OLD" }), id: "evt_checkout_old", created: 1_780_000_100 });
    const plan = await t.run(async (ctx) => await ctx.db.query("workspacePlans").first());
    expect(plan?.stripeSubscriptionId).toBe("sub_NEW");
    expect(await statusOf(t, owner, workspaceId)).toBe("active");
    expect((await scheduledCancels(t)).map((c) => c.subscriptionId)).toEqual(["sub_OLD"]);
  } finally {
    vi.unstubAllEnvs();
  }
});

describe("calls to Stripe", () => {
  test("a cancellation Stripe could not take right now is tried again", async () => {
    const t = setupTest();
    await seedAppSecret(t, STRIPE_API_KEY_SECRET, "sk_test_obviously_fake_key");
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 503, text: async () => "{}" }));
    try {
      await t.action(internal.functions.billingStripe.cancelSubscription, { subscriptionId: "sub_X" });
      expect(await scheduledCancels(t)).toEqual([{ subscriptionId: "sub_X", attempt: 1 }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("a cancellation Stripe refused for good is not", async () => {
    const t = setupTest();
    await seedAppSecret(t, STRIPE_API_KEY_SECRET, "sk_test_obviously_fake_key");
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 404, text: async () => "{}" }));
    try {
      await t.action(internal.functions.billingStripe.cancelSubscription, { subscriptionId: "sub_X" });
      expect(await scheduledCancels(t)).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("opening a checkout is idempotent at Stripe", async () => {
    const t = setupTest();
    const seen: Record<string, string>[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: { headers: Record<string, string> }) => {
      seen.push(init.headers);
      return { ok: true, status: 200, text: async () => JSON.stringify({ url: "https://checkout.invalid/s" }) };
    });
    try {
      await seedAppSecret(t, STRIPE_API_KEY_SECRET, "sk_test_obviously_fake_key");
      vi.stubEnv(STRIPE_PRICE_ID_ENV_VAR, FAKE_PRICE_ID);
      vi.stubEnv("APP_ORIGIN", "https://app.example.invalid");
      const { sessionId } = await paying(t, "idem");
      await t.action(internal.functions.billingStripe.createCheckoutSession, { sessionId });
      expect(seen[0]?.["Idempotency-Key"]).toBe(`checkout-${sessionId}`);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
