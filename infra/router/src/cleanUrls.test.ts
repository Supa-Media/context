import { readFileSync, readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLEAN_URL_CONFLICT_NAMES,
  hasPercentEncoding,
  normalizeNotePath,
  normalizeWorkspaceSlug,
} from "@context/shared/src/cleanUrls.cjs";
import { route } from "./route";
import { cleanSiteLookupFrom, cleanUrlRedirect } from "./cleanUrls";
import worker, { type Env } from "./index";

const ORIGIN = "https://context.lc";
const CRAWLER = "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)";
const SHARE_TOKEN = "a".repeat(64);

function makeUrl(path: string, host = ORIGIN): URL {
  return new URL(path, host);
}

describe("Clean URLs (SUPA-233 Option A) — flag OFF by default", () => {
  it("preserves existing behavior for legacy console, handle, note, and workspace URLs when flag is OFF", () => {
    const legacyConsole = route(makeUrl("/console/%40supa?note=organization"));
    expect(legacyConsole).toEqual({
      kind: "proxy",
      upstream: "expo",
      path: "/console/%40supa?note=organization",
    });

    const legacySlug = route(makeUrl("/console/@supa?slug=%40supa"));
    expect(legacySlug).toEqual({
      kind: "proxy",
      upstream: "expo",
      path: "/console/@supa?slug=%40supa",
    });

    const encodedHandle = route(makeUrl("/%40kingdomcity-nyc"));
    expect(encodedHandle).toEqual({
      kind: "proxy",
      upstream: "expo",
      path: "/%40kingdomcity-nyc",
    });

    const bareWorkspace = route(makeUrl("/ada"));
    expect(bareWorkspace).toEqual({
      kind: "proxy",
      upstream: "expo",
      path: "/ada",
    });

    const legacyNote = route(makeUrl("/note/@supa/1-projects/overview.md"));
    expect(legacyNote).toEqual({
      kind: "proxy",
      upstream: "expo",
      path: "/note/@supa/1-projects/overview.md",
    });
  });
});

