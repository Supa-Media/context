/**
 * Warn-only cap alerts: 50% and 75% of the effective Browser Use caps, one
 * row per New York day or month and level, and a structured log event that
 * carries amounts only. `capRefusal` stays the only refusal.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowseLedger, blockSummary } from "./browserUseLedger";
import { browseOnBrowserUse, endBrowserUseSession } from "./browserUseRoute";
import { BROWSER_USE_CEILING, capRefusal, capWarnings, effectiveCaps, nyPeriod } from "./browserUsePolicy";

// The live caps Tex asks for (texConfig browsers); the Worker's ceiling is higher.
const LIVE = Object.freeze({ jobMinutes: 15, dayUsd: 3, monthUsd: 30, minBalanceUsd: 0.5 });
const OWNER = "b".repeat(64);
const SESSION = "22222222-2222-2222-2222-222222222222";
// 15:00Z on Dec 4 is 10 AM in New York.
const DEC_4 = Date.parse("2026-12-04T15:00:00.000Z");

function kv(seed: Record<string, unknown> = {}) {
  const map = new Map<string, unknown>(Object.entries(seed));
  return {
    map,
    async get<T>(key: string) {
      return map.get(key) as T | undefined;
    },
    async put(key: string, value: unknown) {
      map.set(key, value);
    },
    async delete(key: string) {
      return map.delete(key);
    },
  };
}

function warnEvents(spy: { mock: { calls: unknown[][] } }): Array<Record<string, unknown>> {
  return spy.mock.calls
    .map((call) => {
      try {
        return JSON.parse(String(call[0])) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((event): event is Record<string, unknown> => event?.event === "browser_use_cap_warn");
}

/** A vendor whose sessions cost $0.012 each, with plenty of balance. */
function vendor() {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/v2/billing/account")) return Response.json({ totalCreditsBalanceUsd: 10 });
    if (method === "POST" && url.endsWith("/api/v4/browsers")) return Response.json({ id: SESSION, cdpUrl: `wss://s1.cdp.browser-use.com/${SESSION}` }, { status: 201 });
    if (method === "GET") return Response.json({ id: SESSION, status: "stopped", browserCost: "0.010000", proxyCost: "0.002000", proxyUsedMb: "1" });
    if (method === "PATCH") return Response.json({ ok: true });
    return new Response("missing", { status: 404 });
  }) as typeof fetch;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("capWarnings", () => {
  it("warns at exactly $1.50 and $2.25 a day, and $15 and $22.50 a month, on the live caps", () => {
    expect(capWarnings({ dayUsd: 1.49, monthUsd: 14.99 }, LIVE)).toEqual({ day: null, month: null });
    expect(capWarnings({ dayUsd: 1.5, monthUsd: 15 }, LIVE)).toEqual({ day: 50, month: 50 });
    expect(capWarnings({ dayUsd: 2.24, monthUsd: 22.49 }, LIVE)).toEqual({ day: 50, month: 50 });
    expect(capWarnings({ dayUsd: 2.25, monthUsd: 22.5 }, LIVE)).toEqual({ day: 75, month: 75 });
    expect(capWarnings({ dayUsd: 2.99, monthUsd: 29.99 }, LIVE)).toEqual({ day: 75, month: 75 });
  });

  it("counts a sum of session costs that lands on a level as that level", () => {
    let usd = 0;
    for (let i = 0; i < 15; i += 1) usd += 0.1;
    expect(usd).not.toBe(1.5);
    expect(capWarnings({ dayUsd: usd, monthUsd: usd }, LIVE).day).toBe(50);
  });

  it("derives the levels from the effective caps, not fixed amounts", () => {
    const caps = effectiveCaps({ dayUsd: 4, monthUsd: 20 });
    expect(capWarnings({ dayUsd: 1.99, monthUsd: 9.99 }, caps)).toEqual({ day: null, month: null });
    expect(capWarnings({ dayUsd: 2, monthUsd: 15 }, caps)).toEqual({ day: 50, month: 75 });
    // A wild ask is the ceiling, so its levels are the ceiling's.
    const ceiling = effectiveCaps({ dayUsd: 99, monthUsd: 999 });
    expect(capWarnings({ dayUsd: 2.5, monthUsd: 30 }, ceiling)).toEqual({ day: 50, month: 75 });
  });

  it("warns nothing on unreadable spend, and never refuses", () => {
    expect(capWarnings({ dayUsd: Number.NaN, monthUsd: Number.POSITIVE_INFINITY }, LIVE)).toEqual({ day: null, month: null });
    // At 75% the fallback still runs: the warning is not a refusal.
    expect(capRefusal({ dayUsd: 2.99, monthUsd: 29.99 }, 10, false, LIVE)).toBeNull();
  });
});

