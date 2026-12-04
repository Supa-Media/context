/**
 * The Browser Use fallback: caps, the balance call failing closed, and the
 * session stop. A Verified-tier 403 is not a site block; that classification
 * lives in Tex (its `gateway/agent/browserUseFallback.js`).
 */

import { describe, expect, it } from "vitest";
import { IdleTimer, type IdleNamespace, type IdleStorage } from "./idle";
import { BrowseLedger } from "./browserUseLedger";
import { browseOnBrowserUse, type Drive, type DriveResult } from "./browserUseRoute";
import { browserUseAllowed, createBrowser, estimatedSessionUsd, sessionSpend } from "./browserUse";
import { BROWSER_USE_CEILING, browseLogRow, capRefusal, effectiveCaps, nyPeriod, summarizeBrowseLog, type BrowseLogRow } from "./browserUsePolicy";
import { documentForbidden, digestLogs } from "./sessionLogs";

const OWNER = "a".repeat(64);
const SESSION = "11111111-1111-1111-1111-111111111111";

/** One real IdleTimer behind a namespace, as the Durable Object would be (the lease lives there). */
function fakeIdle(): IdleNamespace {
  const data = new Map<string, unknown>();
  const storage: IdleStorage = {
    get: async <T>(key: string) => data.get(key) as T | undefined,
    put: async (key, value) => void data.set(key, value),
    delete: async (key) => data.delete(key),
    deleteAll: async () => data.clear(),
    getAlarm: async () => null,
    setAlarm: async () => undefined,
  };
  const timer = new IdleTimer(storage, {}, (async () => Response.json([])) as typeof fetch);
  return {
    idFromName: (name) => ({ name }) as unknown as DurableObjectId,
    get: () => ({
      touch: (owner, ms) => timer.touch(owner, ms),
      claim: (holder, ms) => timer.claim(holder, ms),
      release: (holder) => timer.release(holder),
    }),
  };
}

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

function ledgerEnv(book: BrowseLedger, key = "bu_test_key") {
  return {
    BROWSER_USE_API_KEY: key,
    BROWSER_USE_LEDGER: {
      idFromName: () => ({ toString: () => "browser-use" }) as unknown as DurableObjectId,
      get: () => book,
    },
  };
}

function vendor(balance: number | "down" = 10) {
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ method, url, body });
    if (url.endsWith("/api/v2/billing/account")) {
      if (balance === "down") return new Response("down", { status: 503 });
      return Response.json({ totalCreditsBalanceUsd: balance });
    }
    if (method === "POST" && url.endsWith("/api/v4/browsers")) {
      return Response.json({ id: SESSION, cdpUrl: `wss://cdp.example/${SESSION}`, liveUrl: "https://live.browser-use.example/secret-view" }, { status: 201 });
    }
    if (method === "GET" && /\/api\/v4\/browsers\/[^/]+$/.test(new URL(url).pathname)) {
      return Response.json({ id: SESSION, status: "stopped", browserCost: "0.010000", proxyCost: "0.002000", proxyUsedMb: "2.5" });
    }
    if (method === "PATCH") return Response.json({ ok: true });
    return new Response("missing", { status: 404 });
  }) as typeof fetch;
  return { calls, fetcher };
}

const page: DriveResult = {
  ran: [{ do: "goto", ok: true }],
  page: { url: "https://wwws.airfrance.com/check-in" },
  captcha: null,
  captchaKind: null,
  invisibleCaptcha: false,
  jar: null,
};

const driveOk = async () => page;
const driveThrows = async () => {
  throw new Error("the page threw");
};

