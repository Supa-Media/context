import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script the deploy runs, with no types of its own
import { changedPages, contentOf, KEY, snapshot, submit } from "../scripts/indexnow.mjs";
import { INDEXNOW_KEY } from "./indexNow";

const site = (pages: Record<string, string | number>) => async (input: string) => {
  const url = String(input);
  if (url.endsWith("/sitemap.xml")) return new Response(Object.keys(pages).map((path) => `<url><loc>https://context.lc${path}</loc></url>`).join(""));
  const page = pages[new URL(url).pathname]!;
  return typeof page === "number" ? new Response("", { status: page }) : new Response(page);
};

describe("what a deploy tells IndexNow", () => {
  it("uses the key the Worker serves", () => expect(KEY).toBe(INDEXNOW_KEY));

  it("is the pages that are new or say something else, and no others", async () => {
    const before = await snapshot(site({ "/": "home", "/guides": "old", "/mcp": 500, "/agents": "same" }));
    const after = await snapshot(site({ "/": 503, "/guides": "new", "/mcp": "back", "/agents": "same", "/guides/new": "hello" }));
    expect(changedPages(before, after)).toEqual(["https://context.lc/guides", "https://context.lc/guides/new"]);
  });

  it("does not take a new build for a change, but does take new search data", () => {
    const page = (build: string, data: string) =>
      `<head><link rel="stylesheet" href="/${build}.css"><style nonce="${build}">a{}</style><script type="application/ld+json">${data}</script><script src="/${build}.js"></script></head><p>Hi</p>`;
    expect(contentOf(page("one", "{}"))).toBe(contentOf(page("two", "{}")));
    expect(contentOf(page("one", "{}"))).not.toBe(contentOf(page("one", '{"a":1}')));
  });

  it("sends the list with the key's address, and fails when IndexNow refuses", async () => {
    let sent: unknown;
    const accept = async (_: string, init: RequestInit) => ((sent = JSON.parse(String(init.body))), new Response("", { status: 202 }));
    expect(await submit(["https://context.lc/guides"], accept)).toBe(202);
    expect(sent).toEqual({ host: "context.lc", key: KEY, keyLocation: `https://context.lc/${KEY}.txt`, urlList: ["https://context.lc/guides"] });
    await expect(submit(["https://context.lc/"], async () => new Response("no", { status: 422 }))).rejects.toThrow("422");
  });
});
