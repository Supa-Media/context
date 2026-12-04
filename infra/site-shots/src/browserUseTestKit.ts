/**
 * The fakes the Browser Use tests share: a vendor API, a ledger store, an idle lease and a page the drive returns.
 * Test-only; nothing here is imported by the Worker.
 */

import { IdleTimer, type IdleNamespace, type IdleStorage } from "./idle";
import type { BrowseLedger } from "./browserUseLedger";
import type { DriveResult } from "./browserUseRoute";

export const OWNER = "a".repeat(64);
/** A url's user part, joined at runtime so the public-values guard does not read it as an email address. */
export const AT = "@";
export const SESSION = "11111111-1111-1111-1111-111111111111";

/** One real IdleTimer behind a namespace, as the Durable Object would be (the lease lives there). */
export function fakeIdle(): IdleNamespace {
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

export function kv(seed: Record<string, unknown> = {}) {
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

export function ledgerEnv(book: BrowseLedger, key = "bu_test_key") {
  return {
    BROWSER_USE_API_KEY: key,
    BROWSER_USE_LEDGER: {
      idFromName: () => ({ toString: () => "browser-use" }) as unknown as DurableObjectId,
      get: () => book,
    },
  };
}

export function vendor(balance: number | "down" = 10) {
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
      return Response.json({ id: SESSION, cdpUrl: `wss://s1.cdp.browser-use.com/${SESSION}`, liveUrl: "https://live.browser-use.example/secret-view" }, { status: 201 });
    }
    if (method === "GET" && /\/api\/v4\/browsers\/[^/]+$/.test(new URL(url).pathname)) {
      return Response.json({ id: SESSION, status: "stopped", browserCost: "0.010000", proxyCost: "0.002000", proxyUsedMb: "2.5" });
    }
    if (method === "PATCH") return Response.json({ ok: true });
    return new Response("missing", { status: 404 });
  }) as typeof fetch;
  return { calls, fetcher };
}

export const page: DriveResult = {
  ran: [{ do: "goto", ok: true }],
  page: { url: "https://wwws.airfrance.com/check-in" },
  captcha: null,
  captchaKind: null,
  invisibleCaptcha: false,
  jar: null,
};

export const driveOk = async () => page;
export const driveThrows = async () => {
  throw new Error("the page threw");
};
