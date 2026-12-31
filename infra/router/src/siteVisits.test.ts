/** What counts as a visit to a hosted site, and what the count holds (`siteVisits.ts`). */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";

const CTX = { waitUntil: () => undefined, passThroughOnException: () => undefined } as never;
let page: "published" | "missing";
let counted: unknown[];
let env: Record<string, unknown>;

beforeEach(() => {
  page = "published";
  counted = [];
  env = {
    EXPO_ORIGIN: "https://app.example.invalid",
    CONVEX_ORIGIN: "https://control.example.invalid",
    CLEAN_URLS: "on",
    SITE_VISITS: { writeDataPoint: (point: unknown) => void counted.push(point) },
  };
  vi.stubGlobal("fetch", vi.fn(async (input: Request | string) => {
    const { pathname } = new URL(typeof input === "string" ? input : input.url);
    if (pathname === "/site/revision") return Response.json({ revision: "4:rel_1:scanned", page });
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
    await open("https://docs.acme.com/about?utm=x");
    await open("https://docs.acme.com/");
    expect(counted).toEqual([
      { indexes: ["acme"], blobs: ["/about", "platform"], doubles: [1] },
      { indexes: ["acme"], blobs: ["/about", "own"], doubles: [1] },
      { indexes: ["acme"], blobs: ["/", "own"], doubles: [1] },
    ]);
  });

  it("is not a page fetched ahead, a script, a crawler or a HEAD", async () => {
    for (const url of ["https://context.lc/acme/about", "https://docs.acme.com/about"]) {
      await open(url, { "Sec-Purpose": "prefetch;prerender" });
      await open(url, { Purpose: "prefetch" });
      await open(url, { "Sec-Fetch-Mode": "cors" });
      await open(url, { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" });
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