describe("capRefusal is unchanged on the live caps", () => {
  it("refuses at $3 a day and $30 a month", () => {
    expect(capRefusal({ dayUsd: 3, monthUsd: 0 }, 10, false, LIVE)).toBe("browser-use day cap reached ($3)");
    expect(capRefusal({ dayUsd: 0, monthUsd: 30 }, 10, false, LIVE)).toBe("browser-use month cap reached ($30)");
  });

  it("still refuses unreadable spend and an unreadable balance", () => {
    expect(capRefusal({ dayUsd: Number.NaN, monthUsd: 0 }, 10, false, LIVE)).toBe("browser-use spend could not be read");
    expect(capRefusal({ dayUsd: 0, monthUsd: Number.NaN }, 10, false, LIVE)).toBe("browser-use spend could not be read");
    expect(capRefusal({ dayUsd: 0, monthUsd: 0 }, null, true, LIVE)).toBe("browser-use balance could not be read");
    expect(capRefusal({ dayUsd: 0, monthUsd: 0 }, Number.NaN, false, LIVE)).toBe("browser-use balance could not be read");
    expect(capRefusal({ dayUsd: 0, monthUsd: 0 }, 0.49, false, LIVE)).toBe("browser-use balance is under $0.5");
  });
});

describe("warn rows in the ledger", () => {
  it("writes one row per level per period, and logs amounts only", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const store = kv();
    const book = new BrowseLedger(store, () => DEC_4);
    await book.addSpend(1.49, LIVE);
    expect(await book.warnings()).toEqual([]);
    await book.addSpend(0.01, LIVE);
    expect((await book.warnings()).map((row) => [row.period, row.level])).toEqual([["day", 50]]);
    // Spend that stays inside a level writes nothing more.
    await book.addSpend(0.5, LIVE);
    await book.addSpend(0.24, LIVE);
    expect(await book.warnings()).toHaveLength(1);
    await book.addSpend(0.01, LIVE);
    const rows = await book.warnings();
    expect(rows.map((row) => [row.period, row.key, row.level, row.usd, row.cap])).toEqual([
      ["day", "2026-12-04", 50, 1.5, 3],
      ["day", "2026-12-04", 75, 2.25, 3],
    ]);
    await book.addSpend(0.5, LIVE);
    expect(await book.warnings()).toHaveLength(2);

    const events = warnEvents(log);
    expect(events).toEqual([
      { event: "browser_use_cap_warn", period: "day", level: 50, usd: 1.5, cap: 3 },
      { event: "browser_use_cap_warn", period: "day", level: 75, usd: 2.25, cap: 3 },
    ]);
  });

  it("writes both levels when one session jumps past both, and the month's at $15 and $22.50", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const month = nyPeriod(new Date(DEC_4)).month;
    const book = new BrowseLedger(kv({ spend: { day: "2026-12-03", dayUsd: 2.9, month, monthUsd: 14.9 } }), () => DEC_4);
    await book.addSpend(0.1, LIVE);
    expect((await book.warnings()).map((row) => [row.period, row.level, row.usd])).toEqual([["month", 50, 15]]);
    await book.addSpend(2.4, LIVE);
    expect((await book.warnings()).map((row) => [row.period, row.level])).toEqual([
      ["month", 50],
      ["day", 50],
      ["day", 75],
    ]);
    await book.addSpend(0.6, LIVE); // day $3.10 (the refusal's business), month $18
    const dec4 = new BrowseLedger(kv({ spend: { day: "2026-12-04", dayUsd: 0, month, monthUsd: 22.49 } }), () => DEC_4);
    await dec4.addSpend(0.01, LIVE);
    expect((await dec4.warnings()).map((row) => [row.period, row.level, row.usd, row.cap])).toEqual([
      ["month", 50, 22.5, 30],
      ["month", 75, 22.5, 30],
    ]);
    expect(warnEvents(log).every((event) => Object.keys(event).sort().join() === "cap,event,level,period,usd")).toBe(true);
  });

  it("starts the day's warnings again on a New York day rollover, and keeps the month's", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    // 04:30Z on Dec 4 is still 11:30 PM on Dec 3 in New York; 05:30Z is Dec 4.
    let now = Date.parse("2026-12-04T04:30:00.000Z");
    const store = kv();
    const book = new BrowseLedger(store, () => now);
    await book.addSpend(15, LIVE);
    expect((await book.warnings()).map((row) => [row.period, row.key, row.level])).toEqual([
      ["day", "2026-12-03", 50],
      ["day", "2026-12-03", 75],
      ["month", "2026-12", 50],
    ]);
    now = Date.parse("2026-12-04T05:30:00.000Z");
    expect((await book.warnings()).map((row) => [row.period, row.key])).toEqual([["month", "2026-12"]]);
    await book.addSpend(1.5, LIVE);
    expect((await book.warnings()).map((row) => [row.period, row.key, row.level])).toEqual([
      ["month", "2026-12", 50],
      ["day", "2026-12-04", 50],
    ]);
    // Only one month row for $15: the rollover did not write it again.
    expect(((store.map.get("warns") as unknown[]) ?? []).length).toBe(4);
  });

  it("uses the last caps given when a session has none, and the ceiling when none were ever given", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const fresh = new BrowseLedger(kv(), () => DEC_4);
    await fresh.addSpend(1.5);
    expect(await fresh.warnings()).toEqual([]);
    await fresh.addSpend(1);
    expect((await fresh.warnings()).map((row) => [row.level, row.cap])).toEqual([[50, BROWSER_USE_CEILING.dayUsd]]);

    const known = new BrowseLedger(kv(), () => DEC_4);
    await known.addSpend(0.1, LIVE);
    await known.addSpend(1.4);
    expect((await known.warnings()).map((row) => [row.level, row.cap])).toEqual([[50, 3]]);
  });
});

