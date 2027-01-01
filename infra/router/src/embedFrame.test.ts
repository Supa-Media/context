/** The frame an outside embed stands in (`embedFrame.ts`). */
import { describe, expect, it, vi } from "vitest";
import worker from "./index";

const CTX = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const at = (src: string) => `https://page.ctxlc.site/_page/embed?src=${encodeURIComponent(src)}`;
const get = (url: string, dest: string | null = "iframe") =>
  worker.fetch(new Request(url, { headers: dest === null ? {} : { "Sec-Fetch-Dest": dest } }), {} as never, CTX) as Promise<Response>;

describe("the frame an embed stands in", () => {
  it("frames the address alone, with no script, and looks nothing up", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    const response = await get(at("https://www.youtube.com/embed/abc?a=1&b=2"));
    vi.unstubAllGlobals();
    expect(response.status).toBe(200);
    expect(fetched).not.toHaveBeenCalled();
    const policy = response.headers.get("Content-Security-Policy")!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("frame-src https:;");
    expect(policy).not.toContain("script-src");
    expect(response.headers.get("X-Frame-Options")).toBeNull();
    expect(response.headers.get("Set-Cookie")).toBeNull();
    const html = await response.text();
    expect(html).toContain('<iframe src="https://www.youtube.com/embed/abc?a=1&amp;b=2"');
    expect(html).not.toMatch(/<script|top-navigation|allow-downloads|allow-modals/);
    expect(html).not.toContain("<a ");
  });

  it("names any other address and waits to be pressed, since a page's CSS can crop a line", async () => {
    const asked = await (await get(at("https://forms.church.org/signin?a=1&b='"))).text();
    expect(asked).not.toContain("<iframe");
    expect(asked).toContain(">Show this from forms.church.org</a>");
    const pressed = /href="([^"]+)"/.exec(asked)![1]!.replace(/&amp;/g, "&").replace(/&#39;/g, "'");
    const shown = await (await get(new URL(pressed, "https://page.ctxlc.site").href)).text();
    expect(shown).toContain('<iframe src="https://forms.church.org/signin?a=1&amp;b=');
    expect(shown).toContain(">From forms.church.org</a>");
    // A page cannot write the pressed state: what follows `src=` is all one address.
    for (const src of ["https://www.youtube.com.evil.org/embed/x", "https://evil.org/www.youtube.com/embed/x", "https://docs.google.com/a", "https://youtube.com/redirect?q=x", "https://www.youtube.com/redirect?q=x"]) {
      expect(await (await get(at(src))).text(), src).not.toContain("<iframe");
    }
  });

  it("is a frame only, and only for an address a page may show", async () => {
    for (const dest of ["document", "object", "embed"]) expect((await get(at("https://a.org/"), dest)).status, dest).toBe(404);
    for (const src of ["https://context.lc/login", "https://nora.ctxlc.site/", "javascript:alert(1)", "http://127.0.0.1/", "https://a.org/\"><script>", ""]) {
      expect((await get(at(src))).status, src).toBe(404);
    }
    expect((await get("https://page.ctxlc.site/_page/embed")).status).toBe(404);
  });

  it("asks first for a Wistia address that can carry a script of the author's own", async () => {
    const html = await (await get(at("https://fast.wistia.net/embed/iframe/abc?plugin[a][src]=x"))).text();
    expect(html).toContain("Show this from fast.wistia.net");
    expect(html).not.toContain("<iframe");
  });
});