describe("caps", () => {
  const caps = { ...BROWSER_USE_CEILING };

  it("refuses a day already at $5", () => {
    expect(capRefusal({ dayUsd: 5, monthUsd: 0 }, 10, false, caps)).toBe("browser-use day cap reached ($5)");
  });

  it("refuses a month already at $40", () => {
    expect(capRefusal({ dayUsd: 0, monthUsd: 40 }, 10, false, caps)).toBe("browser-use month cap reached ($40)");
  });

  it("refuses a balance under $0.50", () => {
    expect(capRefusal({ dayUsd: 0, monthUsd: 0 }, 0.49, false, caps)).toBe("browser-use balance is under $0.5");
  });

  it("refuses when the balance call failed", () => {
    expect(capRefusal({ dayUsd: 0, monthUsd: 0 }, null, true, caps)).toBe("browser-use balance could not be read");
  });

  it("refuses when spend cannot be read", () => {
    expect(capRefusal({ dayUsd: Number.NaN, monthUsd: 0 }, 10, false, caps)).toBe("browser-use spend could not be read");
  });

  it("allows a balance of $0.50 and spend under the caps", () => {
    expect(capRefusal({ dayUsd: 0.99, monthUsd: 4.99 }, 0.5, false, caps)).toBeNull();
  });

  it("will not raise a cap a caller asks for, and will not lower the balance floor", () => {
    expect(effectiveCaps({ jobMinutes: 90, dayUsd: 40, monthUsd: 90, minBalanceUsd: 0.01 })).toEqual(BROWSER_USE_CEILING);
    expect(effectiveCaps({ jobMinutes: 5, dayUsd: 0.25, monthUsd: 2, minBalanceUsd: 1 })).toEqual({ jobMinutes: 5, dayUsd: 0.25, monthUsd: 2, minBalanceUsd: 1 });
  });

  it("counts a New York day, including across midnight", () => {
    // 04:30Z in November is still the previous evening in New York (EST, UTC-5).
    expect(nyPeriod(new Date("2026-11-17T04:30:00.000Z"))).toEqual({ day: "2026-11-16", month: "2026-11" });
    expect(nyPeriod(new Date("2026-11-17T05:30:00.000Z"))).toEqual({ day: "2026-11-17", month: "2026-11" });
    expect(nyPeriod(new Date("2026-12-01T04:30:00.000Z"))).toEqual({ day: "2026-11-30", month: "2026-11" });
    expect(nyPeriod(new Date("2026-12-01T05:30:00.000Z"))).toEqual({ day: "2026-12-01", month: "2026-12" });
  });
});

describe("the vendor client", () => {
  it("never allows a credit purchase, auto-recharge, or an agent task", () => {
    expect(browserUseAllowed("GET", "/api/v2/billing/account")).toBe(true);
    expect(browserUseAllowed("POST", "/api/v4/browsers")).toBe(true);
    expect(browserUseAllowed("PATCH", `/api/v4/browsers/${SESSION}`)).toBe(true);
    expect(browserUseAllowed("PATCH", `/api/v4/browsers/${SESSION}/proxy`)).toBe(true);
    expect(browserUseAllowed("GET", `/api/v4/browsers/${SESSION}`)).toBe(true);
    expect(browserUseAllowed("GET", `/api/v4/browsers/${SESSION}/proxy`)).toBe(false);
    for (const path of ["/api/v2/billing/credits", "/api/v2/billing/auto-recharge", "/api/v4/tasks", "/api/v4/runs", "/api/v4/agents", `/api/v4/sessions/${SESSION}/cost`]) {
      expect(browserUseAllowed("POST", path)).toBe(false);
    }
  });

  it("creates a CDP browser with the job cap and no profile", async () => {
    const api = vendor();
    const session = await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, api.fetcher);
    expect(session).toEqual({ id: SESSION, cdpUrl: `wss://cdp.example/${SESSION}` });
    expect(api.calls[0]).toMatchObject({
      method: "POST",
      url: "https://api.browser-use.com/api/v4/browsers",
      body: { timeout: 15, metadata: { owner: OWNER } },
    });
    expect(api.calls[0].body).not.toHaveProperty("proxyCountryCode");
    expect(JSON.stringify(api.calls[0].body)).not.toContain("profile");
    expect(JSON.stringify(api.calls[0].body)).not.toContain("liveUrl");
  });
});