describe("warnings on the route and in /browse/blocks", () => {
  function envFor(book: BrowseLedger) {
    return {
      BROWSER_USE_API_KEY: "bu_test_key",
      BROWSER_USE_LEDGER: { idFromName: () => ({ toString: () => "browser-use" }) as unknown as DurableObjectId, get: () => book },
    };
  }

  it("a session whose cost crosses $1.50 writes the row against the caps it ran under, and the summary shows it", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const period = nyPeriod(new Date());
    const book = new BrowseLedger(kv({ spend: { day: period.day, dayUsd: 1.49, month: period.month, monthUsd: 1.49 } }));
    const env = envFor(book);
    const drive = async () => ({ ran: [{ do: "goto", ok: true }], page: { url: "https://shop.example/" }, captcha: null, captchaKind: null, invisibleCaptcha: false, jar: null });
    const response = await browseOnBrowserUse(env, "/browse", { owner: OWNER, caps: LIVE, keep: false, steps: [{ do: "goto", url: "https://shop.example/a/path?q=secret" }] }, vendor(), drive);
    expect(response.status).toBe(200);
    const summary = await blockSummary(env);
    expect(summary.warnings.map((row) => [row.period, row.level, row.cap])).toEqual([["day", 50, 3]]);
    const text = JSON.stringify(warnEvents(log)) + JSON.stringify(summary.warnings);
    expect(text).not.toContain("shop.example");
    expect(text).not.toContain(OWNER);
    expect(text).not.toContain("secret");
  });

  it("a kept session stopped later by the idle alarm warns against the caps it was started with", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const period = nyPeriod(new Date());
    const book = new BrowseLedger(kv({ spend: { day: period.day, dayUsd: 2.245, month: period.month, monthUsd: 2.245 } }));
    const ended = await endBrowserUseSession(envFor(book), { id: SESSION, cdpUrl: "wss://s1.cdp.browser-use.com/x", host: "shop.example", started: Date.now(), outcome: "ok", charged: false, caps: LIVE }, vendor());
    expect(ended).toBe(true);
    expect((await book.warnings()).map((row) => [row.period, row.level])).toEqual([
      ["day", 50],
      ["day", 75],
    ]);
  });

  it("a Worker with no ledger reports no warnings", async () => {
    expect((await blockSummary({})).warnings).toEqual([]);
  });
});