describe("Clean URLs (SUPA-233 Option A) — flag ON", () => {
  describe("published site and console canonical URLs", () => {
    it("routes canonical published site /<workspace> and /<workspace>/<path> to clean-site", () => {
      expect(route(makeUrl("/kingdomcity-nyc"), null, null, { cleanUrls: true })).toEqual({
        kind: "clean-site",
        handle: "kingdomcity-nyc",
        routePath: "/",
        path: "/kingdomcity-nyc",
      });

      expect(route(makeUrl("/kingdomcity-nyc/about"), null, null, { cleanUrls: true })).toEqual({
        kind: "clean-site",
        handle: "kingdomcity-nyc",
        routePath: "/about",
        path: "/kingdomcity-nyc/about",
      });

      expect(
        route(makeUrl("/kingdomcity-nyc/guides/getting-started"), null, null, { cleanUrls: true }),
      ).toEqual({
        kind: "clean-site",
        handle: "kingdomcity-nyc",
        routePath: "/guides/getting-started",
        path: "/kingdomcity-nyc/guides/getting-started",
      });
    });

    it("routes crawler requests on canonical published site URLs to site-preview with clean prefix", () => {
      const decision = route(makeUrl("/kingdomcity-nyc/about"), CRAWLER, null, { cleanUrls: true });
      expect(decision).toEqual({
        kind: "site-preview",
        handle: "kingdomcity-nyc",
        routePath: "/about",
        legacySlug: "about",
        origin: ORIGIN,
        prefix: "/kingdomcity-nyc",
      });
    });

    it("proxies canonical console URLs /console/<workspace> and /console/<workspace>/<note-path> without redirecting", () => {
      expect(route(makeUrl("/console/supa"), null, null, { cleanUrls: true })).toEqual({
        kind: "proxy",
        upstream: "expo",
        path: "/console/supa",
      });

      expect(route(makeUrl("/console/supa/organization"), null, null, { cleanUrls: true })).toEqual({
        kind: "proxy",
        upstream: "expo",
        path: "/console/supa/organization",
      });

      expect(
        route(makeUrl("/console/supa/1-projects/clean-urls/brief.md"), null, null, {
          cleanUrls: true,
        }),
      ).toEqual({
        kind: "proxy",
        upstream: "expo",
        path: "/console/supa/1-projects/clean-urls/brief.md",
      });
    });
  });

  describe("legacy 301 redirects with zero percent-encoding", () => {
    it.each([
      // Brief exact examples
      ["/console/%40supa?note=organization", `${ORIGIN}/console/supa/organization`],
      ["/console/@supa?slug=%40supa", `${ORIGIN}/console/supa`],
      ["/%40kingdomcity-nyc", `${ORIGIN}/kingdomcity-nyc`],
      // Other legacy console, handle, and note links
      ["/console/@supa?note=organization", `${ORIGIN}/console/supa/organization`],
      ["/console/@supa?slug=%40supa&note=1-projects%2Ffoo.md", `${ORIGIN}/console/supa/1-projects/foo.md`],
      ["/console/%40supa", `${ORIGIN}/console/supa`],
      ["/console/@supa", `${ORIGIN}/console/supa`],
      // A URL-safe stored path is carried verbatim; the app moves it to its clean path.
      ["/console/@supa?note=Projects%2FBrief.md", `${ORIGIN}/console/supa/Projects/Brief.md`],
      [
        "/console/@supa?note=1-projects%2Ffoo.md&comment=thread1",
        `${ORIGIN}/console/supa/1-projects/foo.md?comment=thread1`,
      ],
      ["/@kingdomcity-nyc", `${ORIGIN}/kingdomcity-nyc`],
      ["/@kingdomcity-nyc/about", `${ORIGIN}/kingdomcity-nyc/about`],
      ["/%40KingdomCity-NYC/My%20Page/", `${ORIGIN}/kingdomcity-nyc/my-page`],
      ["/note/@supa/1-projects/overview.md", `${ORIGIN}/console/supa/1-projects/overview.md`],
      ["/note/%40supa/Projects/Brief.md", `${ORIGIN}/console/supa/Projects/Brief.md`],
    ])("301 redirects %s -> %s with zero percent-encoding", (input, expected) => {
      const decision = route(makeUrl(input), null, null, { cleanUrls: true });
      expect(decision).toEqual({ kind: "redirect", location: expected });
      if (decision.kind === "redirect") {
        expect(hasPercentEncoding(decision.location)).toBe(false);
      }
    });
  });

  describe("a note path only the tree can resolve is never rewritten at the edge", () => {
    // "Notes/A B.md", "notes/a-b.md" and "Notes/a&b.md" all normalize to "notes/a-b.md".
    // The Worker cannot see the tree, so a guessed 301 could open another note.
    // These stay on their address; the app resolves the note and replaces the
    // address with its clean path (`resolveCleanNotePath`).
    it.each([
      "/console/supa?note=My%20Folder%2FMy%20Note.md",
      "/console/@supa?note=Notes%2Fa%26b.md",
      "/note/%40supa/My%20Folder/My%20Note.md",
      "/console/supa/Notes/A%20B.md",
    ])("%s is not redirected", (input) => {
      const decision = route(makeUrl(input), null, null, { cleanUrls: true });
      expect(decision.kind).not.toBe("redirect");
    });

    it("no redirect target carries a guessed lowercase note path", () => {
      const decision = route(makeUrl("/console/@supa?note=Notes%2FA%20B.md"), null, null, { cleanUrls: true });
      expect(decision).not.toEqual({ kind: "redirect", location: `${ORIGIN}/console/supa/notes/a-b.md` });
    });
  });

  describe("uppercase and trailing-slash 301 canonicalization", () => {
    it.each([
      ["/KingdomCity-NYC", `${ORIGIN}/kingdomcity-nyc`],
      ["/kingdomcity-nyc/", `${ORIGIN}/kingdomcity-nyc`],
      ["/KingdomCity-NYC/About/", `${ORIGIN}/kingdomcity-nyc/about`],
      ["/kingdomcity-nyc/My%20Page", `${ORIGIN}/kingdomcity-nyc/my-page`],
      ["/console/Supa", `${ORIGIN}/console/supa`],
      ["/console/supa/", `${ORIGIN}/console/supa`],
      // The workspace lowercases; the note part keeps its case (only the tree can say which note it is).
      ["/console/Supa/Organization/", `${ORIGIN}/console/supa/Organization`],
      ["/console/Map/", `${ORIGIN}/console/map`],
      ["/console/", `${ORIGIN}/console`],
    ])("301 redirects %s -> %s", (input, expected) => {
      const decision = route(makeUrl(input), null, null, { cleanUrls: true });
      expect(decision).toEqual({ kind: "redirect", location: expected });
      if (decision.kind === "redirect") {
        expect(hasPercentEncoding(decision.location)).toBe(false);
      }
    });
  });

  describe("the old settings path moves to the Settings overlay before the app loads", () => {
    // A phone cold-loading the path form landed on the Notes list: the app's
    // own replace ran before its navigators were registered (Bug Basher QA at
    // main 311ebad6, 2026-12-19). The edge sends the parameter form instead.
    it.each([
      ["/console/lumio/settings", `${ORIGIN}/console/lumio?settings=home`],
      ["/console/@lumio/settings", `${ORIGIN}/console/lumio?settings=home`],
      ["/console/%40lumio/settings", `${ORIGIN}/console/lumio?settings=home`],
      ["/console/Lumio/Settings/", `${ORIGIN}/console/lumio?settings=home`],
      ["/console/@lumio/settings?slug=%40lumio", `${ORIGIN}/console/lumio?settings=home`],
      ["/console/lumio/settings?settings=premium", `${ORIGIN}/console/lumio?settings=premium`],
      ["/console/lumio/settings?change=username", `${ORIGIN}/console/lumio?settings=home&change=username`],
    ])("301 redirects %s -> %s", (input, expected) => {
      const decision = route(makeUrl(input), null, null, { cleanUrls: true });
      expect(decision).toEqual({ kind: "redirect", location: expected });
      if (decision.kind === "redirect") {
        expect(hasPercentEncoding(decision.location)).toBe(false);
      }
    });

    it("moves Agent Mail's old address to its own, and writes the workspace one way", () => {
      for (const [from, to] of [
        ["/console/@lumio?mail=1", `${ORIGIN}/mail/lumio`],
        ["/console/lumio?mail=1&note=a.md", `${ORIGIN}/mail/lumio`],
        ["/mail/@Lumio/", `${ORIGIN}/mail/lumio`],
        ["/mail/%40lumio/inbox/mail/direct/pos-1--pos-4.md?thread=t_8f2a", `${ORIGIN}/mail/lumio/inbox/mail/direct/pos-1--pos-4.md?thread=t_8f2a`],
      ] as const)
        expect(route(makeUrl(from), null, null, { cleanUrls: true })).toEqual({ kind: "redirect", location: to });
      for (const kept of ["/mail/lumio", "/mail/lumio/Projects/Plan.md?view=asks", "/mail/@lumio/Plan%20B.md", "/mail", "/console/lumio?mail=0"]) expect([kept, route(makeUrl(kept), null, null, { cleanUrls: true }).kind]).toEqual([kept, "proxy"]);
    });

    it("moves the org chart's old address to the Organization app's, and writes the workspace one way", () => {
      for (const [from, to] of [
        ["/console/@lumio?org=1", `${ORIGIN}/org/lumio`],
        ["/org/@Lumio/?view=office", `${ORIGIN}/org/lumio?view=office`],
        ["/org/%40lumio/anything", `${ORIGIN}/org/lumio`],
      ] as const)
        expect(route(makeUrl(from), null, null, { cleanUrls: true })).toEqual({ kind: "redirect", location: to });
      for (const kept of ["/org/lumio", "/org/lumio?seat=pos-3", "/org", "/console/lumio?org=0"]) expect([kept, route(makeUrl(kept), null, null, { cleanUrls: true }).kind]).toEqual([kept, "proxy"]);
    });

    it("leaves the path to the app with the flag off", () => {
      expect(route(makeUrl("/console/@lumio/settings"))).toEqual({
        kind: "proxy",
        upstream: "expo",
        path: "/console/@lumio/settings",
      });
    });

    it("leaves a deeper path named settings to the app as a note path", () => {
      expect(cleanUrlRedirect(makeUrl("/console/lumio/settings/a.md"))).toBeNull();
    });
  });

  describe("reserved routes & Worker conflict protection (regression)", () => {
    const PROTECTED_ROUTES = [
      "/console",
      "/console/search",
      "/console/map",
      `/s/${SHARE_TOKEN}`,
      "/api/auth/signin/google",
      "/api/sheets/rows",
      "/login",
      "/logout",
      "/auth",
      "/oauth",
      "/sign-in",
      "/sign-up",
      "/settings",
      "/account",
      "/billing",
      "/help",
      "/docs",
      "/about",
      "/privacy",
      "/terms",
      "/status",
      "/assets/app.js",
      "/static/logo.png",
      "/_next/static/chunk.js",
      "/favicon.ico",
      "/robots.txt",
      "/sitemap.xml",
      // The 6 conflicts identified in appendix.md
      "/agents",
      "/grokbot",
      "/claude",
      "/shared-ai-memory",
      "/drawing-assets/editor/editor.js",
      "/texts-simulator",
    ];

    it.each(PROTECTED_ROUTES)(
      "never displaces protected app/Worker route %s with site lookup",
      (path) => {
        const url = makeUrl(path);
        expect(cleanSiteLookupFrom(url)).toBeNull();
        const decision = route(url, null, null, { cleanUrls: true });
        expect(decision.kind).not.toBe("clean-site");
        expect(decision.kind).not.toBe("site-preview");
      },
    );

    // Production sent `/spelling/en-US.aff` to a lowercase address that is no file, so the editor had no dictionary.
    it.each(["en-US.aff", "en-US.dic", "en-GB.aff", "en-GB.dic", "en-US.license.txt"])(
      "serves the spelling dictionary /spelling/%s from the app, its case kept",
      (file) => {
        const path = `/spelling/${file}`;
        expect(route(makeUrl(path), null, null, { cleanUrls: true })).toEqual({ kind: "proxy", upstream: "expo", path });
      },
    );

    // They first shipped at `/home/win.webp`, a page of a workspace named home here, so the live homepage had none.
    it("serves every picture on the homepage from the app", () => {
      const app = new URL("../../../apps/mobile/", import.meta.url);
      const page = readFileSync(new URL("features/landing/ShelfPage.web.tsx", app), "utf8");
      const folder = /src="(\/[a-z0-9/-]+\/)note\.webp"/.exec(page)![1]!;
      const pictures = readdirSync(new URL(`public${folder}`, app));
      expect(pictures.length).toBeGreaterThan(0);
      for (const file of pictures) {
        const path = folder + file;
        expect(route(makeUrl(path), null, null, { cleanUrls: true })).toEqual({ kind: "proxy", upstream: "expo", path });
      }
    });

    it("still reads a workspace named spelling, and its pages, as a site", () => {
      expect(route(makeUrl("/spelling"), null, null, { cleanUrls: true }).kind).toBe("clean-site");
      expect(cleanUrlRedirect(makeUrl("/spelling/Rules"))).toBe(`${ORIGIN}/spelling/rules`);
    });

    it("keeps Worker-owned agent docs and public pages serving their real handlers", () => {
      expect(route(makeUrl("/agents"), null, null, { cleanUrls: true })).toEqual({
        kind: "agent-doc",
        doc: "agents",
      });
      expect(route(makeUrl("/grokbot"), null, null, { cleanUrls: true })).toEqual({
        kind: "agent-doc",
        doc: "grokbot",
      });
      expect(route(makeUrl("/claude"), null, null, { cleanUrls: true })).toEqual({
        kind: "agent-doc",
        doc: "claude",
      });
      expect(route(makeUrl("/shared-ai-memory"), null, null, { cleanUrls: true })).toEqual({
        kind: "public-page",
        page: "shared-ai-memory",
      });
      expect(route(makeUrl("/robots.txt"), null, null, { cleanUrls: true })).toEqual({
        kind: "robots",
      });
      expect(route(makeUrl("/sitemap.xml"), null, null, { cleanUrls: true })).toEqual({
        kind: "public-page",
        page: "sitemap",
      });
    });

    it("leaves /s/<token> share links completely untouched", () => {
      const sharePath = `/s/${SHARE_TOKEN}`;
      expect(cleanUrlRedirect(makeUrl(sharePath))).toBeNull();
      expect(route(makeUrl(sharePath), null, null, { cleanUrls: true })).toEqual({
        kind: "proxy",
        upstream: "expo",
        path: sharePath,
      });
      expect(route(makeUrl(sharePath), CRAWLER, null, { cleanUrls: true })).toEqual({
        kind: "share-preview",
        token: SHARE_TOKEN,
      });
    });

    it("covers all 6 appendix conflict names in CLEAN_URL_CONFLICT_NAMES", () => {
      expect([...CLEAN_URL_CONFLICT_NAMES]).toEqual([
        "agents",
        "grokbot",
        "claude",
        "shared-ai-memory",
        "drawing-assets",
        "texts-simulator",
      ]);
    });
  });

  describe("worker runtime: unpublished workspace 404 & published site 200", () => {
    const ctx = {
      waitUntil: () => {},
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("returns 404 for unpublished workspace /ada when CLEAN_URLS=on without falling through to editor", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (reqUrl === "https://convex.example/site/preview") {
          return Response.json({ title: null, description: null, siteName: null, cardVersion: null });
        }
        return new Response("expo shell", { status: 200 });
      });

      const env: Env = {
        EXPO_ORIGIN: "https://context.expo.app",
        CONVEX_ORIGIN: "https://convex.example",
        CLEAN_URLS: "on",
      };

      const res = await worker.fetch(new Request(`${ORIGIN}/ada`), env, ctx);
      expect(res.status).toBe(404);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(await res.text()).toContain("Nothing here");
      // Must never have proxied to Expo editor
      expect(
        fetchSpy.mock.calls.some(([input]) => String(typeof input === "string" ? input : (input as Request).url).includes("context.expo.app")),
      ).toBe(false);
    });

    it("proxies published workspace /kingdomcity-nyc to Expo when CLEAN_URLS=on", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (reqUrl === "https://convex.example/site/preview") {
          return Response.json({
            title: "Kingdom City NYC",
            description: "Welcome",
            siteName: "Kingdom City NYC",
            cardVersion: "abcd1234",
          });
        }
        return new Response("<html>site</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      });

      const env: Env = {
        EXPO_ORIGIN: "https://context.expo.app",
        CONVEX_ORIGIN: "https://convex.example",
        CLEAN_URLS: "on",
      };

      const res = await worker.fetch(new Request(`${ORIGIN}/kingdomcity-nyc`), env, ctx);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<html>site</html>");
    });

    const cleanEnv: Env = {
      EXPO_ORIGIN: "https://context.expo.app",
      CONVEX_ORIGIN: "https://convex.example",
      CLEAN_URLS: "on",
    };
    const publishedAnswer = () =>
      Response.json({ title: "Kingdom City NYC", description: null, siteName: "Kingdom City NYC", cardVersion: null });

    it("asks again when the published-site check fails once, and serves the published site", async () => {
      let asks = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (reqUrl === "https://convex.example/site/preview") {
          asks += 1;
          if (asks === 1) throw new DOMException("The operation timed out", "TimeoutError");
          return publishedAnswer();
        }
        return new Response("<html>site</html>", { status: 200, headers: { "Content-Type": "text/html" } });
      });
      const res = await worker.fetch(new Request(`${ORIGIN}/kingdomcity-nyc`), cleanEnv, ctx);
      expect(asks).toBe(2);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<html>site</html>");
    });

    it("serves the app, not a 404, when the published-site check cannot be answered", async () => {
      // Right after CLEAN_URLS went on (2026-12-19 23:25Z) a failed or slow check
      // was read as "no site", and the published sites 404'd for about a minute.
      let asks = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (reqUrl === "https://convex.example/site/preview") {
          asks += 1;
          return new Response("upstream error", { status: 503 });
        }
        return new Response("<html>app</html>", { status: 200, headers: { "Content-Type": "text/html" } });
      });
      const res = await worker.fetch(new Request(`${ORIGIN}/kingdomcity-nyc`), cleanEnv, ctx);
      expect(asks).toBe(2);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<html>app</html>");
    });

    it("still 404s an unpublished workspace whose check answered", async () => {
      let asks = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (reqUrl === "https://convex.example/site/preview") {
          asks += 1;
          return Response.json({ title: null, description: null, siteName: null, cardVersion: null });
        }
        return new Response("expo shell", { status: 200 });
      });
      const res = await worker.fetch(new Request(`${ORIGIN}/nobody-here`), cleanEnv, ctx);
      expect(asks).toBe(1);
      expect(res.status).toBe(404);
    });

    // `/@ada/intake` lands on `/ada/intake`, which is no page of ada's site. The
    // 404 that answered hid every short link from 2026-12-19 to 2026-12-26.
    it("opens a short link: the redirect's target is served the app, not a 404", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (reqUrl === "https://convex.example/site/preview") {
          return Response.json({ title: null, description: null, siteName: null, cardVersion: null });
        }
        return new Response("<html>app</html>", { status: 200, headers: { "Content-Type": "text/html" } });
      });
      const moved = await worker.fetch(new Request(`${ORIGIN}/@ada/intake`), cleanEnv, ctx);
      expect(moved.status).toBe(301);
      const res = await worker.fetch(new Request(moved.headers.get("Location")!), cleanEnv, ctx);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<html>app</html>");
      // Two segments are never a short link, so a missing page is still a 404.
      const page = await worker.fetch(new Request(`${ORIGIN}/ada/guides/intake`), cleanEnv, ctx);
      expect(page.status).toBe(404);
    });

    it("returns 301 redirect for /console/%40supa?note=organization when CLEAN_URLS=on", async () => {
      const env: Env = {
        EXPO_ORIGIN: "https://context.expo.app",
        CONVEX_ORIGIN: "https://convex.example",
        CLEAN_URLS: "on",
      };
      const res = await worker.fetch(
        new Request(`${ORIGIN}/console/%40supa?note=organization`),
        env,
        ctx,
      );
      expect(res.status).toBe(301);
      expect(res.headers.get("Location")).toBe(`${ORIGIN}/console/supa/organization`);
    });

    it("does NOT redirect or 404 when CLEAN_URLS is unset (default OFF)", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("<html>expo</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
      );
      const env: Env = {
        EXPO_ORIGIN: "https://context.expo.app",
        CONVEX_ORIGIN: "https://convex.example",
      };
      const res = await worker.fetch(
        new Request(`${ORIGIN}/console/%40supa?note=organization`),
        env,
        ctx,
      );
      expect(res.status).toBe(200);
    });
  });

  describe("normalization helpers", () => {
    it("normalizes workspace slugs and note/folder paths to URL-safe lowercase ASCII", () => {
      expect(normalizeWorkspaceSlug("@Supa")).toBe("supa");
      expect(normalizeWorkspaceSlug("%40KingdomCity-NYC")).toBe("kingdomcity-nyc");
      expect(normalizeWorkspaceSlug("a")).toBeNull(); // too short
      expect(normalizeNotePath("1-Projects/My Note.md")).toBe("1-projects/my-note.md");
      expect(normalizeNotePath("Café & Résumé/Plan (v2).md")).toBe("cafe-resume/plan-v2.md");
      expect(normalizeNotePath("../secret.md")).toBeNull();
      expect(normalizeNotePath(".hidden/note.md")).toBeNull();
    });
  });
});
