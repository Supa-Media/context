import { describe, expect, it } from "vitest";
import worker from "./index";

// A made-up team: the real one is never in this repository.
const APP = "ABCDE12345.com.example.context";
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const ASSETS = { fetch: async () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }) } as unknown as Fetcher;
const ask = (appId: string | undefined, init: RequestInit = {}, host = "context.lc") =>
  worker.fetch(new Request(`https://${host}/.well-known/apple-app-site-association`, init), { ASSETS, APPLE_APP_ID: appId }, ctx);
type Part = { "/": string; "?"?: Record<string, string>; exclude?: boolean };
const parts = async () => ((await (await ask(APP)).json()) as { applinks: { details: { appIDs: string[]; components: Part[] }[] } }).applinks.details;

/** What an iPhone decides: the first part that fits an address says yes or no. */
const like = (pattern: string, value: string) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\?/g, ".").replace(/\*/g, ".*")}$`).test(value);
const opens = (components: Part[], address: string) => {
  const url = new URL(address);
  const fits = components.find((part) => like(part["/"], url.pathname) && Object.entries(part["?"] ?? {}).every(([name, value]) => like(value, url.searchParams.get(name) ?? "")));
  return fits !== undefined && fits.exclude !== true;
};

describe("the file that opens links in the iPhone app", () => {
  it("names the app, as JSON, to a person and to Apple's reader", async () => {
    for (const agent of ["Safari/605.1.15", "AASA-Bot/1.0.0", "Googlebot/2.1"]) {
      const response = await ask(APP, { headers: { "User-Agent": agent } });
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toContain("application/json");
    }
    const details = await parts();
    expect(details).toHaveLength(1);
    expect(details[0]!.appIDs).toEqual([APP]);
  });

  it("opens the app's own pages and leaves everything else in the browser", async () => {
    const { components } = (await parts())[0]!;
    for (const path of ["/console", "/console/ada/projects/boat.md", "/meetings", "/meetings/abc123", "/alert/abc"]) expect([path, opens(components, `https://context.lc${path}`)]).toEqual([path, true]);
    for (const path of ["/", "/authorize", "/signin", "/connect/google", "/s/abc", "/legal/privacy", "/download", "/invite/abc", "/api/auth/signin/google", "/consoles", "/@ada"]) expect([path, opens(components, `https://context.lc${path}`)]).toEqual([path, false]);
  });

  it("leaves out an address that would act when it opens", async () => {
    const { components } = (await parts())[0]!;
    for (const query of ["quickAction=meeting", "activityAction=end&controlToken=x", "x=1&controlToken=x"]) expect([query, opens(components, `https://context.lc/meetings?${query}`)]).toEqual([query, false]);
    expect(opens(components, "https://context.lc/meetings?day=today")).toBe(true);
  });

  it("isn't there while the deployment names no app, or names it wrongly", async () => {
    for (const wrong of [undefined, "", "context", 'ABCDE12345.x"]}', "ABCDE12345."]) {
      const response = await ask(wrong);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("applinks");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  it("is only read", async () => {
    expect((await ask(APP, { method: "POST" })).status).toBe(405);
    const head = await ask(APP, { method: "HEAD" });
    expect([head.status, await head.text()]).toEqual([200, ""]);
  });
});
