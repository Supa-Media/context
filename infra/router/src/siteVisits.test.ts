/** What counts as a visit to a hosted site, and what the count holds (`siteVisits.ts`). */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";

const CTX = { waitUntil: () => undefined, passThroughOnException: () => undefined } as never;
const SITE = "0123456789abcdef0123456789abcdef";
let page: "published" | "missing";
let designed: boolean;
let visit: unknown;
let counted: unknown[];
let env: Record<string, unknown>;

beforeEach(() => {
  page = "published";
  designed = false;
  visit = { site: SITE, page: "/about" };
  counted = [];
  env = {
    EXPO_ORIGIN: "https://app.example.invalid",
    CONVEX_ORIGIN: "https://control.example.invalid",
    CLEAN_URLS: "on",
    SITE_VISITS: { writeDataPoint: (point: unknown) => void counted.push(point) },
  };
  vi.stubGlobal("fetch", vi.fn(async (input: Request | string) => {
    const { pathname } = new URL(typeof input === "string" ? input : input.url);
    if (pathname === "/site/revision") return Response.json({ revision: "4:rel_1:scanned", page, designed, visit });
    if (pathname === "/site/page") {
      return Response.json({ revision: "4:rel_1:scanned", cacheable: true, address: { kind: "page", siteName: "Acme", routePath: "/about", audience: "public", title: "About", description: null, markdown: "Hello.", navigation: [], design: { frame: null, template: null, css: "h1{color:red}", fonts: [] } } });
    }
    if (pathname === "/domain/resolve") return Response.json({ handle: "acme", homeSlug: "welcome" });
    return new Response("<html><head></head></html>", { headers: { "Content-Type": "text/html" } });
  }));
  vi.stubGlobal("caches", { default: { match: async () => undefined, put: async () => undefined, delete: async () => false } });
});
afterEach(() => vi.unstubAllGlobals());

const PERSON = {
  "Sec-Fetch-Mode": "navigate",
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
};
const open = (url: string, headers: Record<string, string> = {}, method = "GET") =>
  worker.fetch(new Request(url, { method, headers: { ...PERSON, ...headers } }), env as never, CTX);

describe("a visit", () => {
  it("is counted by site and page on both hosts, with nothing about who made it", async () => {
    await open("https://context.lc/acme/about", { Cookie: "session=secret", "CF-Connecting-IP": "203.0.113.9", Referer: "https://elsewhere.example/" });
    // However the address was typed, it is the page's one address that is counted.
    await open("https://docs.acme.com/About?utm=x");
    expect(counted).toEqual([
      { indexes: [SITE], blobs: ["/about", "platform", "acme"], doubles: [1] },
      { indexes: [SITE], blobs: ["/about", "own", "acme"], doubles: [1] },
    ]);
  });

  it("is counted once when the page is sent finished", async () => {
    designed = true;
    for (const url of ["https://context.lc/acme/about", "https://docs.acme.com/about"]) {
      counted = [];
      expect(await (await open(url)).text()).toContain("Hello.");
      expect(counted).toHaveLength(1);
    }
  });

  it("is not counted by name alone, when the control plane does not say whose it is", async () => {
    for (visit of [undefined, null, { site: "acme", page: "/about" }, { site: SITE }]) await open("https://context.lc/acme/about");
    expect(counted).toEqual([]);
  });

  it("is not a page fetched ahead, a script, a crawler or a HEAD", async () => {
    for (const url of ["https://context.lc/acme/about", "https://docs.acme.com/about"]) {
      await open(url, { "Sec-Purpose": "prefetch;prerender" });
      await open(url, { Purpose: "prefetch" });
      await open(url, { "Sec-Fetch-Mode": "cors" });
      await open(url, { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" });
      await open(url, { "User-Agent": PERSON["User-Agent"].replace("Chrome/", "HeadlessChrome/") });
      await open(url, {}, "HEAD");
    }
    expect(counted).toEqual([]);
  });

  it("is not an address the site does not publish", async () => {
    page = "missing";
    await open("https://context.lc/acme/about");
    await open("https://docs.acme.com/about");
    expect(counted).toEqual([]);
  });

  it("never costs the page: no counter, or one that fails", async () => {
    env.SITE_VISITS = { writeDataPoint: () => { throw new Error("full"); } };
    expect((await open("https://context.lc/acme/about")).status).toBe(200);
    delete env.SITE_VISITS;
    expect((await open("https://docs.acme.com/about")).status).toBe(200);
  });
});
