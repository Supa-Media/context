/**
 * The thin handler: turning a RouteDecision into a Response.
 *
 * route.test.ts and preview.test.ts cover the decisions and the rendering as
 * pure functions. What can only be checked here is the wiring — that the
 * User-Agent reaches the router at all, that a preview really is served
 * without touching the network, and that a person is proxied through untouched.
 *
 * `fetch` is stubbed in every test, so nothing in this file can reach the
 * network even by mistake.
 */
import { SHARE_CARDS } from "./preview/shareCards";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";

const ENV = {
  EXPO_ORIGIN: "https://context.expo.app",
  CONVEX_ORIGIN: "https://example-deployment.convex.site",
  // The gateway, answered by the same stub as everything else this file asks.
  GATEWAY: { fetch: (url: string, init?: RequestInit) => fetch(url, init) } as unknown as Fetcher,
};

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

const CRAWLER_UAS = {
  Slackbot: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
  Twitterbot: "Twitterbot/1.0",
  facebookexternalhit: "facebookexternalhit/1.1",
  WhatsApp: "WhatsApp/2.23.20.0 A",
  Discordbot: "Mozilla/5.0 (compatible; Discordbot/2.0)",
  LinkedInBot: "LinkedInBot/1.0 (compatible; Mozilla/5.0)",
  TelegramBot: "TelegramBot (like TwitterBot)",
  Applebot: "Mozilla/5.0 (compatible; Applebot/0.1)",
  Googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1)",
  bingbot: "Mozilla/5.0 (compatible; bingbot/2.0)",
};

/**
 * Stands in for the network. Tests that expect a passthrough swap in their own
 * implementation; every other test leaves this one in place, so any stray
 * upstream call fails loudly instead of silently succeeding.
 */
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("upstream fetch attempted");
  });
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * A stand-in `ExecutionContext`.
 *
 * `waitUntil` runs the promise rather than discarding it, so a test can await
 * the cache write the card path schedules; `passThroughOnException` is inert
 * because nothing here uses it.
 */