describe("a browser Browser Use would not start", () => {
  const refusing = (status: number, body: unknown) => {
    const base = vendor();
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST" && String(input).endsWith("/api/v4/browsers")) return Response.json(body, { status });
      return await base.fetcher(input, init);
    }) as typeof fetch;
  };

  it("says the vendor's status and its documented reason code, and nothing else it sent", async () => {
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, refusing(402, { detail: { reason: "api_key_monthly_spend_limit_reached", message: "key bu_live_secret over its limit" } }), driveOk);
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({ provider: "browser-use", fallbackRefused: false, error: "browser-use 402 api_key_monthly_spend_limit_reached" });
    expect(JSON.stringify(body)).not.toContain("secret");
  });

  it("says a concurrency limit by its status alone when no reason code comes", async () => {
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, refusing(429, { detail: "Too many concurrent active sessions. Please wait" }), driveOk);
    expect(await response.json()).toMatchObject({ error: "browser-use 429" });
  });

  it("drops a reason that is not a plain code", async () => {
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, refusing(402, { reason: "Owner a1b2 has https://x.example/secret" }), driveOk);
    expect(await response.json()).toMatchObject({ error: "browser-use 402" });
  });

  it("says a browser that came with no CDP url, and stops it", async () => {
    const stops: string[] = [];
    const base = refusing(201, { id: SESSION, status: "active", cdpUrl: null });
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH" && String(input).endsWith(`/api/v4/browsers/${SESSION}`)) stops.push(String(init.body));
      return await base(input, init);
    }) as typeof fetch;
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, fetcher, driveOk);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "browser-use gave no session cdp_null" });
    // A browser the vendor started and we could not use is stopped, not left to bill until its timeout.
    expect(stops).toEqual([JSON.stringify({ action: "stop" })]);
  });

  it("names the shape of a CDP url it cannot use, never the url", async () => {
    for (const [cdpUrl, shape] of [["http://cdp.vendor.example/s3cr3t", "cdp_other"], ["ws://cdp.vendor.example/s3cr3t", "cdp_ws"], ["cdp.vendor.example/s3cr3t", "cdp_other"]] as const) {
      const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, refusing(201, { id: SESSION, cdpUrl }), driveOk);
      const body = await response.json();
      expect(body).toMatchObject({ error: `browser-use gave no session ${shape}` });
      expect(JSON.stringify(body)).not.toContain("s3cr3t");
    }
  });

  it("says an id it cannot use", async () => {
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, refusing(201, { id: "../x", cdpUrl: "wss://cdp.example/x" }), driveOk);
    expect(await response.json()).toMatchObject({ error: "browser-use gave no session no_id" });
  });

  it("keeps the old words for a page that threw, after the browser started", async () => {
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, vendor().fetcher, driveThrows);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: "the browser could not do that" });
  });
});

describe("a CDP url Browser Use answers as https (v4)", () => {
  const BASE = "https://cdp.vendor.example/s/abc";
  const api = (version: (url: string) => Response) => {
    const seen: string[] = [];
    const base = vendor();
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/api/v4/browsers")) return Response.json({ id: SESSION, status: "active", cdpUrl: BASE }, { status: 201 });
      if (url.startsWith("https://cdp.vendor.example/")) return (seen.push(url), version(url));
      return await base.fetcher(input, init);
    }) as typeof fetch;
    return { fetcher, seen };
  };

  it("drives the browser at the DevTools endpoint its /json/version names", async () => {
    const vendorApi = api(() => Response.json({ webSocketDebuggerUrl: "wss://cdp.vendor.example/devtools/browser/xyz" }));
    const session = await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, vendorApi.fetcher);
    expect(session).toEqual({ id: SESSION, cdpUrl: "wss://cdp.vendor.example/devtools/browser/xyz" });
    expect(vendorApi.seen).toEqual([`${BASE}/json/version`]);
  });

  it("uses the url itself as the socket when /json/version does not answer", async () => {
    const session = await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, api(() => new Response("no", { status: 404 })).fetcher);
    expect(session).toEqual({ id: SESSION, cdpUrl: "wss://cdp.vendor.example/s/abc" });
  });

  it("never follows a DevTools endpoint on another host, or one that is not wss", async () => {
    for (const elsewhere of ["wss://attacker.example/devtools/browser/xyz", "ws://cdp.vendor.example/devtools/browser/xyz", "ws://127.0.0.1:9222/devtools/browser/xyz"]) {
      const session = await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, api(() => Response.json({ webSocketDebuggerUrl: elsewhere })).fetcher);
      expect(session.cdpUrl).toBe("wss://cdp.vendor.example/s/abc");
    }
  });

  it("starts a browse on Browser Use, no longer 503", async () => {
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, api(() => new Response("no", { status: 404 })).fetcher, driveOk);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ provider: "browser-use", session: SESSION });
  });
});

