/**
 * The favicons and the search-result markup that points at them.
 *
 * Google showed context.lc with the grey globe it draws for a site with no
 * icon: Googlebot reads `renderPreviewHtml`'s page, which linked none. These
 * tests pin every link in that head to a path the Worker itself answers with
 * image bytes, for a crawler and a person alike, without touching an upstream.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { icoFromPng, ICON_PATHS, isNonProductionHost, NOINDEX_ROBOTS_TXT, ROBOTS_TXT } from "./icons";
import { APEX_ROBOTS_TXT } from "./robotsTxt";
import { renderPreviewHtml, previewFor, GENERIC_PREVIEW } from "./preview";
import { route } from "./route";

const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const GOOGLE_FAVICON =
  "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36 (compatible; Google-Favicon)";
const BROWSER =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

const ENV = { EXPO_ORIGIN: "https://context.expo.app", CONVEX_ORIGIN: "https://example-deployment.convex.site" };
const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("upstream fetch attempted");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => vi.unstubAllGlobals());

function get(url: string, userAgent: string): Promise<Response> {
  return worker.fetch(new Request(url, { headers: { "User-Agent": userAgent } }), ENV, CTX) as Promise<Response>;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Width and height from a PNG's IHDR, which always follows the signature. */
function pngSize(bytes: Uint8Array): [number, number] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
}

const home = renderPreviewHtml(previewFor("/"));

