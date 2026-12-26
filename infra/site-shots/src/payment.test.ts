/**
 * A page with a card typed on it belongs to one payment (`payment.ts`), on the real route, ledger and lease.
 *
 * Sabotage these and a test here fails:
 *   1. `settlePayment` not called, or called before the lease -> "another payment" / "waits for the lease".
 *   2. `claimPayment` after the steps run -> "is kept before any part of the card is typed".
 *   3. `remember` writing a session without its payment -> "keeps its payment through later calls".
 *   4. A failed stop or a failed forget let through -> "can't be ended".
 *   5. The unreadable record let through for a click -> "can't be read".
 */
import { describe, expect, it } from "vitest";
import { BrowseLedger, type OwnedSession } from "./browserUseLedger";
import { browseOnBrowserUse, browserUseCdp, type Drive } from "./browserUseRoute";
import { onlyLooks, paymentOf } from "./payment";
import { OWNER, fakeIdle, kv, ledgerEnv, page } from "./browserUseTestKit";

const ONE = "payment-one";
const TWO = "payment-two";
const CARD = { do: "fill", ref: 1, value: "4242424242424242", origin: "https://shop.example", field: "cc-number" };
const PAY = { do: "click", ref: 9 };
const OPEN = { do: "goto", url: "https://shop.example/pay" };

/** A vendor whose browsers are numbered, and a drive that records which browser ran which steps. */
function world({ stopFails = false } = {}) {
  const store = kv();
  const book = new BrowseLedger(store);
  const ran: Array<{ browser: string; steps: string[]; payment: string | undefined }> = [];
  const stopped: string[] = [];
  let made = 0;
  const state = { stopFails };
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/billing/account")) return Response.json({ totalCreditsBalanceUsd: 10 });
    if (method === "POST") {
      made += 1;
      const id = `${made}`.repeat(8) + "-1111-1111-1111-111111111111";
      return Response.json({ id, cdpUrl: `wss://s1.cdp.browser-use.com/${id}` }, { status: 201 });
    }
    if (method === "PATCH") {
      if (state.stopFails) return new Response("down", { status: 503 });
      stopped.push(url.split("/").at(-1)!.slice(0, 1));
      return Response.json({ ok: true });
    }
    return Response.json({ status: "stopped", browserCost: "0.01", proxyCost: "0", proxyUsedMb: "0" });
  }) as typeof fetch;
  const env = { ...ledgerEnv(book), BROWSER_IDLE: fakeIdle() };
  const drive: Drive = async (session, body) => {
    const steps = (body as { steps: Array<{ do: string }> }).steps.map((step) => step.do);
    ran.push({ browser: session.id.slice(0, 1), steps, payment: (await book.recall(OWNER))?.payment });
    return { ...page, ran: steps.map((step) => ({ do: step, ok: true })) };
  };
  const browse = (steps: unknown[], extra: Record<string, unknown> = {}, path = "/browse") =>
    browseOnBrowserUse(env, path, { owner: OWNER, steps, ...extra }, fetcher, drive);
  return { env, book, store, ran, stopped, state, browse, fetcher, drive };
}

/** The checkout open and the card typed on it, for `payment`. */
async function filled(payment: string | undefined = ONE, options = {}) {
  const w = world(options);
  await w.browse([OPEN], payment ? { payment } : {});
  expect((await w.browse([CARD], payment ? { payment } : {})).status).toBe(200);
  return w;
}

