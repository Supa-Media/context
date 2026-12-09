/**
 * The read a site refused this Worker, retried in a Browser Use browser: it
 * replaced Browserbase's Fetch API so Browserbase can be cancelled. The caps
 * bind it like any Browser Use browse, and the browser is always stopped.
 */

import { describe, expect, it } from "vitest";
import { BrowseLedger } from "./browserUseLedger";
import { nyPeriod } from "./browserUsePolicy";
import { READ_OWNER, readOnBrowserUse, type ReadOnSession } from "./browserUseRead";
import type { PageRead } from "./read";
import { SESSION, fakeIdle, kv, ledgerEnv, vendor } from "./browserUseTestKit";

const URL_ASKED = "https://rail.example/fares";
const PAGE: PageRead = { url: URL_ASKED, title: "Fares", text: "Off-peak return", truncated: false, links: [], via: "browser" };

function env(book = new BrowseLedger(kv()), key = "bu_test_key") {
  return { ...ledgerEnv(book, key), BROWSER_IDLE: fakeIdle() };
}

const readsPage: ReadOnSession = async (session, url) => {
  expect(session.id).toBe(SESSION);
  expect(url).toBe(URL_ASKED);
  return PAGE;
};

describe("reading a refused page on Browser Use", () => {
  it("reads the page in a new browser with no profile, then stops that browser and charges it", async () => {
    const api = vendor();
    const book = new BrowseLedger(kv());
    const answer = await readOnBrowserUse(env(book), URL_ASKED, api.fetcher, readsPage);
    expect(answer).toEqual({ page: PAGE, outcome: "read" });
    const created = api.calls.find((call) => call.method === "POST" && call.url.endsWith("/api/v4/browsers"));
    // One minute of browser, the read's own owner tag, and no person's profile.
    expect(created?.body).toEqual({ timeout: 1, metadata: { owner: READ_OWNER } });
    expect(api.calls.some((call) => call.method === "PATCH" && call.url.endsWith(`/api/v4/browsers/${SESSION}`))).toBe(true);
    expect((await book.spent()).dayUsd).toBeGreaterThan(0);
  });

  it("never asks the vendor for a browser when the day is already at the cap", async () => {
    const api = vendor();
    const period = nyPeriod(new Date());
    const book = new BrowseLedger(kv({ spend: { day: period.day, month: period.month, dayUsd: 5, monthUsd: 5 } }));
    const answer = await readOnBrowserUse(env(book), URL_ASKED, api.fetcher, readsPage);
    expect(answer).toEqual({ page: null, outcome: "refused" });
    expect(api.calls.some((call) => call.url.endsWith("/api/v4/browsers"))).toBe(false);
  });

  it("refuses when the balance cannot be read", async () => {
    const api = vendor("down");
    expect(await readOnBrowserUse(env(), URL_ASKED, api.fetcher, readsPage)).toEqual({ page: null, outcome: "refused" });
    expect(api.calls.some((call) => call.method === "POST" && call.url.endsWith("/api/v4/browsers"))).toBe(false);
  });

  it("stops the browser when the page cannot be read, and says only that it failed", async () => {
    const api = vendor();
    const answer = await readOnBrowserUse(env(), URL_ASKED, api.fetcher, async () => {
      throw new Error(`timed out on ${URL_ASKED}`);
    });
    expect(answer).toEqual({ page: null, outcome: "failed" });
    expect(api.calls.some((call) => call.method === "PATCH" && call.url.endsWith(`/api/v4/browsers/${SESSION}`))).toBe(true);
  });

  it("does nothing without a Browser Use key", async () => {
    const api = vendor();
    expect(await readOnBrowserUse(env(new BrowseLedger(kv()), ""), URL_ASKED, api.fetcher, readsPage)).toEqual({ page: null, outcome: "not_configured" });
    expect(api.calls).toEqual([]);
  });

  it("keeps no session for the read's owner tag", async () => {
    const api = vendor();
    const book = new BrowseLedger(kv());
    await readOnBrowserUse(env(book), URL_ASKED, api.fetcher, readsPage);
    expect(await book.recall(READ_OWNER)).toBeNull();
  });
});
