/**
 * A published page sent as finished HTML (`finishedPage.ts`). What is checked:
 * the document holds the page's words with no app in it, on both kinds of
 * host; every page the app has to draw still gets the app; a page taken back
 * is not served, whichever way that is learned; nothing a site writes can run
 * or leave its element; and the page's own script notices a move.
 */
import { createContext, runInContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "./index";
import { DEFAULT_LOOK_SCRIPT } from "@context/shared/src/siteDesign/defaultPage";
import { APPEARANCE_SCRIPT, PAGE_SCRIPT } from "./finishedPage";
import { FIRST_TOUCH_SCRIPT } from "./publicFirstTouch";

const ENV: Env = { EXPO_ORIGIN: "https://context.expo.app", CONVEX_ORIGIN: "https://convex.example", CLEAN_URLS: "on" };
const CTX = { waitUntil: (promise: Promise<unknown>) => void promise, passThroughOnException: () => {} } as unknown as ExecutionContext;
const APP = '<html><div id="root"></div></html>';
const PHOTO = `data:image/webp;base64,${btoa("x".repeat(9_000))}`;

const PAGE = {
  kind: "page",
  siteName: "Acme & Co",
  routePath: "/about",
  audience: "public",
  title: "About",
  description: "What we \"make\"",
  markdown: "# About\n\nWe make things. [Team](/team#leads), [out](https://example.com), [note](/s/abc)\n\n![[paste-0123456789abcdef.webp]]\n",
  navigation: [{ title: "Home", routePath: "/" }],
  images: { "paste-0123456789abcdef.webp": PHOTO },
  design: { frame: null, template: null, css: ".ctx-site h1 { color: red }", fonts: ["https://fonts.googleapis.com/css2?family=Inter"] },
};

let revision: string;
let standing: string;
let stands: boolean;
let memberParts: boolean;
let answer: Record<string, unknown>;
let checked: Record<string, unknown> | null;
let asked: string[];
let stored: Map<string, Response>;

beforeEach(() => {
  revision = "4:rel_1:scanned";
  standing = "published";
  stands = false;
  memberParts = false;
  answer = { cacheable: true, address: PAGE };
  checked = null;
  asked = [];
  stored = new Map();
  vi.stubGlobal("fetch", async (input: Request | string, init?: RequestInit) => {
    const request = typeof input === "string" ? new Request(input, init) : input;
    const { pathname } = new URL(request.url);
    const body = request.method === "POST" ? ((await request.json()) as { check?: boolean }) : {};
    asked.push(body.check === true && pathname === "/site/page" ? `${pathname} check` : pathname);
    if (pathname === "/domain/resolve") return Response.json({ handle: "acme", homeSlug: null });
    if (pathname === "/site/revision") return Response.json({ revision, page: standing, ...(memberParts ? { memberParts } : {}), ...(body.check === true && stands ? { stands } : {}) });
    if (pathname === "/site/page" && body.check === true) return checked === null ? new Response("", { status: 500 }) : Response.json(checked);
    if (pathname === "/site/page") return Response.json({ revision, ...answer });
    return new Response(APP, { headers: { "Content-Type": "text/html" } });
  });
  vi.stubGlobal("caches", {
    default: {
      match: async (request: Request) => stored.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => void stored.set(request.url, response),
      delete: async (request: Request) => stored.delete(request.url),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const open = (url: string, method = "GET") => worker.fetch(new Request(url, { method }), ENV, CTX);
const body = async (url: string) => (await open(url)).text();
const ABOUT = "https://context.lc/acme/about";
const OWN = "https://acme.ctxlc.site/about";
const withDesign = (design: Record<string, unknown>) => ({ cacheable: true, address: { ...PAGE, design: { ...PAGE.design, ...design } } });

describe("a public page with the site's own design", () => {
  it("is the document itself, with its words and none of the app", async () => {
    for (const url of [ABOUT, OWN]) {
      const response = await open(url);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain("We make things.");
      expect(html).toContain("<title>About · Acme &amp; Co</title>");
      expect(html).toContain('content="What we &quot;make&quot;"');
      expect(html).toContain(".ctx-site h1 { color: red }");
      expect(html).toContain('href="https://fonts.googleapis.com/css2?family=Inter"');
      expect(html).not.toContain('id="root"');
      expect(html).not.toContain("_expo");
      expect(html).toContain(`content="${revision}" data-handle="acme"`);
    }
  });

  it("links to the site's other pages where they are on this host, and leaves every other link", async () => {
    const shared = await body(ABOUT);
    expect(shared).toContain('href="/acme/team#leads"');
    expect(shared).toContain('href="/acme"');
    const own = await body(OWN);
    expect(own).toContain('href="/team#leads"');
    for (const html of [shared, own]) {
      expect(html).toContain('href="https://example.com"');
      expect(html).toContain('href="/s/abc"');
    }
  });

  it("shows each picture from its own address, answered without asking for the page again", async () => {
    const html = await body(ABOUT);
    expect(html).not.toContain(PHOTO.slice(0, 100));
    const src = /src="(\/_site\/picture\/[^"]+)"/.exec(html)![1]!.replace(/&amp;/g, "&");
    const picture = await open(`https://context.lc${src}`);
    expect(picture.headers.get("Content-Type")).toBe("image/webp");
    expect((await picture.arrayBuffer()).byteLength).toBe(9_000);
    expect(asked.filter((path) => path === "/site/page")).toHaveLength(1);
  });

  it("asks only the revision on the next visit, and answers HEAD without the page", async () => {
    await body(ABOUT);
    asked = [];
    expect(await body(ABOUT)).toContain("We make things.");
    const head = await open(ABOUT, "HEAD");
    expect(await head.text()).toBe("");
    expect(asked).toEqual(["/site/revision", "/site/revision"]);
  });

  it("may be held by no cache, the app's service worker included, and runs only our script", async () => {
    const response = await open(ABOUT);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Vary")).toBe("*");
    expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
    const hash = (await Promise.all([PAGE_SCRIPT, FIRST_TOUCH_SCRIPT, APPEARANCE_SCRIPT, DEFAULT_LOOK_SCRIPT].map(async (script) => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
      return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
    }))).join(" ");
    const policy = response.headers.get("Content-Security-Policy")!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain(`script-src ${hash};`);
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).toContain(
      "frame-src https://page.ctxlc.site/_page/ https://open.spotify.com https://www.instagram.com/p/ https://www.instagram.com/reel/ https://www.instagram.com/tv/;",
    );
    // Not the app's own, which would report every one of these pages.
    expect(response.headers.get("Content-Security-Policy-Report-Only")).toBe(policy);
    const html = await response.text();
    expect(html.match(/<script/g)).toHaveLength(2);
    expect(html).toContain(`<script data-cfasync="false">${PAGE_SCRIPT}</script>`);
    expect(html).toContain(`<script data-cfasync="false">${FIRST_TOUCH_SCRIPT}</script>`);
    // A site's own host is nobody's way into Context, so nothing is noted there.
    expect(await body(OWN)).not.toContain(FIRST_TOUCH_SCRIPT);
  });
});

describe("a public page with the default look", () => {
  const plain = (over: Record<string, unknown> = {}) => ({ cacheable: true, address: { ...PAGE, design: undefined, ...over } });
  beforeEach(() => {
    answer = plain();
  });

  it("is the document itself, with the site's name, menu and footer, and none of the app", async () => {
    for (const [url, home] of [[ABOUT, "/acme"], [OWN, "/"]] as const) {
      const html = await body(url);
      expect(html).toContain("We make things.");
      expect(html).toContain('<h1 class="title">About</h1>');
      expect(html).toContain(`<a class="name" data-ctx-path="/" href="${home}">Acme &amp; Co</a>`);
      expect(html).toContain(`<nav id="menu"><a data-ctx-path="/" href="${home}">Home</a></nav>`);
      expect(html).toContain("Made with Context");
      expect(html).toContain(`href="${url === ABOUT ? "/acme" : ""}/team#leads"`);
      expect(html).toMatch(/<img src="\/_site\/picture\//);
      expect(html).not.toContain('id="root"');
      expect(html).not.toContain("_expo");
      expect(html).toContain(DEFAULT_LOOK_SCRIPT);
      expect(html).toContain(PAGE_SCRIPT);
    }
  });

  it("follows the person's own Light or Dark on context.lc, where they chose it", async () => {
    expect(await body(ABOUT)).toContain(APPEARANCE_SCRIPT);
    expect(await body(OWN)).not.toContain(APPEARANCE_SCRIPT);
  });

  it("turns nothing a page writes into markup", async () => {
    const evil = '"><script>alert(1)</script>';
    answer = plain({
      siteName: evil,
      title: evil,
      markdown: `${evil}\n\n## ${evil}\n\n- \`${evil}\`\n\n> ${evil}\n\n\`\`\`\n${evil}\n\`\`\`\n\n| ${evil} |\n| --- |\n| ${evil} |\n\n![[paste-0123456789abcdef.png|${evil}]]\n\n[x](javascript:alert(1)) [y](https://e.com/"onclick=alert(1))\n`,
      navigation: [{ title: evil, routePath: `/${evil}` }],
    });
    for (const url of [ABOUT, OWN]) {
      const html = await body(url);
      const words = html.split("</head>")[1]!;
      expect(words).toContain("&lt;script&gt;alert(1)");
      expect(words.replaceAll(/<script data-cfasync="false">/g, "")).not.toContain("<script");
      expect(words).not.toContain('"onclick=');
      expect(words).not.toContain('href="javascript:');
    }
  });

  it("draws a page that names a picture after something every object has", async () => {
    answer = plain({ markdown: ":constructor: ![[constructor]] ![x](constructor)\n\n![[toString.png]]\n" });
    expect(await body(ABOUT)).toContain(":constructor:");
  });

  it("keeps a code block's first empty line, and a phone number in its own tab", async () => {
    answer = plain({ markdown: "```\n\nsecond\n```\n\n[Call](tel:+15550100)\n" });
    const html = await body(ABOUT);
    expect(html).toContain("<pre>\n\nsecond</pre>");
    expect(html).toContain('<a href="tel:+15550100">Call</a>');
  });

  it("is gone when it is taken back, as any other page is", async () => {
    await body(ABOUT);
    await body(OWN);
    answer = { cacheable: false, address: { kind: "unavailable", siteName: "Acme", navigation: [] } };
    revision = "5:rel_1:scanned";
    for (const url of [ABOUT, OWN]) expect(await body(url)).not.toContain("We make things.");
  });

  it("opens and closes its menu, and reports the address it is read at", () => {
    const click: (() => void)[] = [];
    const site = { open: false, classList: { toggle: () => (site.open = !site.open) } };
    const button = { textContent: "Menu", expanded: "false", addEventListener: (_: string, run: () => void) => click.push(run), setAttribute: (_: string, value: string) => void (button.expanded = value) };
    const report = { href: "mailto:help@example.com?subject=Report" };
    const document = { querySelector: (name: string) => ({ ".site": site, ".menu": button, "a.report": report })[name] };
    runInContext(DEFAULT_LOOK_SCRIPT, createContext({ document, location: { href: ABOUT } }));
    expect(report.href).toBe(`mailto:help@example.com?subject=${encodeURIComponent(`Report: ${ABOUT}`)}`);
    click[0]!();
    expect([site.open, button.textContent, button.expanded]).toEqual([true, "Close", "true"]);
    click[0]!();
    expect([site.open, button.textContent, button.expanded]).toEqual([false, "Menu", "false"]);
  });
});

describe("what the app still draws", () => {
  const app = async (url: string) => expect(await body(url)).toBe(APP);

  it("an address with no public page, without waiting for the page", async () => {
    standing = "missing";
    await app(OWN);
    expect(asked).not.toContain("/site/page");
  });

  it("a page with a form, or parts its address chooses", async () => {
    for (const template of [
      '<form data-context-form="@acme/intake"><input name="a"></form>',
      '<p data-context-if="paid">Thanks</p>',
      '<form data-context-form="@acme/intake"><input name="a" data-context-param="a"></form>',
    ]) {
      stored.clear();
      answer = withDesign({ template });
      await app(ABOUT);
      await app(OWN);
      // And that is remembered: the second visit does not work it out again.
      // However long ago the page was last checked.
      for (const key of [...stored.keys()]) if (key.includes("-checked/")) stored.delete(key);
      asked = [];
      await app(ABOUT);
      expect(asked).toEqual(["/site/revision", "/acme/about"]);
    }
  });

  it("a members-only page, an old short link, and any answer that may not be kept", async () => {
    for (const next of [
      { cacheable: true, address: { kind: "authentication_required", siteName: "Acme", navigation: [], signInPath: "/login" } },
      { cacheable: true, address: { kind: "legacy_short_link", handle: "acme", slug: "about" } },
      { cacheable: true, address: { ...PAGE, audience: "members" } },
      { cacheable: false, address: PAGE },
      { cacheable: false, stale: true, address: PAGE },
    ]) {
      stored.clear();
      answer = next;
      await app(ABOUT);
      await app(OWN);
    }
  });

  it("any page of a site with a members-only part, where people are signed in", async () => {
    answer = { cacheable: true, memberParts: true, address: PAGE };
    await app(ABOUT);
    expect(await body(OWN)).toContain("We make things.");
    // And once the control plane says so with the revision, the app is sent without waiting for the page.
    stored.clear();
    memberParts = true;
    asked = [];
    await app(ABOUT);
    expect(asked).not.toContain("/site/page");
    expect(await body(OWN)).toContain("We make things.");
  });

  it("a page whose answer does not come in time, or not at all", async () => {
    vi.useFakeTimers();
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: Request | string, init?: RequestInit) => {
      if (typeof input === "string" && input.endsWith("/site/page")) return await new Promise<Response>(() => {});
      return await real(input, init);
    });
    const late = body(ABOUT);
    await vi.advanceTimersByTimeAsync(6_100);
    expect(await late).toBe(APP);
    vi.stubGlobal("fetch", async (input: Request | string, init?: RequestInit) => {
      if (typeof input === "string" && input.endsWith("/site/page")) throw new Error("down");
      return await real(input, init);
    });
    await app(ABOUT);
  });
});

describe("a page taken back", () => {
  const taken = { cacheable: false, address: { kind: "unavailable", siteName: "Acme", navigation: [] } };
  const gone = async () => {
    for (const url of [ABOUT, OWN]) expect(await body(url)).not.toContain("We make things.");
  };
  beforeEach(async () => {
    await body(ABOUT);
    await body(OWN);
    answer = taken;
  });

  it("is gone at once when the site's revision moves or a restriction is pending", async () => {
    revision = "5:rel_1:scanned";
    await gone();
    revision = "4:rel_1:scanned:pending";
    standing = "unknown";
    await gone();
  });

  it("is a 404 on context.lc when the site no longer has it", async () => {
    revision = "5:rel_1:scanned";
    standing = "missing";
    expect((await open("https://context.lc/acme/about/us")).status).toBe(404);
  });

  it("is not served a second time when only what it names changed and it could not be made again", async () => {
    for (const key of [...stored.keys()]) if (key.includes("-checked/")) stored.delete(key);
    checked = { revision, kind: "page" };
    answer = { cacheable: true, address: { kind: "nonsense" } };
    expect(await body(ABOUT)).toContain("We make things.");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await body(ABOUT)).toBe(APP);
  });

  it("is served after a quiet spell on one question, when the live note still publishes it", async () => {
    for (const key of [...stored.keys()]) if (/-checked\/|\/lately\//.test(key)) stored.delete(key);
    asked = [];
    stands = true;
    expect(await body(ABOUT)).toContain("We make things.");
    // Behind the visit the page is read again; nothing else was asked before it was sent.
    expect(asked[0]).toBe("/site/revision");
    expect(asked).not.toContain("/site/page check");
  });

  it("is gone within five minutes when no signal came: the live note is asked before the copy is served", async () => {
    for (const key of [...stored.keys()]) if (key.includes("-checked/")) stored.delete(key);
    checked = { revision, kind: "unavailable" };
    await gone();
    expect(asked).toContain("/site/page check");
  });
});

it("nothing a site writes can close the stylesheet or run", async () => {
  answer = withDesign({
    css: '.ctx-site a::after { content: "</style><script>alert(1)</script>" }',
    template: '<script>alert(2)</script><p onclick="alert(3)">{ page.title }</p>{ content }',
  });
  const html = await body(ABOUT);
  expect(html.match(/<script/gi)!.length).toBe(3);
  expect(html).toContain("<\\/style><script>alert(1)<\\/script>");
  expect(html).not.toContain("alert(2)");
  expect(html).not.toContain("onclick");
  const styles = html.slice(html.lastIndexOf("<style>"), html.indexOf("</head>"));
  expect(styles.match(/<\/style/gi)).toHaveLength(1);
});

describe("the page's script", () => {
  function run(links: string[]) {
    const on: Record<string, Array<(event: unknown) => void>> = {};
    const listen = (name: string, handler: (event: unknown) => void) => void (on[name] ??= []).push(handler);
    const state = { now: "r1", visible: "visible", reloads: 0, fetched: [] as string[], tick: () => {} };
    const session = new Map<string, string>();
    const meta = { content: "r1", getAttribute: () => "acme" };
    const document = {
      get visibilityState() { return state.visible; },
      querySelector: () => meta,
      querySelectorAll: () => links.map((pathname) => ({ pathname })),
      addEventListener: listen,
    };
    const context = createContext({
      document,
      location: { pathname: "/acme/about", reload: () => void state.reloads++ },
      sessionStorage: { getItem: (key: string) => session.get(key) ?? null, setItem: (key: string, value: string) => void session.set(key, value) },
      setInterval: (handler: () => void) => void (state.tick = handler),
      encodeURIComponent,
      fetch: async (url: string, init: { method?: string }) => {
        state.fetched.push(`${init.method ?? "GET"} ${url}`);
        return { ok: true, json: async () => ({ revision: state.now }) };
      },
    });
    (context as Record<string, unknown>).window = { addEventListener: listen };
    runInContext(PAGE_SCRIPT, context);
    return { state, fire: (name: string, event: unknown = {}) => on[name]?.forEach((handler) => handler(event)) };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  it("loads the page again when the site moved, and only while it is looked at", async () => {
    const { state, fire } = run([]);
    state.tick();
    await settle();
    expect(state.fetched).toEqual(["GET /_site/revision?handle=acme"]);
    expect(state.reloads).toBe(0);
    state.now = "r2";
    state.visible = "hidden";
    state.tick();
    await settle();
    expect(state.reloads).toBe(0);
    state.visible = "visible";
    fire("visibilitychange");
    await settle();
    expect(state.reloads).toBe(1);
    fire("pageshow", { persisted: true });
    await settle();
    expect(state.reloads).toBe(2);
  });

  it("has each linked page made ready once, never its own", async () => {
    const { state, fire } = run(["/acme", "/acme/about", "/acme/team", "/acme"]);
    fire("load");
    await settle();
    fire("load");
    await settle();
    expect(state.fetched).toEqual(["HEAD /acme", "HEAD /acme/team"]);
  });
});
