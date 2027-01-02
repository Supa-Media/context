/**
 * `/_site/page` keeps a site's page at the edge per revision, so the bucket is
 * read once per Publish rather than on every visit. What is checked here: a
 * second visit under the same revision reads nothing but the revision; a new
 * revision asks again; an answer Convex says not to keep is not kept; a
 * customer's domain can only ever ask for its own handle; every failure is a
 * 503 the app answers by asking Convex itself.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { pageKey, parseSitePage, sitePageAsk } from "./sitePages";

const ENV = {
  EXPO_ORIGIN: "https://context.expo.app",
  CONVEX_ORIGIN: "https://example-deployment.convex.site",
};
const CTX = {
  waitUntil: (promise: Promise<unknown>) => void promise,
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

const PAGE = {
  kind: "page",
  siteName: "Acme",
  routePath: "/about",
  audience: "public",
  title: "About",
  description: null,
  markdown: "We make things.\n",
  navigation: [{ title: "About", routePath: "/about" }],
};

let revision: string | null;
let pageAnswer: () => Response;
let checkAnswer: () => Response;
/** What `/site/revision` adds when it is asked to check the live note too. */
let standing: Record<string, unknown>;
let asked: Array<{ path: string; body: unknown }>;
let stored: Map<string, Response>;