describe("a saved Browser Use profile", () => {
  const PROFILE = "0f8b2c1e-5d4a-4b7e-9c3f-1a2b3c4d5e6f";
  const jar = { v: 1, cookies: [], storage: [] };
  const created = (api: ReturnType<typeof vendor>) => api.calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/v4/browsers")).map((c) => c.body);

  it("opens the owner's profile, and does not put the jar over it once it is in use", async () => {
    const api = vendor();
    const seen: unknown[] = [];
    const drive = (async (_s: unknown, _b: unknown, _f: unknown, options?: { restoreJar?: boolean }) => (seen.push(options?.restoreJar), page)) as Drive;
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, profile: PROFILE, keep: true, jar, steps: [{ do: "read" }] }, api.fetcher, drive);
    expect(response.status).toBe(200);
    expect(created(api)).toEqual([expect.objectContaining({ profileId: PROFILE })]);
    expect(seen).toEqual([false]);
    expect(await response.json()).not.toHaveProperty("profileGone");
  });

  it("puts the jar on a profile that is new", async () => {
    const api = vendor();
    const seen: unknown[] = [];
    const drive = (async (_s: unknown, _b: unknown, _f: unknown, options?: { restoreJar?: boolean }) => (seen.push(options?.restoreJar), page)) as Drive;
    await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, profile: PROFILE, profileNew: true, keep: true, jar, steps: [{ do: "read" }] }, api.fetcher, drive);
    expect(seen).toEqual([true]);
  });

  it("starts from the jar on a profile Browser Use no longer has, and says so", async () => {
    const base = vendor();
    const calls: unknown[] = [];
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      if (init?.method === "POST" && String(input).endsWith("/api/v4/browsers")) {
        calls.push(body);
        if (body?.profileId) return Response.json({ detail: "Profile or extension not found" }, { status: 404 });
      }
      return await base.fetcher(input, init);
    }) as typeof fetch;
    const seen: unknown[] = [];
    const drive = (async (_s: unknown, _b: unknown, _f: unknown, options?: { restoreJar?: boolean }) => (seen.push(options?.restoreJar), page)) as Drive;
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, profile: PROFILE, keep: true, jar, steps: [{ do: "read" }] }, fetcher, drive);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ profileGone: true });
    expect(calls).toEqual([expect.objectContaining({ profileId: PROFILE }), expect.not.objectContaining({ profileId: expect.anything() })]);
    expect(seen).toEqual([true]);
  });

  it("never sends a profile id that is not one", async () => {
    const api = vendor();
    await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, profile: "../../x", steps: [{ do: "read" }] }, api.fetcher, driveOk);
    expect(JSON.stringify(created(api))).not.toContain("profile");
  });
});

