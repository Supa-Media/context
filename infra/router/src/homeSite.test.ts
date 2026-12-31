/**
 * The homepage carries its site in its HTML: `/` asks Convex's `/site/home`
 * beside the Expo HTML and puts the answer in an inert JSON block, so the
 * app's first paint is the live site. What is checked here: the block cannot
 * break out of its element, only named fields go in, every failure is the
 * untouched HTML, and nothing but `/` and a page's own address on the apex
 * asks.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { previewFor, renderPreviewHtml } from "./preview";
import { HOME_DESCRIPTION, HOME_STRUCTURED_DATA, HOME_STRUCTURED_DATA_SCRIPT } from "./preview/meta";
import {
  HOME_SITE_ELEMENT_ID,
  fetchHomeSnapshot,
  homePagePathOf,
  injectHomeSnapshot,
  parseHomeSnapshot,
  retiredHomePageRedirect,
  type HomeSnapshot,
} from "./homeSite";
// The app's source, read as plain text: importing it (even with Vite's `?raw`)
// makes Vite load the app's tsconfig, which needs Expo, and this package's CI
// installs only the router. The list is all this needs.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const appHomeSite = readFileSync(fileURLToPath(new URL("../../../apps/mobile/features/home/homeSite.ts", import.meta.url)), "utf8");

const ENV = {
  EXPO_ORIGIN: "https://context.expo.app",
  CONVEX_ORIGIN: "https://example-deployment.convex.site",
};
const CTX = {
  waitUntil: (promise: Promise<unknown>) => void promise,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;
const BROWSER_UA = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36";
const HTML = "<!DOCTYPE html><html><head><title>Context</title></head><body><div id=root></div></body></html>";

const SITE: HomeSnapshot = {
  siteName: "Context",
  revision: "3:3",
  pages: [
    { path: "index.md", routePath: "/", title: "Welcome", markdown: "# Welcome\n" },
    { path: "Legal/privacy.md", routePath: "/Legal/privacy", title: "Privacy", markdown: "We keep little.\n" },
  ],
  emoji: { partyparrot: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" },
  images: { "paste-be3b688afc175efb.png": "data:image/png;base64,iVBORw0KGgo=" },
};

let convexAnswer: () => Response;
let revisionAnswer: () => Response;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  convexAnswer = () => Response.json(SITE);
  revisionAnswer = () => Response.json({ revision: SITE.revision });
  fetchSpy = vi.fn((input: Request | string) => {
    const url = typeof input === "string" ? input : input.url;
    if (url === `${ENV.CONVEX_ORIGIN}/site/home`) return convexAnswer();
    if (url === `${ENV.CONVEX_ORIGIN}/site/home/revision`) return revisionAnswer();
    return new Response(HTML, { headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"abc"' } });
  });
  vi.stubGlobal("fetch", fetchSpy);
});

/** A per-colo cache that keeps what it is given, for the length of one test. */
function stubCache(): Map<string, Response> {
  const stored = new Map<string, Response>();
  vi.stubGlobal("caches", {
    default: {
      match: async (request: Request) => stored.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => void stored.set(request.url, response),
    },
  });
  return stored;
}

const homeCalls = () =>
  fetchSpy.mock.calls.filter(([input]) => input === `${ENV.CONVEX_ORIGIN}/site/home`).length;
afterEach(() => vi.unstubAllGlobals());

function get(path: string, host = "context.lc"): Promise<Response> {
  return worker.fetch(
    new Request(`https://${host}${path}`, { headers: { "User-Agent": BROWSER_UA } }),
    ENV,
    CTX,
  ) as Promise<Response>;
}

function carried(html: string): unknown {
  const match = new RegExp(`<script type="application/json" id="${HOME_SITE_ELEMENT_ID}">(.*?)</script>`).exec(html);
  return match === null ? null : JSON.parse(match[1]!);
}

