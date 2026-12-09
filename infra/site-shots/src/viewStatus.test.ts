/**
 * The Tex page tile's browser check (./viewStatus.ts), against the Browser
 * Use ledger.
 *
 * Sabotage record (applied, run, named test seen failing, reverted, 2026-12-09):
 *  1. Answering running without reading the owner's ledger row
 *     → "reports only the owner's browser" fails.
 *  2. Calling `touchIdle` (a page load keeping the browser awake)
 *     → "never calls the vendor, never keeps the browser awake" fails.
 */

import { describe, expect, it } from "vitest";
import { BrowseLedger } from "./browserUseLedger";
import type { OwnedSession } from "./browserUseLedger";
import { BROWSER_USE_CEILING } from "./browserUsePolicy";
import { SESSION, kv, ledgerEnv } from "./browserUseTestKit";
import { viewStatus } from "./viewStatus";

const OWNER = "a".repeat(64);
const OTHER = "b".repeat(64);
const CDP = `wss://s1.cdp.browser-use.com/${SESSION}`;

function session(over: Partial<OwnedSession> = {}): OwnedSession {
  return { id: SESSION, cdpUrl: CDP, host: "shop.example", started: 0, outcome: "ok", proxy: "managed", cleared: true, charged: false, caps: { ...BROWSER_USE_CEILING }, ...over };
}

async function ask(body: unknown, kept: Record<string, OwnedSession> = {}, extra: Record<string, unknown> = {}) {
  const book = new BrowseLedger(kv());
  for (const [owner, row] of Object.entries(kept)) await book.remember(owner, row);
  const response = await viewStatus({ ...ledgerEnv(book), ...extra }, body);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("viewStatus", () => {
  it("refuses an owner that is not a tag", async () => {
    expect((await ask({ owner: "user_alice" })).status).toBe(400);
  });

  it("reports only the owner's browser", async () => {
    expect((await ask({ owner: OWNER }, { [OTHER]: session() })).body).toEqual({ running: false });
    expect((await ask({ owner: OWNER }, { [OWNER]: session() })).body).toEqual({ running: true });
  });

  it("does not report a browser that was stopped or never cleared", async () => {
    expect((await ask({ owner: OWNER }, { [OWNER]: session({ charged: true }) })).body).toEqual({ running: false });
    expect((await ask({ owner: OWNER }, { [OWNER]: session({ cleared: false, outcome: "site_blocked" }) })).body).toEqual({ running: false });
  });

  it("answers not running without a ledger", async () => {
    const response = await viewStatus({}, { owner: OWNER });
    expect(await response.json()).toEqual({ running: false });
  });

  it("never calls the vendor, never keeps the browser awake, never returns the session or its socket", async () => {
    const touched: string[] = [];
    const idle = { idFromName: (name: string) => (touched.push(name), name), get: () => ({ touch: async () => undefined }) };
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => (calls.push(String(input)), new Response("no"))) as typeof fetch;
    try {
      const result = await ask({ owner: OWNER }, { [OWNER]: session() }, { BROWSER_IDLE: idle });
      expect(result.body.running).toBe(true);
      const text = JSON.stringify(result.body);
      expect(text).not.toContain(SESSION);
      expect(text).not.toContain("cdp.browser-use.com");
    } finally {
      globalThis.fetch = original;
    }
    expect(touched).toEqual([]);
    expect(calls).toEqual([]);
  });
});