beforeEach(() => {
  revision = "4:rel_1:scanned";
  pageAnswer = () => Response.json({ revision, cacheable: true, address: PAGE });
  // Unclear by default, which is a reason to ask for the whole answer and never to serve the copy.
  checkAnswer = () => new Response("down", { status: 500 });
  standing = {};
  asked = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const body = init?.body === undefined ? null : JSON.parse(String(init.body));
      asked.push({ path: url.pathname, body });
      if (url.pathname === "/site/revision") return Response.json({ revision, ...(isCheck({ body }) ? standing : {}) });
      if (url.pathname === "/site/page") return isCheck({ body }) ? checkAnswer() : pageAnswer();
      if (url.pathname === "/domain/resolve") return Response.json({ handle: "acme", homeSlug: "welcome" });
      return new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
    }),
  );
  stored = new Map<string, Response>();
  vi.stubGlobal("caches", {
    default: {
      match: async (request: Request) => stored.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => void stored.set(request.url, response),
      delete: async (request: Request) => stored.delete(request.url),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const visit = (url: string, method = "GET") =>
  worker.fetch(new Request(url, { method }), ENV as never, CTX);
const isCheck = (call: { body: unknown }) => (call.body as { check?: boolean } | null)?.check === true;
const pagesAsked = () => asked.filter((call) => call.path === "/site/page" && !isCheck(call));
const checksAsked = () => asked.filter((call) => call.path === "/site/page" && isCheck(call));
/** The last check is more than five minutes old; the copy itself is still held. */
const ageOutChecks = () => {
  for (const key of [...stored.keys()]) if (/-checked\/|-visit\/.*\/lately\//.test(key)) stored.delete(key);
};

describe("a page is read once per revision", () => {
  it("serves the second visit from the copy, asking only the revision", async () => {
    const first = await visit("https://context.lc/_site/page?handle=acme&path=%2Fabout");
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual(PAGE);
    expect(first.headers.get("Cache-Control")).toBe("no-store");
    expect(first.headers.get("X-Robots-Tag")).toContain("noindex");
    // Which revision it was made under, for an app that was handed it early (`pageAhead.ts`).
    expect(first.headers.get("Site-Revision")).toBe(encodeURIComponent(revision!));

    const second = await visit("https://context.lc/_site/page?handle=acme&path=%2Fabout");
    expect(await second.json()).toEqual(PAGE);
    expect(pagesAsked()).toHaveLength(1);
    expect(asked.filter((call) => call.path === "/site/revision")).toHaveLength(2);
    expect(pagesAsked()[0]!.body).toEqual({ handle: "acme", routePath: "/about" });
  });

  it("asks again when the revision moves", async () => {
    await visit("https://context.lc/_site/page?handle=acme&path=%2Fabout");
    revision = "5:rel_2:scanned";
    await visit("https://context.lc/_site/page?handle=acme&path=%2Fabout");
    expect(pagesAsked()).toHaveLength(2);
  });

  it("does not keep what Convex says not to", async () => {
    pageAnswer = () =>
      Response.json({ revision, cacheable: false, address: { kind: "unavailable", siteName: "Acme", navigation: [] } });
    await visit("https://context.lc/_site/page?handle=acme&path=%2Fabout");
    const again = await visit("https://context.lc/_site/page?handle=acme&path=%2Fabout");
    expect(await again.json()).toMatchObject({ kind: "unavailable" });
    expect(pagesAsked()).toHaveLength(2);
  });

  it("keeps each address, and each legacy slug, apart", async () => {
    await visit("https://context.lc/_site/page?handle=acme&path=%2Fabout");
    await visit("https://context.lc/_site/page?handle=acme&path=%2Fteam");
    await visit("https://context.lc/_site/page?handle=acme&path=%2F&legacy=hello");
    await visit("https://context.lc/_site/page?handle=other&path=%2Fabout");
    expect(pagesAsked().map((call) => call.body)).toEqual([
      { handle: "acme", routePath: "/about" },
      { handle: "acme", routePath: "/team" },
      { handle: "acme", routePath: "/", legacySlug: "hello" },
      { handle: "other", routePath: "/about" },
    ]);
  });
});

describe("a copy not checked for five minutes", () => {
  const ABOUT = "https://context.lc/_site/page?handle=acme&path=%2Fabout";
  const NEWER = { ...PAGE, markdown: "Judged again.\n" };

  it("is served once Convex says the page still stands, and is made again behind the visit", async () => {
    await visit(ABOUT);
    ageOutChecks();
    checkAnswer = () => Response.json({ revision, kind: "page" });
    pageAnswer = () => Response.json({ revision, cacheable: true, address: NEWER });
    expect(await (await visit(ABOUT)).json()).toEqual(PAGE);
    expect(checksAsked().map((call) => call.body)).toEqual([{ handle: "acme", routePath: "/about", check: true }]);
    await vi.waitFor(async () => expect(await (await visit(ABOUT)).json()).toEqual(NEWER));
    expect(checksAsked()).toHaveLength(1);
  });

  it("is served at once when the live note was asked beside the revision and still publishes it", async () => {
    await visit(ABOUT);
    expect(asked.filter(isCheck)).toEqual([]);
    ageOutChecks();
    asked = [];
    standing = { page: "published", stands: true };
    expect(await (await visit(ABOUT)).json()).toEqual(PAGE);
    expect(asked[0]).toEqual({ path: "/site/revision", body: { handle: "acme", routePath: "/about", check: true } });
    expect(checksAsked()).toEqual([]);
    // Checked now, so the next visits ask only the revision.
    asked = [];
    await visit(ABOUT);
    expect(asked).toEqual([{ path: "/site/revision", body: { handle: "acme" } }]);
  });

  it("waits for that word longer than Convex takes to give up on the note", async () => {
    const limits = vi.spyOn(AbortSignal, "timeout");
    await visit(ABOUT);
    ageOutChecks();
    limits.mockClear();
    standing = { page: "published", stands: true };
    await visit(ABOUT);
    const convex = readFileSync(join(__dirname, "..", "..", "..", "apps/convex/functions/lib/publicRoutes/sitePage.ts"), "utf8");
    const noteLimit = Number(/STANDS_LIMIT_MS = ([\d_]+)/.exec(convex)![1]!.replaceAll("_", ""));
    expect(limits.mock.calls[0]![0]).toBeGreaterThanOrEqual(noteLimit + 1_000);
    limits.mockRestore();
  });

  it("is not served on that word for another revision, or for an answer that is not a page", async () => {
    await visit(ABOUT);
    ageOutChecks();
    standing = { page: "published", stands: true };
    revision = "5:rel_1:scanned";
    pageAnswer = () => Response.json({ revision, cacheable: true, address: NEWER });
    expect(await (await visit(ABOUT)).json()).toEqual(NEWER);

    const SIGN_IN = { kind: "authentication_required", siteName: "Acme", navigation: [], signInPath: "/login" };
    pageAnswer = () => Response.json({ revision, cacheable: true, address: SIGN_IN });
    stored.clear();
    await visit(ABOUT);
    ageOutChecks();
    pageAnswer = () => Response.json({ revision, cacheable: true, address: NEWER });
    expect(await (await visit(ABOUT)).json()).toEqual(NEWER);
  });

  it("is never served on any other answer: taken back, sign-in, another revision, no answer", async () => {
    const gone = { kind: "unavailable", siteName: "Acme", navigation: [] };
    for (const said of [
      () => Response.json({ revision, kind: "unavailable" }),
      () => Response.json({ revision, kind: "authentication_required" }),
      () => Response.json({ revision, kind: "unknown" }),
      () => Response.json({ revision: "5:rel_1:scanned", kind: "page" }),
      () => new Response("down", { status: 500 }),
    ]) {
      stored.clear();
      pageAnswer = () => Response.json({ revision, cacheable: true, address: PAGE });
      await visit(ABOUT);
      ageOutChecks();
      checkAnswer = said;
      pageAnswer = () => Response.json({ revision, cacheable: false, address: gone });
      expect(await (await visit(ABOUT)).json()).toEqual(gone);
      // And the copy went with it, so a later check that failed to notice has nothing to serve.
      expect([...stored.keys()].filter((key) => !key.includes("-visit/"))).toEqual([]);
    }
  });
});

describe("/_site/revision", () => {
  it("answers the site's revision, and a customer's domain only its own", async () => {
    const answer = await visit("https://context.lc/_site/revision?handle=acme");
    expect(await answer.json()).toEqual({ revision });
    expect(answer.headers.get("Cache-Control")).toBe("no-store");
    await visit("https://docs.acme.com/_site/revision?handle=victim");
    expect(asked.filter((call) => call.path === "/site/revision").map((call) => call.body)).toEqual([{ handle: "acme" }, { handle: "acme" }]);
    expect((await visit("https://context.lc/_site/revision?handle=NO!")).status).toBe(400);
    expect((await visit("https://context.lc/_site/revision?handle=acme", "POST")).status).toBe(405);
  });
});

describe("an answer Convex calls incomplete", () => {
  const ABOUT = "https://context.lc/_site/page?handle=acme&path=%2Fabout";
  const UNSTYLED = { ...PAGE, markdown: "We make things.\n" };
  const STYLED = { ...PAGE, design: { frame: null, template: null, css: ".ctx-site h1{color:red}", fonts: [] } };

  it("is answered with the copy kept for the same revision, and is never kept itself", async () => {
    pageAnswer = () => Response.json({ revision, cacheable: true, address: STYLED });
    await visit(ABOUT);
    ageOutChecks();
    // Part of the page could not be read just now: Convex answers without its look.
    pageAnswer = () => Response.json({ revision, cacheable: false, stale: true, address: UNSTYLED });
    const during = await visit(ABOUT);
    expect(await during.json()).toEqual(STYLED);
    // Nothing of the incomplete answer was kept: the next visit asks again.
    ageOutChecks();
    await visit(ABOUT);
    expect(pagesAsked()).toHaveLength(3);
  });

  it("is passed on as it is when there is no copy for this revision", async () => {
    pageAnswer = () => Response.json({ revision, cacheable: true, address: STYLED });
    await visit(ABOUT);
    revision = "5:rel_2:scanned";
    pageAnswer = () => Response.json({ revision, cacheable: false, stale: true, address: UNSTYLED });
    expect(await (await visit(ABOUT)).json()).toEqual(UNSTYLED);
  });

  it("never stands in for an answer Convex did not call incomplete", async () => {
    pageAnswer = () => Response.json({ revision, cacheable: true, address: STYLED });
    await visit(ABOUT);
    ageOutChecks();
    // A restriction: the page is gone, and that is the answer.
    const gone = { kind: "unavailable", siteName: "Acme", navigation: [] };
    pageAnswer = () => Response.json({ revision, cacheable: false, address: gone });
    expect(await (await visit(ABOUT)).json()).toEqual(gone);
  });

  it("reads `stale` only beside an answer that may not be kept", () => {
    expect(parseSitePage({ revision: "4:r:scanned", cacheable: false, stale: true, address: PAGE })?.stale).toBe(true);
    expect(parseSitePage({ revision: "4:r:scanned", cacheable: true, stale: true, address: PAGE })?.stale).toBe(false);
    expect(parseSitePage({ revision: null, cacheable: false, stale: true, address: PAGE })?.stale).toBe(false);
  });
});

describe("a customer's domain", () => {
  it("asks for its own handle, whatever the query says", async () => {
    const response = await visit("https://docs.acme.com/_site/page?handle=victim&path=%2F&legacy=theirs");
    expect(response.status).toBe(200);
    expect(pagesAsked()[0]!.body).toEqual({ handle: "acme", routePath: "/", legacySlug: "welcome" });
    expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
  });

  it("only offers its home slug on /", async () => {
    await visit("https://docs.acme.com/_site/page?path=%2Fabout&legacy=theirs");
    expect(pagesAsked()[0]!.body).toEqual({ handle: "acme", routePath: "/about" });
  });
});

describe("failures", () => {
  it("is a 503 when Convex does not answer, and nothing is kept", async () => {
    pageAnswer = () => new Response("down", { status: 500 });
    expect((await visit("https://context.lc/_site/page?handle=acme&path=%2Fabout")).status).toBe(503);
    pageAnswer = () => Response.json({ revision, cacheable: true, address: { kind: "surprise" } });
    expect((await visit("https://context.lc/_site/page?handle=acme&path=%2Fabout")).status).toBe(503);
  });

  it("refuses a malformed ask without asking anybody", async () => {
    for (const url of [
      "https://context.lc/_site/page?handle=acme",
      "https://context.lc/_site/page?handle=ACME!&path=%2F",
      "https://context.lc/_site/page?handle=acme&path=about",
      "https://context.lc/_site/page?handle=acme&path=%2F%0Aevil",
      "https://context.lc/_site/page?handle=acme&path=%2F&legacy=..%2Fx",
    ]) {
      expect((await visit(url)).status).toBe(400);
    }
    expect((await visit("https://context.lc/_site/page?handle=acme&path=%2F", "POST")).status).toBe(405);
    expect(asked.filter((call) => call.path.startsWith("/site/"))).toEqual([]);
  });
});

describe("pieces", () => {
  it("builds its key from checked parts only", () => {
    const ask = sitePageAsk(new URL("https://context.lc/_site/page?handle=acme&path=%2Fa%2Fb"), null)!;
    expect(pageKey(ask, "4:rel_1:scanned").url).toBe(
      "https://site-page.invalid/v8/acme/4%3Arel_1%3Ascanned/%2Fa%2Fb",
    );
  });

  it("never keeps an answer with no revision", () => {
    expect(parseSitePage({ revision: null, cacheable: true, address: PAGE })?.cacheable).toBe(false);
    expect(parseSitePage({ revision: 4, cacheable: true, address: PAGE })).toBeNull();
    expect(parseSitePage(null)).toBeNull();
  });
});