describe("a page with a card typed on it", () => {
  it("is kept before any part of the card is typed", async () => {
    const w = await filled();
    expect(w.ran.at(-1)).toEqual({ browser: "1", steps: ["fill"], payment: ONE });
  });

  it("goes on being driven by its own payment", async () => {
    const w = await filled();
    expect((await w.browse([PAY], { payment: ONE })).status).toBe(200);
    expect(w.ran.at(-1)?.browser).toBe("1");
    expect(w.stopped).toEqual([]);
  });

  it("is ended before another payment, or a call that names none, runs a step", async () => {
    for (const extra of [{ payment: TWO }, {}]) {
      const w = await filled();
      expect((await w.browse([PAY], extra)).status).toBe(200);
      expect(w.stopped).toEqual(["1"]);
      expect(w.ran.at(-1)).toEqual({ browser: "2", steps: ["click"], payment: undefined });
      // The first payment coming back finds the new browser, never its old page.
      await w.browse([PAY], { payment: ONE });
      expect(w.ran.at(-1)?.browser).toBe("2");
    }
  });

  it("a card call after the browser was signed out is refused, and types nothing on a fresh browser", async () => {
    const w = await world();
    await w.browse([OPEN]);
    const kept = (await w.book.recall(OWNER)) as OwnedSession;
    expect(kept.payment).toBeUndefined();
    // The vendor refuses the stop, so the retired browser is kept, marked, to be stopped later.
    w.state.stopFails = true;
    expect((await browseOnBrowserUse(w.env, "/browse/retire", { owner: OWNER }, w.fetcher, w.drive)).status).toBe(200);
    expect((await w.book.recall(OWNER))?.retired).toBe(true);
    expect(await w.book.claimPayment(OWNER, kept.id, ONE)).toBe(false);
    const answer = await w.browse([CARD], { payment: ONE });
    expect(answer.status).not.toBe(200);
    expect(w.ran.flatMap((run) => run.steps)).not.toContain("fill");
    expect((await w.book.recall(OWNER))?.payment).toBeUndefined();
  });

  it("keeps its payment through later calls, and through one that read the browser before the card was typed", async () => {
    const w = await filled();
    const before = (await w.book.recall(OWNER)) as OwnedSession;
    const { payment: _none, ...early } = before;
    await w.book.remember(OWNER, early);
    await w.browse([{ do: "read" }], { payment: ONE });
    expect((await w.book.recall(OWNER))?.payment).toBe(ONE);
  });

  it("runs nothing for another payment when the old browser can't be ended", async () => {
    const w = await filled(ONE);
    w.state.stopFails = true;
    for (const steps of [[PAY], [{ do: "read" }]]) {
      const response = await w.browse(steps, { payment: TWO });
      expect(response.status).toBe(503);
      expect(await response.json()).not.toHaveProperty("session");
    }
    w.state.stopFails = false;
    w.book.forget = async () => {
      throw new Error("down");
    };
    expect((await w.browse([PAY], { payment: TWO })).status).toBe(503);
    expect(w.ran).toHaveLength(2);
  });

  it("types no card when the record can't be saved, or no page is open", async () => {
    const w = world();
    expect((await w.browse([CARD], { payment: ONE })).status).toBe(503);
    await w.browse([OPEN], { payment: ONE });
    w.book.claimPayment = async () => {
      throw new Error("down");
    };
    expect((await w.browse([CARD], { payment: ONE })).status).toBe(503);
    expect(w.ran.map((call) => call.steps)).toEqual([["goto"]]);
  });

  it("clicks, types and presses nothing while the record can't be read", async () => {
    const w = await filled();
    w.book.recall = async () => {
      throw new Error("down");
    };
    for (const step of [PAY, CARD, { do: "press", key: "Enter" }, { do: "type", ref: 1, text: "a" }, { do: "back" }]) {
      expect((await w.browse([step], { payment: ONE })).status).toBe(503);
    }
    expect(w.ran).toHaveLength(2);
  });

  it("waits for the lease: another holder is told it is busy and ends nothing", async () => {
    const w = world();
    await w.browse([OPEN], { payment: ONE, holder: "holder-one" });
    await w.browse([CARD], { payment: ONE, holder: "holder-one" });
    expect((await w.browse([PAY], { payment: TWO, holder: "holder-two" })).status).toBe(409);
    expect(w.stopped).toEqual([]);
    await w.browse([], { holder: "holder-one" }, "/browse/release");
    expect((await w.browse([PAY], { payment: TWO, holder: "holder-two" })).status).toBe(200);
    expect(w.stopped).toEqual(["1"]);
  });

  it("stays open to the person's own view", async () => {
    const w = await filled();
    expect(await browserUseCdp(w.env, OWNER, w.fetcher)).toContain("wss://");
    expect(w.stopped).toEqual([]);
  });
});

describe("a browser no payment typed a card on", () => {
  it("is anybody's, a card typed with no payment named included", async () => {
    const w = await filled("");
    expect(w.ran.at(-1)?.payment).toBeUndefined();
    for (const extra of [{}, { payment: ONE }, { payment: TWO }]) await w.browse([PAY], extra);
    expect(w.stopped).toEqual([]);
    expect(w.ran.every((call) => call.browser === "1")).toBe(true);
  });

  it("is not kept by a payment that types no card", async () => {
    const w = world();
    await w.browse([OPEN, PAY, { do: "fill", ref: 1, value: "a", origin: "https://shop.example", field: "password" }], { payment: ONE });
    expect((await w.book.recall(OWNER))?.payment).toBeUndefined();
  });
});

it("a payment id that is no id is refused, and only looking counts as looking", async () => {
  expect([paymentOf({}), paymentOf({ payment: null }), paymentOf({ payment: ONE })]).toEqual([null, null, ONE]);
  for (const payment of ["", "short", 7, "has space in it", "x".repeat(129)]) expect(paymentOf({ payment })).toBeUndefined();
  expect((await world().browse([OPEN], { payment: "no" })).status).toBe(400);
  expect(onlyLooks([{ do: "read" }, { do: "scroll", direction: "down", x: null, y: null }])).toBe(true);
  expect(onlyLooks([{ do: "read" }, { do: "close_popup" }])).toBe(false);
});
