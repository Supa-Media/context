import { describe, expect, it } from "vitest";
import { withBingVerification } from "./bingVerification";
import worker from "./index";

const CODE = "0123456789ABCDEF0123456789ABCDEF";
const TAG = `<meta name="msvalidate.01" content="${CODE}">`;
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const ASSETS = {
  fetch: async () => new Response("<!doctype html><html><head><title>Context</title></head><body></body></html>", { headers: { "Content-Type": "text/html; charset=utf-8" } }),
} as unknown as Fetcher;

const page = async (path: string, code: string | undefined, userAgent = "Safari/605.1.15") =>
  await (await worker.fetch(new Request(`https://context.lc${path}`, { headers: { "User-Agent": userAgent } }), { ASSETS, BING_SITE_VERIFICATION: code }, ctx)).text();

describe("Bing's ownership proof", () => {
  it("is in the homepage's head for a person and a crawler", async () => {
    for (const userAgent of ["Safari/605.1.15", GOOGLEBOT]) {
      const html = await page("/", CODE, userAgent);
      expect(html.split(TAG)).toHaveLength(2);
      expect(html.indexOf(TAG)).toBeLessThan(html.indexOf("</head>"));
    }
  });

  it("is on no other page, and nowhere while the variable is unset", async () => {
    expect(await page("/guides", CODE, GOOGLEBOT)).not.toContain("msvalidate");
    for (const code of [undefined, "", " "]) expect(await page("/", code)).not.toContain("msvalidate");
  });

  it("puts nothing in the page that is not shaped like a code", async () => {
    for (const code of [`"><script>alert(1)</script>`, `${CODE}"`, "short"]) {
      expect(await page("/", code)).not.toMatch(/msvalidate|alert/);
    }
  });

  it("leaves a response that is not a page alone", async () => {
    const response = new Response("{}", { headers: { "Content-Type": "application/json" } });
    expect(await withBingVerification(response, new URL("https://context.lc/"), { BING_SITE_VERIFICATION: CODE })).toBe(response);
  });
});