const CTX = {
  waitUntil: (promise: Promise<unknown>) => {
    void promise;
  },
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function get(path: string, userAgent?: string): Promise<Response> {
  const headers = userAgent ? { "User-Agent": userAgent } : undefined;
  return worker.fetch(
    new Request(`https://context.lc${path}`, { headers }),
    ENV,
    CTX,
  ) as Promise<Response>;
}

describe("every crawler gets server-rendered tags", () => {
  it.each(Object.entries(CRAWLER_UAS))("%s", async (_name, ua) => {
    const response = await get("/", ua);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8",
    );

    const html = await response.text();
    expect(html).toContain('<meta property="og:type" content="website">');
    expect(html).toContain('<meta property="og:site_name" content="Context">');
    expect(html).toContain(
      '<meta property="og:image" content="https://context.lc/og/less-chaos.png">',
    );
    expect(html).toContain(
      '<meta name="twitter:card" content="summary_large_image">',
    );
    expect(html).toContain('<link rel="canonical"');
  });

  it("never calls upstream to build a preview", async () => {
    // The point of the whole design: there is no lookup, so there is nothing
    // to leak and nothing to time. If this ever fails, someone has added a
    // workspace fetch to an unauthenticated code path.
    for (const path of ["/", "/login", "/@alice", "/@nobody", "/console/@alice/notes", "/s/nope"]) {
      await get(path, CRAWLER_UAS.Slackbot);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // The one lookup a bare top-level address makes: whether Context's own
  // homepage website (a fixed handle, public by intent) has a page there.
  // The path is never a workspace name, so no name the crawler typed reaches
  // the control plane as one.
  it("a bare address asks only whether the homepage website has that page", async () => {
    fetchSpy.mockImplementation(async () => Response.json({ title: null, description: null, siteName: null, cardVersion: null }));
    const response = await get("/alice", CRAWLER_UAS.Slackbot);
    expect(response.status).toBe(404);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const request = fetchSpy.mock.calls[0]!;
    expect(String(request[0])).toMatch(/\/site\/preview$/);
    expect(JSON.parse(String((request[1] as RequestInit).body))).toEqual({ handle: "context-lc", routePath: "/alice" });
  });

  it("does not let a shared cache hand the crawler shell to a person", async () => {
    const response = await get("/@alice", CRAWLER_UAS.Slackbot);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Vary")).toBe("User-Agent");
  });
});

describe("a person gets the app, untouched", () => {
  beforeEach(() => {
    fetchSpy.mockImplementation(
      (request: Request) =>
        new Response(`proxied:${request.url}`, {
          headers: { "Content-Type": "text/html" },
        }),
    );
  });

  // `/` is the one document that also asks for the homepage's site: see
  // homeSite.test.ts.
  it.each(["/login", "/@alice", "/console/storage"])(
    "a browser on %s is proxied to the Expo origin",
    async (path) => {
      const response = await get(path, BROWSER_UA);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      await expect(response.text()).resolves.toBe(
        `proxied:https://context.expo.app${path}`,
      );
    },
  );

  it("a request with no User-Agent is proxied, not previewed", async () => {
    const response = await get("/@alice");
    await expect(response.text()).resolves.toContain("proxied:");
  });

  it("passes the query string through", async () => {
    const response = await get("/login?next=%2Fconsole", BROWSER_UA);
    await expect(response.text()).resolves.toBe(
      "proxied:https://context.expo.app/login?next=%2Fconsole",
    );
  });

  it("serves the app from the versioned assets binding when it is present", async () => {
    const assets = vi.fn((request: Request) => new Response(`asset:${request.url}`));
    const response = (await worker.fetch(
      new Request("https://context.lc/console/storage?tab=connected", {
        headers: { "User-Agent": BROWSER_UA },
      }),
      { ...ENV, ASSETS: { fetch: assets } as unknown as Fetcher },
      CTX,
    )) as Response;

    await expect(response.text()).resolves.toBe(
      "asset:https://context.lc/console/storage?tab=connected",
    );
    expect(assets).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps auth on Convex when the assets binding is present", async () => {
    fetchSpy.mockImplementation((request: Request) => new Response(`proxied:${request.url}`));
    const assets = vi.fn(() => new Response("wrong upstream"));
    const response = (await worker.fetch(
      new Request("https://context.lc/api/auth/callback/github?code=abc"),
      { ...ENV, ASSETS: { fetch: assets } as unknown as Fetcher },
      CTX,
    )) as Response;

    await expect(response.text()).resolves.toBe(
      "proxied:https://example-deployment.convex.site/api/auth/callback/github?code=abc",
    );
    expect(assets).not.toHaveBeenCalled();
  });
});

describe("byte-identical previews for context links", () => {
  // The same guarantee preview.test.ts pins on the pure renderer, asserted
  // once more end to end — through the router, the handler, and the response
  // body — because that is the artefact an attacker actually receives.
  it("/@alice, /@bob and /@does-not-exist-anywhere are indistinguishable", async () => {
    const [alice, bob, nobody] = await Promise.all(
      ["/@alice", "/@bob", "/@does-not-exist-anywhere"].map(async (path) => {
        const response = await get(path, CRAWLER_UAS.Slackbot);
        return {
          status: response.status,
          contentType: response.headers.get("Content-Type"),
          cacheControl: response.headers.get("Cache-Control"),
          vary: response.headers.get("Vary"),
          body: await response.text(),
        };
      }),
    );

    expect(alice).toEqual(bob);
    expect(alice).toEqual(nobody);
    expect(alice!.body).toContain("Sign in to open this link.");
    expect(alice!.body).not.toContain("alice");
  });
});

describe("the OG card image", () => {
  it("is served as PNG bytes from the Worker itself", async () => {
    const response = await get("/og/card.png", CRAWLER_UAS.Slackbot);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=86400");

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });

  it("is the same image a browser gets", async () => {
    const response = await get("/og/card.png", BROWSER_UA);
    expect(response.headers.get("Content-Type")).toBe("image/png");
  });
});

describe("machine routes are unaffected by the crawler branch", () => {
  it("a crawler on an auth route is still proxied to Convex", async () => {
    fetchSpy.mockImplementation(
      (request: Request) => new Response(`proxied:${request.url}`),
    );

    const response = await get(
      "/api/auth/callback/github?code=abc",
      CRAWLER_UAS.Googlebot,
    );

    await expect(response.text()).resolves.toBe(
      "proxied:https://example-deployment.convex.site/api/auth/callback/github?code=abc",
    );
  });

  it("www redirects a crawler to the apex", async () => {
    const response = (await worker.fetch(
      new Request("https://www.context.lc/@alice", {
        headers: { "User-Agent": CRAWLER_UAS.Slackbot },
        redirect: "manual",
      }),
      ENV,
      CTX,
    )) as Response;

    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe("https://context.lc/@alice");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

/**
 * WHAT THE EDGE MAKES OF `openToAnyone`, WHICH NOTHING WAS CHECKING.
 *
 * `shareTitle` reads the field strictly — `=== true` — and its comment says
 * why: an upstream older than this deployment, newer than it, or compromised
 * must send the reader to sign in rather than promise them an open door. That
 * is the direction the whole file falls in.
 *
 * Nothing tested it. Relaxing that one expression to `!== false` passed all 252
 * checks, and would have made every share card — including the ones for links
 * that genuinely need an account — tell strangers "Open it — no account
 * needed". The `previewForShare` default is caught incidentally by two
 * description assertions; the *parsing* was not guarded at all, which is the
 * half an upstream change actually moves.
 *
 * Driven through the real worker with a stubbed upstream, so it covers the
 * wiring as well as the expression.
 */
describe("the edge only promises an open link when upstream says so", () => {
  const OPEN = /no account needed/i;
  const SIGN_IN = /sign in to read it/i;
  const TOKEN = "a".repeat(64);

  function upstreamReturns(payload: unknown): void {
    fetchSpy.mockImplementation(
      () =>
        new Response(JSON.stringify(payload), {
          headers: { "Content-Type": "application/json" },
        }),
    );
  }

  it("says no account is needed when upstream says exactly true", async () => {
    upstreamReturns({ title: "Chapter transition", openToAnyone: true });
    const html = await (await get(`/s/${TOKEN}`, CRAWLER_UAS.Slackbot)).text();
    expect(html).toMatch(OPEN);
  });

  it.each([
    ["the field is absent", { title: "Chapter transition" }],
    ["it is false", { title: "Chapter transition", openToAnyone: false }],
    ["it is a truthy non-boolean", { title: "Chapter transition", openToAnyone: "yes" }],
    ["it is 1", { title: "Chapter transition", openToAnyone: 1 }],
    ["it is null", { title: "Chapter transition", openToAnyone: null }],
  ])("asks for a sign-in when %s", async (_why, payload) => {
    upstreamReturns(payload);
    const html = await (await get(`/s/${TOKEN}`, CRAWLER_UAS.Slackbot)).text();
    expect(html, "an unknown must not become a promise of access").not.toMatch(OPEN);
    expect(html).toMatch(SIGN_IN);
  });

  it("a title-less share is the generic card whatever the flag says", async () => {
    upstreamReturns({ title: null, openToAnyone: true });
    const html = await (await get(`/s/${TOKEN}`, CRAWLER_UAS.Slackbot)).text();
    expect(html).not.toMatch(OPEN);
  });
});

describe("the note link Tex texts unfurls as a note", () => {
  // What iMessage's fetcher sends, from a Mac or a phone.
  const IMESSAGE_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) " +
    "Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0";

  it("asks the gateway exactly what the console link asks, and shows its title", async () => {
    fetchSpy.mockImplementation(async () => Response.json({ title: "Launch plan" }));
    const response = await get("/note/@nora/1-projects/launch%20plan.md", IMESSAGE_UA);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<meta property="og:title" content="Launch plan">');
    expect(html).not.toContain("og:image");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://gateway.invalid/share/note");
    expect(JSON.parse(String(init.body))).toEqual({ slug: "nora", path: "1-projects/launch plan.md" });
  });

  it("a clean console address shows a linked note's title, and the console's card for every other", async () => {
    fetchSpy.mockImplementation(async () => Response.json({ title: "Launch plan" }));
    const titled = await (await get("/console/nora/projects/launch-plan.md", IMESSAGE_UA)).text();
    expect(titled).toContain('<meta property="og:title" content="Launch plan">');
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://gateway.invalid/share/note");
    expect(JSON.parse(String(init.body))).toEqual({ slug: "nora", path: "projects/launch-plan.md" });

    fetchSpy.mockImplementation(async () => Response.json({ title: null }));
    const unlinked = await (await get("/console/nora/projects/secret.md", IMESSAGE_UA)).text();
    expect(unlinked).toContain('<meta property="og:title" content="Open in Context">');
    // The same bytes as a workspace's own address, and as a handle nobody holds.
    expect(unlinked).toBe(await (await get("/console/nora", IMESSAGE_UA)).text());
    expect(unlinked).toBe(await (await get("/console/nobody-here/x.md", IMESSAGE_UA)).text());
  });

  it("says only that it is a note when there is no title to show, the same for every note", async () => {
    fetchSpy.mockImplementation(async () => new Response("not found", { status: 404 }));
    const missing = await (await get("/note/@nora/1-projects/secret.md", IMESSAGE_UA)).text();
    const other = await (await get("/note/@someone-else/2-areas/x.md", IMESSAGE_UA)).text();
    expect(missing).toBe(other);
    expect(missing).toContain('<meta property="og:title" content="A note in Context">');
    expect(missing).not.toContain("og:image");
    expect(missing).not.toContain("secret");
    expect(missing).not.toContain("nora");
  });

  it("answers a path the console link refuses with the same card, without asking anyone", async () => {
    for (const path of ["/note/@nora/privacy.md", "/note/@nora/..%2F..%2Fx.md", "/note/@nora/.history/a.md", "/note/@BAD!/a.md"]) {
      const html = await (await get(path, IMESSAGE_UA)).text();
      expect(html).toContain('<meta property="og:title" content="A note in Context">');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("still hands a person the app", async () => {
    fetchSpy.mockImplementation(async () => new Response("<html>app</html>", { status: 200 }));
    const response = await get("/note/@nora/1-projects/a.md", BROWSER_UA);
    expect(await response.text()).toBe("<html>app</html>");
  });
});

/**
 * A linked page's card is its cover (owner, 2026-10-27: "Team links too";
 * `docs/decisions/privacy-and-sharing/page-covers.md`). The control plane says
 * when, by a version; the edge points at the share's own card address with it
 * and says the cover's portrait size.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `noteTitle` dropping `cover` → "a team-linked page unfurls with its cover, drawn portrait".
 *  2. `coverOf` and `coverPreview` both without the shape check → "a cover version that is not one is ignored".
 *  3. `coverSize` naming the portrait size for every version → "a page Tex drew a picture for unfurls wide".
 */
/**
 * A shared link shows one of the pictures this Worker holds (Dev, 2026-12-22).
 * The control plane names one; a name off the list, or a path in its place,
 * never reaches a tag.
 */
describe("a shared link shows the picture the control plane named", () => {
  const LINKS = [`/s/${"b".repeat(64)}`, "/note/@nora/1-projects/trip.md", "/@nora/trip"];

  it("for every kind of shared link, and the picture is served without an upstream", async () => {
    for (const card of SHARE_CARDS) {
      fetchSpy.mockImplementation(async () => Response.json({ title: "Trip plan", card }));
      for (const link of LINKS) {
        const html = await (await get(link, CRAWLER_UAS.Slackbot)).text();
        expect(html).toContain(`<meta property="og:image" content="https://context.lc/og/share-${card}.png">`);
      }
      fetchSpy.mockClear();
      const picture = await get(`/og/share-${card}.png`, CRAWLER_UAS.Slackbot);
      expect(picture.headers.get("content-type")).toBe("image/png");
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  });

  it("a name off the list leaves only the title", async () => {
    for (const card of ["../s/x", "note-trip.png?x=1", "FOLDER", 7, null, undefined]) {
      fetchSpy.mockImplementation(async () => Response.json({ title: "Trip plan", card }));
      for (const link of LINKS) {
        const html = await (await get(link, CRAWLER_UAS.Slackbot)).text();
        expect(html).toContain('<meta property="og:title" content="Trip plan">');
        expect(html).not.toContain("og:image");
      }
    }
  });
});

describe.each([
  ["an older token", "b".repeat(64)],
  ["a token that names its workspace", `cst1.k57a_b-c9.${"b".repeat(20)}-_${"B".repeat(21)}`],
])("a linked page unfurls with its cover, by %s", (_which, PAGE_TOKEN) => {

  it("a team-linked page unfurls with its cover, drawn portrait", async () => {
    fetchSpy.mockImplementation(async () => Response.json({ title: "Trip plan", cardToken: PAGE_TOKEN, children: [], cover: "0a1b2c3d" }));
    const html = await (await get("/note/@nora/1-projects/trip.page.md", CRAWLER_UAS.Slackbot)).text();
    expect(html).toContain(`<meta property="og:image" content="https://context.lc/og/s/${PAGE_TOKEN}.png?v=0a1b2c3d">`);
    expect(html).toContain('<meta property="og:image:width" content="1080">');
    expect(html).toContain('<meta property="og:image:height" content="1350">');
  });

  it("a link with a token unfurls with the cover too", async () => {
    fetchSpy.mockImplementation(async () => Response.json({ title: "Trip plan", openToAnyone: true, cover: "0a1b2c3d" }));
    const html = await (await get(`/s/Trip-plan-${PAGE_TOKEN}`, CRAWLER_UAS.Slackbot)).text();
    expect(fetchSpy).toHaveBeenCalledWith("https://gateway.invalid/share/preview", expect.objectContaining({ body: JSON.stringify({ token: PAGE_TOKEN }) }));
    expect(html).toContain(`content="https://context.lc/og/s/${PAGE_TOKEN}.png?v=0a1b2c3d"`);
    expect(html).toContain('<meta property="og:image:height" content="1350">');
  });

  it("a cover version that is not one is ignored", async () => {
    for (const cover of ["../../x", "0A1B2C3D", 12345678, "0a1b2c3d?x=1", "0a1b2c3d-wx", "0a1b2c3d-"]) {
      fetchSpy.mockImplementation(async () => Response.json({ title: "Trip plan", cardToken: PAGE_TOKEN, children: [], cover, card: "note-trip" }));
      const html = await (await get("/note/@nora/1-projects/trip.page.md", CRAWLER_UAS.Slackbot)).text();
      expect(html).not.toContain("1350");
      expect(html).not.toContain("x=1");
      expect(html).toContain('<meta property="og:image:width" content="1200">');
    }
  });

  it("a page Tex drew a picture for unfurls wide: its card is the 1200 x 630 title and drawing", async () => {
    fetchSpy.mockImplementation(async () => Response.json({ title: "Trip plan", cardToken: PAGE_TOKEN, children: [], cover: "0a1b2c3d-w" }));
    const html = await (await get("/note/@nora/1-projects/trip.page.md", CRAWLER_UAS.Slackbot)).text();
    expect(html).toContain(`<meta property="og:image" content="https://context.lc/og/s/${PAGE_TOKEN}.png?v=0a1b2c3d-w">`);
    expect(html).toContain('<meta property="og:image:width" content="1200">');
    expect(html).toContain('<meta property="og:image:height" content="630">');
    const { previewForShortLink } = await import("./preview");
    expect(previewForShortLink("Trip plan", "nora", "trip", "0a1b2c3d-w", true).imageSize).toBeUndefined();
    expect(previewForShortLink("Trip plan", "nora", "trip", "0a1b2c3d-w", true).imageUrl).toContain("0a1b2c3d-w");
  });

  it("a short link to a page says the cover's size", async () => {
    const { previewForShortLink } = await import("./preview");
    expect(previewForShortLink("Trip plan", "nora", "trip", "0a1b2c3d", true).imageSize).toEqual({ width: 1080, height: 1350 });
    expect(previewForShortLink("Trip plan", "nora", "trip", "0a1b2c3d").imageSize).toBeUndefined();
  });
});

/**
 * A page link opens the page viewer, not the app (owner, 2026-11-10: pages
 * should "open up seamlessly"; `pageViewer.ts`). The viewer is one file of the
 * web export, served for every page alike; a crawler still gets the note
 * link's card; an address the viewer can't serve goes to the app as before.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `pageViewerResponse` without the marker check → "serves the app's own page as the viewer? never".
 *  2. `noteLinkFrom` without `p` → "a crawler gets the note card for a page link".
 *  3. `pageViewerAddress` taking a plain note for a page → "an address the viewer can't serve goes to the app".
 */
describe("a page link opens the page viewer", () => {
  const VIEWER = '<!doctype html><div id="context-page-viewer" class="bar"></div>';
  function withAssets(body: string, status = 200) {
    // As Workers Static Assets answers by default (`html_handling: auto-trailing-slash`):
    // a path naming `index.html` is redirected to its folder, never served.
    const assets = vi.fn((request: Request) =>
      new URL(request.url).pathname.endsWith("/index.html")
        ? new Response(null, { status: 307, headers: { Location: new URL(request.url).pathname.replace(/index\.html$/, "") } })
        : new Response(body, { status, headers: { "X-Asked": request.url } }),
    );
    return { assets, env: { ...ENV, ASSETS: { fetch: assets } as unknown as Fetcher } };
  }
  async function open(path: string, env: unknown, userAgent = BROWSER_UA): Promise<Response> {
    return (await worker.fetch(new Request(`https://context.lc${path}`, { headers: { "User-Agent": userAgent } }), env as never, CTX)) as Response;
  }

  it("serves the viewer, the same bytes for every page, asking nobody about the note", async () => {
    const { assets, env } = withAssets(VIEWER);
    const one = await open("/p/@nora/projects/trip/plan.page.md", env);
    const two = await open("/p/@someone/x.page.md", env);
    expect(one.status).toBe(200);
    expect(one.headers.get("Content-Type")).toContain("text/html");
    expect(one.headers.get("Cache-Control")).toBe("no-store");
    expect(one.headers.get("X-Robots-Tag")).toContain("noindex");
    expect(await one.text()).toBe(await two.text());
    expect((assets.mock.calls[0][0] as Request).url).toBe("https://context.lc/drawing-assets/viewer/");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("serves the app's own page as the viewer? never: without the viewer, the link goes to the app", async () => {
    const { env } = withAssets("<html>the app's index</html>");
    const response = await open("/p/@nora/projects/trip/plan.page.md", env);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/note/@nora/projects/trip/plan.page.md");
  });

  it("an address the viewer can't serve goes to the app", async () => {
    const { assets, env } = withAssets(VIEWER);
    for (const [path, to] of [
      ["/p/@nora/plain-note.md", "/note/@nora/plain-note.md"],
      ["/p/@nora/..%2Fx.page.md", "/app"],
      ["/p/@nora/a%2Fb.page.md", "/app"],
      ["/p/nora/x.page.md", "/app"],
      ["/p/@BAD!/x.page.md", "/app"],
    ] as const) {
      const response = await open(path, env);
      expect(response.status, path).toBe(302);
      expect(response.headers.get("Location"), path).toBe(to);
    }
    expect(assets).not.toHaveBeenCalled();
  });

  it("a crawler gets the note card for a page link", async () => {
    fetchSpy.mockImplementation(async () => Response.json({ title: "Trip plan" }));
    const response = await get("/p/@nora/1-projects/trip.page.md", CRAWLER_UAS.Slackbot);
    const html = await response.text();
    expect(html).toContain('<meta property="og:title" content="Trip plan">');
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://gateway.invalid/share/note");
    expect(JSON.parse(String(init.body))).toEqual({ slug: "nora", path: "1-projects/trip.page.md" });
  });
});

/**
 * With Clean URLs on, the legacy note addresses are 301'd to their clean
 * console form for a person. That redirect used to run before the crawler
 * branch, so iMessage's fetcher followed it to `/console/<ws>/<path>`, which
 * has no note card, and showed the generic Context card ("a note link does
 * not unfurl for iMessage", Deploy to Production run 50572898393).
 */
describe("a legacy note link still unfurls as a note with Clean URLs on", () => {
  const IMESSAGE_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) " +
    "Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0";
  const CLEAN_ENV = { ...ENV, CLEAN_URLS: "on" };
  function ask(path: string, userAgent: string): Promise<Response> {
    return worker.fetch(
      new Request(`https://context.lc${path}`, { headers: { "User-Agent": userAgent } }),
      CLEAN_ENV as never,
      CTX,
    ) as Promise<Response>;
  }

  it.each([
    "/note/@nora/deploy-check.md",
    "/note/%40nora/deploy-check.md",
    "/note/@nora/1-projects/plan.md",
    "/p/@nora/deploy-check.md",
  ])("serves the note card to iMessage for %s instead of a 301", async (path) => {
    fetchSpy.mockImplementation(async () => new Response("not found", { status: 404 }));
    const response = await ask(path, IMESSAGE_UA);
    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();
    const html = await response.text();
    expect(html).toContain('<meta property="og:title" content="A note in Context">');
    expect(html).not.toContain("og:image");
  });

  it("serves a team-linked console note's own card to iMessage instead of a 301", async () => {
    // An unlinked console note keeps the generic card, so the title proves the note card ran.
    fetchSpy.mockImplementation(async () => Response.json({ title: "Launch plan" }));
    const response = await ask("/console/@nora?note=1-projects/launch-plan.md", IMESSAGE_UA);
    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();
    expect(await response.text()).toContain('<meta property="og:title" content="Launch plan">');
  });

  it("shows the note's title to iMessage, as it does with Clean URLs off", async () => {
    fetchSpy.mockImplementation(async () => Response.json({ title: "Launch plan" }));
    const html = await (await ask("/note/@nora/1-projects/launch-plan.md", IMESSAGE_UA)).text();
    expect(html).toContain('<meta property="og:title" content="Launch plan">');
  });

  it("still sends a person on the legacy note link to its clean address", async () => {
    const response = await ask("/note/@nora/deploy-check.md", BROWSER_UA);
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe("https://context.lc/console/nora/deploy-check.md");
  });

  it("still sends a person on the legacy console link to its clean address", async () => {
    const response = await ask("/console/@nora?note=deploy-check.md", BROWSER_UA);
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe("https://context.lc/console/nora/deploy-check.md");
  });
});