describe("browseOnBrowserUse", () => {
  it("refuses on a low balance and does not create a session", async () => {
    const book = new BrowseLedger(kv());
    const api = vendor(0.2);
    const response = await browseOnBrowserUse(ledgerEnv(book), "/browse", { owner: OWNER, steps: [{ do: "goto", url: "https://wwws.airfrance.com/check-in" }] }, api.fetcher, driveOk);
    expect(response.status).toBe(200);
    const body = await response.json() as { fallbackRefused?: boolean; reason?: string };
    expect(body.fallbackRefused).toBe(true);
    expect(body.reason).toMatch(/under \$0\.5/);
    expect(api.calls.some((call) => call.url.endsWith("/api/v4/browsers"))).toBe(false);
  });

  it("refuses when the balance API errors and does not create a session", async () => {
    const book = new BrowseLedger(kv());
    const api = vendor("down");
    const response = await browseOnBrowserUse(ledgerEnv(book), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, api.fetcher, driveOk);
    const body = await response.json() as { reason?: string };
    expect(body.reason).toBe("browser-use balance could not be read");
    expect(api.calls.map((call) => call.url)).toEqual(["https://api.browser-use.com/api/v2/billing/account"]);
  });

  it("refuses when the day or the month is already spent", async () => {
    for (const spend of [{ dayUsd: 5, monthUsd: 0 }, { dayUsd: 0, monthUsd: 40 }]) {
      const book = new BrowseLedger(kv({ spend: { day: nyPeriod(new Date()).day, month: nyPeriod(new Date()).month, ...spend } }));
      const api = vendor();
      const response = await browseOnBrowserUse(ledgerEnv(book), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, api.fetcher, driveOk);
      const body = await response.json() as { reason?: string };
      expect(body.reason).toMatch(/cap reached/);
      expect(api.calls).toEqual([]);
    }
  });

  it("runs one holder at a time: another is told the browser is busy and nothing runs", async () => {
    const book = new BrowseLedger(kv());
    const idle = fakeIdle();
    const env = { ...ledgerEnv(book), BROWSER_IDLE: idle };
    const api = vendor();
    let drives = 0;
    const counting = (async (...args: Parameters<typeof driveOk>) => {
      drives += 1;
      return await driveOk(...args);
    }) as typeof driveOk;
    const first = await browseOnBrowserUse(env, "/browse", { owner: OWNER, holder: "job-pass-one-0001", steps: [{ do: "read" }] }, api.fetcher, counting);
    expect(first.status).toBe(200);
    const second = await browseOnBrowserUse(env, "/browse", { owner: OWNER, holder: "chat-turn-two-0002", steps: [{ do: "read" }] }, api.fetcher, counting);
    expect(second.status).toBe(409);
    expect(((await second.json()) as { busy?: boolean }).busy).toBe(true);
    expect(drives).toBe(1);
    const released = await browseOnBrowserUse(env, "/browse/release", { owner: OWNER, holder: "job-pass-one-0001" }, api.fetcher, counting);
    expect(((await released.json()) as { released?: boolean }).released).toBe(true);
    const third = await browseOnBrowserUse(env, "/browse", { owner: OWNER, holder: "chat-turn-two-0002", steps: [{ do: "read" }] }, api.fetcher, counting);
    expect(third.status).toBe(200);
  });

  it("refuses when the spend ledger is missing", async () => {
    const api = vendor();
    const response = await browseOnBrowserUse({ BROWSER_USE_API_KEY: "bu_test_key" }, "/browse", { owner: OWNER, steps: [{ do: "read" }] }, api.fetcher, driveOk);
    const body = await response.json() as { reason?: string };
    expect(body.reason).toBe("browser-use spend could not be read");
    expect(api.calls).toEqual([]);
  });

  it("stops the session when the drive throws", async () => {
    const book = new BrowseLedger(kv());
    const api = vendor();
    const response = await browseOnBrowserUse(ledgerEnv(book), "/browse", { owner: OWNER, steps: [{ do: "goto", url: "https://wwws.airfrance.com/check-in" }], keep: true }, api.fetcher, driveThrows);
    expect(response.status).toBe(502);
    expect(api.calls.some((call) => call.method === "PATCH" && call.body && (call.body as { action?: string }).action === "stop")).toBe(true);
    const text = JSON.stringify(await response.json());
    expect(text).not.toContain("live.browser-use");
    expect(text).not.toContain("wss://");
  });

  it("stops a kept session on close, and not before", async () => {
    const book = new BrowseLedger(kv());
    const api = vendor();
    const env = ledgerEnv(book);
    const response = await browseOnBrowserUse(env, "/browse", { owner: OWNER, steps: [{ do: "goto", url: "https://wwws.airfrance.com/check-in" }], keep: true }, api.fetcher, driveOk);
    expect(response.status).toBe(200);
    const body = JSON.stringify(await response.json());
    expect(body).not.toContain("liveUrl");
    expect(body).not.toContain("live.browser-use");
    expect(body).not.toContain("wss://");
    expect(api.calls.some((call) => call.method === "PATCH")).toBe(false);
    await browseOnBrowserUse(env, "/browse/close", { owner: OWNER }, api.fetcher, driveOk);
    const stops = api.calls.filter((call) => call.method === "PATCH");
    expect(stops).toHaveLength(1);
    expect(stops[0].body).toEqual({ action: "stop" });
    expect((await book.spent()).dayUsd).toBeCloseTo(0.012);
  });

  it("stops when the caller does not keep the session", async () => {
    const book = new BrowseLedger(kv());
    const api = vendor();
    await browseOnBrowserUse(ledgerEnv(book), "/browse", { owner: OWNER, steps: [{ do: "read" }], keep: false }, api.fetcher, driveOk);
    expect(api.calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
  });

  it("charges the balance drop when the browser object has no cost yet, and an estimate when neither can be read", async () => {
    const book = new BrowseLedger(kv());
    let balanceReads = 0;
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/v2/billing/account")) {
        balanceReads += 1;
        return Response.json({ totalCreditsBalanceUsd: balanceReads === 1 ? 4.977575 : 4.967575 });
      }
      if (method === "POST" && url.endsWith("/api/v4/browsers")) return Response.json({ id: SESSION, cdpUrl: `wss://cdp.example/${SESSION}` }, { status: 201 });
      if (method === "PATCH") return Response.json({ ok: true });
      if (method === "GET" && url.includes("/api/v4/browsers/")) return Response.json({ browserCost: "0", proxyCost: "0", proxyUsedMb: "0" });
      return new Response("no", { status: 404 });
    }) as typeof fetch;
    await browseOnBrowserUse(ledgerEnv(book), "/browse", { owner: OWNER, steps: [{ do: "read" }], keep: false }, fetcher, driveOk);
    expect((await book.spent()).dayUsd).toBeCloseTo(0.01);

    const blind = new BrowseLedger(kv());
    let accountReads = 0;
    const down = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/v2/billing/account")) {
        accountReads += 1;
        if (accountReads === 1) return Response.json({ totalCreditsBalanceUsd: 5 });
        return new Response("no", { status: 503 });
      }
      if (method === "POST" && url.endsWith("/api/v4/browsers")) return Response.json({ id: SESSION, cdpUrl: `wss://cdp.example/${SESSION}` }, { status: 201 });
      if (method === "PATCH") return Response.json({ ok: true });
      return new Response("no", { status: 404 });
    }) as typeof fetch;
    await browseOnBrowserUse(ledgerEnv(blind), "/browse", { owner: OWNER, steps: [{ do: "read" }], keep: false }, down, driveOk);
    const estimated = (await blind.spent()).dayUsd;
    expect(estimated).toBeGreaterThanOrEqual(0.01);
    expect(estimated).toBeLessThan(0.011);
  });

  it("estimates an unread session at $0.06 an hour plus $0.01, and keeps a balance that did not move at zero", () => {
    expect(estimatedSessionUsd(0)).toBe(0.01);
    expect(estimatedSessionUsd(60_000)).toBeCloseTo(0.011);
    expect(estimatedSessionUsd(60 * 60_000)).toBeCloseTo(0.07);
  });

  it("does not estimate when the balance was read and did not drop", async () => {
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/v2/billing/account")) return Response.json({ totalCreditsBalanceUsd: 4.977575 });
      if (method === "GET" && url.includes("/api/v4/browsers/")) return new Response("no", { status: 404 });
      return new Response("no", { status: 404 });
    }) as typeof fetch;
    const cost = await sessionSpend({ BROWSER_USE_API_KEY: "bu_test_key" }, SESSION, 4.977575, 60_000, fetcher);
    expect(cost).toEqual({ totalUsd: 0, proxyMb: 0, bytes: 0 });
  });

  it("turns the proxy off once after a SOCKS failure and records direct", async () => {
    let drives = 0;
    const drive = async (): Promise<DriveResult> => {
      drives += 1;
      if (drives === 1) return { ...page, ran: [{ do: "goto", ok: false, reason: "net::ERR_SOCKS_CONNECTION_FAILED" }] };
      return page;
    };
    const store = kv();
    const book = new BrowseLedger(store);
    const api = vendor();
    const response = await browseOnBrowserUse(ledgerEnv(book), "/browse", { owner: OWNER, steps: [{ do: "goto", url: "https://wwws.airfrance.com/check-in" }], keep: false }, api.fetcher, drive);
    expect(drives).toBe(2);
    const body = await response.json() as { proxy?: string; ran?: Array<{ ok: boolean }> };
    expect(body.proxy).toBe("direct");
    expect(body.ran?.[0]?.ok).toBe(true);
    expect(api.calls.filter((call) => call.method === "PATCH" && call.url.endsWith("/proxy"))).toEqual([
      expect.objectContaining({ body: { mode: "direct" } }),
    ]);
    const logs = store.map.get("logs") as BrowseLogRow[];
    expect(logs.at(-1)).toMatchObject({ kind: "call", provider: "browser-use", proxy: "direct", outcome: "ok" });
    expect((await book.summary()).byProxy).toEqual({ managed: 0, direct: 1 });
  });

  it("leaves the proxy on when the net error is not a proxy failure", async () => {
    const drive = async (): Promise<DriveResult> => ({ ...page, ran: [{ do: "goto", ok: false, reason: "net::ERR_CONNECTION_RESET" }] });
    const api = vendor();
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "goto", url: "https://wwws.airfrance.com/check-in" }], keep: false }, api.fetcher, drive);
    expect(api.calls.filter((call) => call.url.endsWith("/proxy"))).toHaveLength(0);
    expect((await response.json() as { proxy?: string }).proxy).toBe("managed");
  });
});