describe("the homepage's HTML", () => {
  it("carries the site, at the end of its body", async () => {
    const response = await get("/");
    const html = await response.text();
    expect(carried(html)).toEqual(SITE);
    // At the end of the body: after the agent block and the app's root, so the
    // words an agent reads come before the largest thing in the document.
    expect(html.indexOf(HOME_SITE_ELEMENT_ID)).toBeGreaterThan(html.indexOf("</head>"));
    expect(html.indexOf(HOME_SITE_ELEMENT_ID)).toBeLessThan(html.indexOf("</body>"));
    expect(html.indexOf('id="context-for-agents"')).toBeLessThan(html.indexOf(HOME_SITE_ELEMENT_ID));
    // The pointer to the Markdown guide is the first thing in the head.
    expect(html).toMatch(/<head><link rel="alternate" type="text\/markdown" href="\/agents.md"/);
    // Readable, not hidden from assistive technology (some readers drop that).
    const block = html.slice(html.indexOf('id="context-for-agents"') - 5, html.indexOf("</footer>"));
    expect(block).not.toContain("aria-hidden");
    expect(block).toContain("https://mcp.context.lc/mcp");
    expect(block).toContain("<code>orient</code>");
    // Nobody can see these links, so Tab goes past every one of them.
    const links = block.match(/<a [^>]*>/g) ?? [];
    expect(links.length).toBeGreaterThan(10);
    expect(links.filter((link) => !link.includes('tabindex="-1"'))).toEqual([]);
    expect(response.headers.get("ETag")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
  });

  /*
    The homepage's JSON-LD used to reach only crawlers given the card
    (`renderPreviewHtml`); a search engine that renders the app got none. Now
    the shell at `/` carries the same block in its head, byte for byte, and
    no other address does.
  */
  it("carries the homepage's JSON-LD in its head, the same as the crawler card", async () => {
    const html = await (await get("/")).text();
    const at = html.indexOf('<script type="application/ld+json">');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(html.indexOf("</head>"));
    expect(html.split('type="application/ld+json"')).toHaveLength(2);
    expect(html).toContain(HOME_STRUCTURED_DATA_SCRIPT);
    expect(renderPreviewHtml(previewFor("/"))).toContain(HOME_STRUCTURED_DATA_SCRIPT);
    const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!) as {
      "@graph": { "@type": string; offers?: { "@type": string; price: string } }[];
    };
    expect(data).toEqual(JSON.parse(HOME_STRUCTURED_DATA));
    expect(data["@graph"].map((node) => node["@type"])).toEqual([
      "WebSite",
      "Organization",
      "SoftwareApplication",
      "FAQPage",
    ]);
    expect(data["@graph"][1]).toMatchObject({ name: "Supa Media LLC", sameAs: ["https://github.com/Supa-Media"] });
    // The app's description is the page's own, never a third wording.
    expect(data["@graph"][2]).toMatchObject({ description: HOME_DESCRIPTION, operatingSystem: "Web, iOS, macOS" });
    expect(data["@graph"][2]!.offers).toMatchObject({ "@type": "Offer", price: "0" });
    // It cannot close its own element.
    expect(HOME_STRUCTURED_DATA).not.toContain("<");
  });

  it("puts the JSON-LD on / only", async () => {
    for (const path of ["/a", "/Legal/privacy"]) {
      expect(await (await get(path)).text()).not.toContain("application/ld+json");
    }
  });

  it("asks for the homepage's own handle, and nothing else", async () => {
    await get("/?page=pricing");
    const call = fetchSpy.mock.calls.find(([input]) => input === `${ENV.CONVEX_ORIGIN}/site/home`);
    expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({ handle: "context-lc" });
  });

  /*
    `/Legal/privacy` is a page's own address, which the app opens as that page
    (`homePagePath` in the app), so its document carries the site too — the
    first paint is the page rather than a wait for the app to ask.
  */
  it("a page's own address carries the site", async () => {
    const html = await (await get("/Legal/privacy")).text();
    expect(carried(html)).toEqual(SITE);
  });

  /*
    Context is free (2026-10-20) and the Pricing page is gone. Its address
    moves to the welcome page for good, for people and crawlers alike, and
    asks nothing of Convex or the app on the way.
  */
  it.each(["/pricing", "/pricing/", "/Pricing"])("%s moves to / for good", async (path) => {
    const response = await get(path);
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe("https://context.lc/");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a crawler asking for /pricing is moved too", async () => {
    const response = (await worker.fetch(
      new Request("https://context.lc/pricing", { headers: { "User-Agent": "Googlebot/2.1" } }),
      ENV,
      CTX,
    )) as Response;
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe("https://context.lc/");
  });

  it("only the retired address moves: /pricing-typo and a POST are left alone", async () => {
    expect(retiredHomePageRedirect(new Request("https://context.lc/pricing", { method: "POST" }), new URL("https://context.lc/pricing"))).toBeNull();
    expect(retiredHomePageRedirect(new Request("https://context.lc/pricing-typo"), new URL("https://context.lc/pricing-typo"))).toBeNull();
    expect(retiredHomePageRedirect(new Request("https://context.lc/pricing/plans"), new URL("https://context.lc/pricing/plans"))).toBeNull();
  });

  it("a name the site has no page for is left as it came", async () => {
    const response = await get("/pricing-typo");
    expect(await response.text()).toBe(HTML);
    expect(response.headers.get("ETag")).toBe('"abc"');
  });

  it.each(["/login", "/@context-lc", "/console", "/s/abc", "/vault/tok-abc", "/Legal/logo.png"])("%s does not ask", async (path) => {
    await get(path);
    expect(fetchSpy.mock.calls.map(([input]) => String(typeof input === "string" ? input : input.url))).toEqual([
      `https://context.expo.app${path}`,
    ]);
  });

  /*
    The app's own list is held to its routes by its tests; this holds the
    edge's copy to the app's, so a screen added there (`/vault` was missed
    once) is never mistaken for a homepage page here.
  */
  it("no first segment the app answers itself is a page here", () => {
    const list = /export const APP_SEGMENTS[^=]*= new Set\(\[([\s\S]*?)\]\)/.exec(appHomeSite)?.[1] ?? "";
    const segments = [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    expect(segments).toContain("vault");
    expect(segments.filter((segment) => homePagePathOf(new URL(`https://context.lc/${segment}`)) !== null)).toEqual([]);
  });

  it.each([
    ["an error", () => new Response("no", { status: 500 })],
    ["a site that is off", () => Response.json({ siteName: null, revision: null, pages: null })],
    ["a body that is not JSON", () => new Response("<html>")],
    ["a page with no file", () => Response.json({ ...SITE, pages: [{ routePath: "/", title: "x", markdown: "" }] })],
    ["a throw", () => {
      throw new Error("down");
    }],
  ])("%s leaves the site block out", async (_name, answer) => {
    convexAnswer = answer;
    revisionAnswer = () => Response.json({ revision: "fresh" });
    const response = await get("/");
    const html = await response.text();
    // The live site is absent. The agent front is still there: it does not
    // come from the site, and `/` is the page an agent fetches.
    expect(html).not.toContain("context-home-site");
    expect(html).toContain('id="context-for-agents"');
    expect(html).toContain("<nav");
    expect(html).toContain("<h1>");
    expect(html).toContain("<footer>");
    expect(html.slice(html.indexOf("<footer>"))).toContain("signs in with OAuth");
    expect(html.slice(html.indexOf("<main>"), html.indexOf("<footer>"))).not.toContain("signs in with OAuth");
    expect(response.headers.get("ETag")).toBeNull();
  });
});

describe("the copy kept until the next Publish", () => {
  it("is read from the folder once per revision, not once per visit", async () => {
    stubCache();
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (promise: Promise<unknown>) => pending.push(promise) } as unknown as ExecutionContext;
    for (let visit = 0; visit < 3; visit += 1) {
      expect(await fetchHomeSnapshot(ENV.CONVEX_ORIGIN, "context-lc", ctx)).toEqual(SITE);
    }
    expect(homeCalls()).toBe(1);

    // A Publish is a new revision, so a new copy.
    const PUBLISHED = { ...SITE, revision: "4:4", pages: [SITE.pages[0]!] };
    revisionAnswer = () => Response.json({ revision: "4:4" });
    convexAnswer = () => Response.json(PUBLISHED);
    expect(await fetchHomeSnapshot(ENV.CONVEX_ORIGIN, "context-lc", ctx)).toEqual(PUBLISHED);
    expect(await fetchHomeSnapshot(ENV.CONVEX_ORIGIN, "context-lc", ctx)).toEqual(PUBLISHED);
    expect(homeCalls()).toBe(2);
  });

  it("a site that is off, or a revision nobody can read, is no site", async () => {
    stubCache();
    for (const answer of [() => Response.json({ revision: null }), () => new Response("no", { status: 500 })]) {
      revisionAnswer = answer;
      expect(await fetchHomeSnapshot(ENV.CONVEX_ORIGIN, "context-lc", CTX)).toBeNull();
    }
    expect(homeCalls()).toBe(0);
  });

  it("a late answer is not waited for, and is kept for the next visit when it arrives", async () => {
    vi.useFakeTimers();
    try {
      stubCache();
      let answer!: (response: Response) => void;
      convexAnswer = () => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response;
      const pending: Promise<unknown>[] = [];
      const ctx = { waitUntil: (promise: Promise<unknown>) => pending.push(promise) } as unknown as ExecutionContext;

      const first = fetchHomeSnapshot(ENV.CONVEX_ORIGIN, "context-lc", ctx);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await first).toBeNull();

      answer(Response.json(SITE));
      await Promise.all(pending);
      expect(await fetchHomeSnapshot(ENV.CONVEX_ORIGIN, "context-lc", ctx)).toEqual(SITE);
      expect(homeCalls()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the block", () => {
  it("cannot close its own element or open a comment", () => {
    const hostile: HomeSnapshot = {
      ...SITE,
      pages: [{ path: "index.md", routePath: "/", title: "</script><script>alert(1)</script>", markdown: "<!-- x --> & \u2028" }],
    };
    const html = injectHomeSnapshot(HTML, hostile);
    const block = html.slice(html.indexOf(HOME_SITE_ELEMENT_ID));
    expect(block.indexOf("</script>")).toBe(block.lastIndexOf("</script>"));
    expect(block).not.toContain("<!--");
    expect(carried(html)).toEqual(hostile);
  });

  it("names its fields: nothing Convex adds later reaches the page", () => {
    const parsed = parseHomeSnapshot({
      ...SITE,
      workspaceId: "w1",
      pages: [{ ...SITE.pages[0], objectKey: "website/index.md", audience: "public" }],
    });
    expect(parsed).toEqual({ ...SITE, pages: [SITE.pages[0]] });
  });

  it("carries only inline pictures under emoji names, so a visitor's browser fetches nothing", () => {
    const parsed = parseHomeSnapshot({
      ...SITE,
      emoji: {
        ...SITE.emoji,
        tracker: "https://attacker.example/pixel.gif",
        script: "data:text/html;base64,PHNjcmlwdD4=",
        svg: "data:image/svg+xml;base64,PHN2Zz4=",
        "../escape": "data:image/png;base64,iVBORw0KGgo=",
        quoted: 'data:image/png;base64,iVBOR"onerror=',
      },
    });
    expect(parsed?.emoji).toEqual(SITE.emoji);
    expect(parseHomeSnapshot({ ...SITE, emoji: ["data:image/png;base64,AAAA"] })?.emoji).toEqual({});
    expect(parseHomeSnapshot({ ...SITE, emoji: undefined })?.emoji).toEqual({});
  });

  it("carries a page's pasted pictures inline under stored leaves, and nothing a browser would fetch", () => {
    const parsed = parseHomeSnapshot({
      ...SITE,
      images: {
        ...SITE.images,
        "tracker.png": "https://attacker.example/pixel.gif",
        "script.png": "data:text/html;base64,PHNjcmlwdD4=",
        "vector.svg": "data:image/svg+xml;base64,PHN2Zz4=",
        "../privacy.png": "data:image/png;base64,iVBORw0KGgo=",
        "quoted.png": 'data:image/png;base64,iVBOR"onerror=',
        "huge.png": `data:image/png;base64,${"A".repeat(3_000_000)}`,
      },
    });
    expect(parsed?.images).toEqual(SITE.images);
    expect(parseHomeSnapshot({ ...SITE, images: ["data:image/png;base64,AAAA"] })?.images).toEqual({});
    expect(parseHomeSnapshot({ ...SITE, images: undefined })?.images).toEqual({});
  });

  it("stops carrying pictures once the pages' pictures together pass the cap", () => {
    const big = `data:image/png;base64,${"A".repeat(2_800_000)}`;
    const parsed = parseHomeSnapshot({ ...SITE, images: { "a.png": big, "b.png": big, "c.png": big } });
    expect(Object.keys(parsed?.images ?? {})).toEqual(["a.png", "b.png"]);
  });

  it("an HTML document with no head is left as it is", () => {
    expect(injectHomeSnapshot("<p>hi</p>", SITE)).toBe("<p>hi</p>");
  });
});