function hrefs(html: string): string[] {
  return [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map((m) => m[1]!);
}

describe("the home page a search engine reads", () => {
  it("links a favicon Google accepts: square, a multiple of 48px", async () => {
    const links = hrefs(home);
    expect(links).toContain("https://context.lc/favicon.ico");
    for (const href of links) {
      const response = await get(href, GOOGLE_FAVICON);
      expect(response.status).toBe(200);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const png = response.headers.get("Content-Type") === "image/x-icon" ? bytes.subarray(22) : bytes;
      expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
      const [w, h] = pngSize(png);
      expect(w).toBe(h);
      if (!href.includes("apple-touch-icon")) expect(w % 48).toBe(0);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("names the site in WebSite structured data, the source Google reads first", () => {
    const block = home.match(/<script type="application\/ld\+json">([^<]*)<\/script>/);
    expect(block).not.toBeNull();
    const data = JSON.parse(block![1]!) as { "@graph": Array<Record<string, unknown>> };
    const site = data["@graph"].find((node) => node["@type"] === "WebSite")!;
    expect(site.name).toBe("Context");
    expect(site.url).toBe("https://context.lc/");
    expect(home).toContain('<meta property="og:site_name" content="Context">');
  });

  it("carries structured data on the home page only", () => {
    expect(renderPreviewHtml(previewFor("/login"))).not.toContain("ld+json");
    expect(renderPreviewHtml(GENERIC_PREVIEW)).not.toContain("ld+json");
  });

  it("leaves somebody's website to its own icon", () => {
    const page = renderPreviewHtml({ ...GENERIC_PREVIEW, siteName: "Globex", canonical: "https://docs.acme-test.com/" });
    expect(hrefs(page)).toEqual([]);
  });
});

describe("the icon paths", () => {
  it.each(Object.values(ICON_PATHS))("%s is the Worker's own bytes, for anyone", async (path) => {
    for (const ua of [GOOGLEBOT, GOOGLE_FAVICON, BROWSER]) {
      const response = await get(`https://context.lc${path}`, ua);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toMatch(/^image\//);
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("matches exact paths only", () => {
    expect(route(new URL("https://context.lc/favicon.ico"), BROWSER)).toEqual({ kind: "icon", name: "ico" });
    expect(route(new URL("https://context.lc/favicon.icon"), BROWSER).kind).toBe("proxy");
    expect(route(new URL("https://context.lc/x/favicon.ico"), BROWSER).kind).toBe("proxy");
  });

  it("redirects www like everything else", () => {
    expect(route(new URL("https://www.context.lc/favicon.ico"), GOOGLEBOT)).toEqual({
      kind: "redirect",
      location: "https://context.lc/favicon.ico",
    });
  });
});

describe("robots.txt", () => {
  it("is plain text from the Worker, without an upstream", async () => {
    for (const ua of [GOOGLEBOT, BROWSER]) {
      const response = await get("https://context.lc/robots.txt", ua);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
      expect(response.headers.get("Cache-Control")).toBe("public, max-age=86400");
      const body = await response.text();
      expect(body).toBe(ROBOTS_TXT);
      expect(body.startsWith(APEX_ROBOTS_TXT)).toBe(true);
      expect(body).toMatch(/^Sitemap: https:\/\/context\.lc\/sitemap\.xml$/m);
      expect(body).not.toContain("<");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  /** The lines of the group that names `agent`, from its first User-agent line to the blank line. */
  function group(body: string, agent: string): string[] {
    const blocks = body.split(/\n\s*\n/).map((block) => block.split("\n").filter((line) => !line.startsWith("#")));
    const found = blocks.filter((lines) => lines.includes(`User-agent: ${agent}`));
    expect(found, `one group for ${agent}`).toHaveLength(1);
    return found[0]!;
  }

  it("mirrors Cloudflare's managed list, with GPTBot and ClaudeBot allowed", async () => {
    const body = await (await get("https://context.lc/robots.txt", GOOGLEBOT)).text();
    expect(body.startsWith(
      "# As a condition of accessing this website, you agree to abide by the following\n# content signals:\n",
    )).toBe(true);
    expect(body).toContain("ARTICLE 4 OF THE EUROPEAN UNION DIRECTIVE 2019/790");
    expect(body.endsWith("\n")).toBe(true);
    expect(body.endsWith("\n\n")).toBe(false);

    expect(group(body, "*")).toEqual([
      "User-agent: *",
      "Content-Signal: search=yes,ai-input=yes,ai-train=no",
      "Allow: /",
    ]);
    for (const agent of ["GPTBot", "ClaudeBot"]) {
      expect(group(body, agent)).toEqual([`User-agent: ${agent}`, "Allow: /"]);
    }
    for (const agent of ["Bytespider", "CCBot", "Google-Extended", "Applebot-Extended", "meta-externalagent", "Amazonbot"]) {
      expect(group(body, agent)).toEqual([`User-agent: ${agent}`, "Disallow: /"]);
    }
    // Nothing else on the list is allowed by name. SemrushBot-FT is ours, Semrush's free tools and not on it (`robotsTxt.ts`).
    const allowed = body.split(/\n\s*\n/).filter((block) => /^Allow: \/$/m.test(block));
    expect(allowed.map((block) => block.match(/^User-agent: (.+)$/m)![1])).toEqual(["*", "SemrushBot-FT", "ClaudeBot", "GPTBot"]);
  });
});

describe("icoFromPng", () => {
  it("writes a one-image ICO directory in front of the PNG", () => {
    const png = new Uint8Array([...PNG_SIGNATURE, 1, 2, 3]).buffer;
    const ico = new Uint8Array(icoFromPng(png, 48));
    const view = new DataView(ico.buffer);
    expect([view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true)]).toEqual([0, 1, 1]);
    expect([ico[6], ico[7]]).toEqual([48, 48]);
    expect(view.getUint32(14, true)).toBe(png.byteLength);
    expect(view.getUint32(18, true)).toBe(22);
    expect([...ico.subarray(22)]).toEqual([...new Uint8Array(png)]);
  });
});

/*
  staging.context.lc was in search results: it served the apex's robots.txt,
  which allows everything. Staging, a pull request's preview and workers.dev
  now say "crawl nothing" there and noindex on every answer; context.lc and
  www.context.lc are untouched, and tex.lc is never this Worker's.
*/
describe("non-production hosts", () => {
  const STAGING = ["staging.context.lc", "pr-12.preview.context.lc", "context-router-pr12.fake-sub.workers.dev", "STAGING.context.lc"];
  const PRODUCTION = ["context.lc", "www.context.lc", "tex.lc", "www.tex.lc", "preview.context.lc", "evil-staging.context.lc", "workers.dev.example.test"];

  it("are named exactly", () => {
    for (const host of STAGING) expect(isNonProductionHost(host), host).toBe(true);
    for (const host of PRODUCTION) expect(isNonProductionHost(host), host).toBe(false);
  });

  it.each(STAGING)("%s disallows everything in robots.txt and says noindex", async (host) => {
    for (const ua of [GOOGLEBOT, BROWSER]) {
      const response = await get(`https://${host}/robots.txt`, ua);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
      expect(await response.text()).toBe("User-agent: *\nDisallow: /\n");
      expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow, noarchive, nosnippet");
    }
    expect(NOINDEX_ROBOTS_TXT).toBe("User-agent: *\nDisallow: /\n");
  });

  it("puts noindex on every answer there: the homepage, an app page, an icon", async () => {
    fetchSpy.mockImplementation(() => new Response("<!DOCTYPE html><html><head></head><body></body></html>", { headers: { "Content-Type": "text/html" } }));
    for (const path of ["/", "/login", "/favicon.ico"]) {
      for (const ua of [GOOGLEBOT, BROWSER]) {
        const response = await get(`https://staging.context.lc${path}`, ua);
        expect(response.headers.get("X-Robots-Tag"), `${path} ${ua}`).toBe("noindex, nofollow, noarchive, nosnippet");
      }
    }
  });

  it("leaves context.lc's robots.txt and pages indexable", async () => {
    fetchSpy.mockImplementation(() => new Response("<!DOCTYPE html><html><head></head><body></body></html>", { headers: { "Content-Type": "text/html" } }));
    const robots = await get("https://context.lc/robots.txt", GOOGLEBOT);
    expect(await robots.text()).toBe(ROBOTS_TXT);
    expect(robots.headers.get("X-Robots-Tag")).toBeNull();
    for (const path of ["/", "/login", "/favicon.ico"]) {
      const response = await get(`https://context.lc${path}`, GOOGLEBOT);
      expect(response.headers.get("X-Robots-Tag"), path).toBeNull();
    }
  });
});