describe("the block log", () => {
  it("counts site blocks and Browser Use sessions, and drops a path", () => {
    const rows: BrowseLogRow[] = [
      { at: 1, kind: "job", provider: "browserbase", host: "wwws.airfrance.com", outcome: "site_blocked", reason: "403", trigger: "403", durationMs: 1000, fallback: { ran: true, outcome: "ok", costUsd: 0.01 } },
      { at: 2, kind: "call", provider: "browser-use", host: "wwws.airfrance.com", outcome: "ok", durationMs: 8000, costUsd: 0.012, proxyMb: 2.5, proxy: "direct" },
      { at: 3, kind: "call", provider: "browserbase", host: "", outcome: "vendor_refused", durationMs: 40 },
      { at: 4, kind: "job", provider: "browserbase", host: "shop.example", outcome: "ok", durationMs: 500, fallback: { ran: false } },
    ];
    expect(summarizeBrowseLog(rows)).toMatchObject({ jobs: 2, blocks: 1, byReason: { "403": 1 }, fallbacks: 1, vendorRefused: 1, fallbackCostUsd: 0.012, byProxy: { managed: 0, direct: 1 } });
    // Job rows by the browser that answered, and how many tried the other browser: a staging run proves its job stayed on Browser Use.
    expect(summarizeBrowseLog(rows)).toMatchObject({ jobsByProvider: { cloudflare: 0, browserbase: 2, "browser-use": 0 }, jobFallbacks: 1 });
    const onBrowserUse = summarizeBrowseLog([{ at: 6, kind: "job", provider: "browser-use", host: "en.wikipedia.org", outcome: "ok", durationMs: 900, fallback: { ran: false } }]);
    expect(onBrowserUse).toMatchObject({ jobs: 1, jobsByProvider: { cloudflare: 0, browserbase: 0, "browser-use": 1 }, jobFallbacks: 0, fallbacks: 0 });
    expect(summarizeBrowseLog([])).toMatchObject({ jobsByProvider: { cloudflare: 0, browserbase: 0, "browser-use": 0 }, jobFallbacks: 0 });
    const after = summarizeBrowseLog([...rows, { at: 5, kind: "call", provider: "browserbase", host: "wwws.airfrance.com", outcome: "site_blocked", reason: "403", durationMs: 200 }]);
    expect(after.blocks).toBe(2);
    expect(after.byReason["403"]).toBe(2);
    const kept = browseLogRow({ kind: "job", provider: "browser-use", host: "wwws.airfrance.com", outcome: "ok", durationMs: 1, proxy: "managed" });
    expect(kept?.proxy).toBe("managed");
    const dropped = browseLogRow({ kind: "job", provider: "browser-use", host: "wwws.airfrance.com", outcome: "ok", durationMs: 1, proxy: "socks" });
    expect(dropped?.proxy).toBeUndefined();
    const failed = browseLogRow({ kind: "job", provider: "browserbase", host: "wwws.airfrance.com", outcome: "site_blocked", reason: "403", trigger: "403", durationMs: 1, fallback: { ran: true, outcome: "steps_failed", step: "click" } });
    expect(failed?.fallback).toEqual({ ran: true, outcome: "steps_failed", step: "click" });
    const noisy = browseLogRow({ kind: "job", provider: "browserbase", host: "wwws.airfrance.com", outcome: "site_blocked", reason: "403", durationMs: 1, fallback: { ran: true, outcome: "steps_failed", step: "the password" } });
    expect(noisy?.fallback).toEqual({ ran: true, outcome: "steps_failed" });
  });
});

describe("documentForbidden", () => {
  it("is a 403 on the document host only", () => {
    const entries = [
      { method: "Page.frameNavigated", request: { params: { frame: { url: "https://wwws.airfrance.com/check-in" } } } },
      { method: "Network.responseReceived", request: { params: { response: { url: "https://wwws.airfrance.com/check-in", status: 403 } } } },
      { method: "Network.responseReceived", request: { params: { response: { url: "https://cdn.example/app.js", status: 403 } } } },
    ];
    expect(documentForbidden(digestLogs(entries))).toEqual({ reason: "403", host: "wwws.airfrance.com" });
    const thirdParty = [
      { method: "Page.frameNavigated", request: { params: { frame: { url: "https://shop.example/" } } } },
      { method: "Network.responseReceived", request: { params: { response: { url: "https://cdn.example/app.js", status: 403 } } } },
    ];
    expect(documentForbidden(digestLogs(thirdParty))).toBeNull();
  });
});
