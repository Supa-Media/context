/**
 * The early request for a site's page (`pageAhead.ts`): on every document that
 * opens a site, spelled as the app spells it, and never carrying the page.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "./index";
import { pageAheadPath, withPageAhead } from "./pageAhead";

const ENV: Env = { EXPO_ORIGIN: "https://context.expo.app", CONVEX_ORIGIN: "https://convex.example", CLEAN_URLS: "on" };
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
let page: string;
let asked: string[];

beforeEach(() => {
  page = "published";
  asked = [];
  vi.stubGlobal("fetch", async (input: Request | string, init?: RequestInit) => {
    const request = typeof input === "string" ? new Request(input, init) : input;
    asked.push(new URL(request.url).pathname);
    if (request.url.endsWith("/domain/resolve")) return Response.json({ handle: "globex", homeSlug: "welcome" });
    if (request.url.endsWith("/site/revision")) return Response.json({ revision: "1:r:scanned", page });
    const file = /\.(?:js|css)$/.test(new URL(request.url).pathname);
    return new Response(file ? "x" : "<html></html>", { headers: { "Content-Type": file ? "text/css" : "text/html" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

const open = (url: string) => worker.fetch(new Request(url), ENV, ctx);
const link = (address: string) => `<${address}>; rel=preload; as=fetch; crossorigin=anonymous`;

describe("a site's document asks for its page early", () => {
  it("on context.lc, naming the old short link a one-segment path may be", async () => {
    expect((await open("https://context.lc/acme")).headers.get("Link")).toBe(
      link("/_site/page?handle=acme&path=%2F&pictures=linked"),
    );
    expect((await open("https://context.lc/acme/hi")).headers.get("Link")).toBe(
      link("/_site/page?handle=acme&path=%2Fhi&legacy=hi&pictures=linked"),
    );
    // One small question, never the slow card, and never the page itself.
    expect(asked).not.toContain("/site/preview");
    expect(asked).not.toContain("/site/page");
  });

  it("on a site's own host, naming only the link its owner chose for the home page", async () => {
    expect((await open("https://globex.ctxlc.site/")).headers.get("Link")).toBe(
      link("/_site/page?handle=globex&path=%2F&legacy=welcome&pictures=linked"),
    );
    expect((await open("https://globex.ctxlc.site/hi")).headers.get("Link")).toBe(
      link("/_site/page?handle=globex&path=%2Fhi&pictures=linked"),
    );
  });

  it("not on a file, a 404, or a page of the app", async () => {
    expect((await open("https://globex.ctxlc.site/libron.css")).headers.get("Link")).toBeNull();
    expect((await open("https://context.lc/console/acme")).headers.get("Link")).toBeNull();
    page = "missing";
    const missing = await open("https://context.lc/acme/a/b");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("Link")).toBeNull();
  });

  it("keeps the address inside the header whatever the path holds", () => {
    expect(pageAheadPath({ handle: "acme", routePath: "/a>, <b é", legacySlug: null })).toBe(
      "/_site/page?handle=acme&path=%2Fa%3E%2C+%3Cb+%C3%A9&pictures=linked",
    );
    const other = new Response("x", { status: 503, headers: { "Content-Type": "text/html" } });
    expect(withPageAhead(other, { handle: "acme", routePath: "/", legacySlug: null })).toBe(other);
  });

  it("is spelled, and sent, as the app's own request is", () => {
    const app = readFileSync(new URL("../../../apps/mobile/features/site/edgeAddress.ts", import.meta.url), "utf8");
    expect(app).toContain("new URLSearchParams({ handle: request.handle, path: request.routePath })");
    expect(app.indexOf('query.set("legacy"')).toBeLessThan(app.indexOf('query.set("pictures", "linked")'));
    expect(app).toContain('credentials: "same-origin"');
  });
});
