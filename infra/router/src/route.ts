/**
 * Pure routing logic for the context-router Cloudflare Worker.
 *
 * Free of any Workers-runtime APIs (Request/Response/fetch) *and* of any
 * configuration, so it can be unit-tested with plain `URL` objects under
 * Vitest/Node. It decides WHICH upstream a request belongs to and WHAT path to
 * ask for; `src/index.ts` resolves an upstream to a real origin and does the
 * network work.
 *
 * Why a Worker in front at all: EAS Hosting only attaches custom domains on a
 * paid plan, so the Expo web app lives at its `*.expo.app` origin and this
 * Worker makes https://context.lc the address people actually use. Same
 * pattern as the router in front of another of our apps.
 *
 * The routing table:
 *
 *   context.lc (apex)
 *     /api/auth/[...]  -> Convex HTTP actions, path unchanged
 *     /api/sheets/[...] -> Convex HTTP actions (sheet sources), path unchanged
 *     /ingest/[...]    -> PostHog, the app's product analytics, carrying only
 *                         an allowlist of headers (analyticsIngest.ts)
 *     /_expo/[...]     -> the Expo web app, cacheable forever
 *     /og/card.png     -> the Worker's own OpenGraph card
 *     /favicon.ico etc -> the Worker's own icons (icons.ts)
 *     /robots.txt      -> search allowed, AI training crawlers disallowed
 *                         except GPTBot and ClaudeBot (robotsTxt.ts), then
 *                         the sitemap's address (icons.ts); on staging,
 *                         previews and workers.dev, "Disallow: /", and every
 *                         answer there carries X-Robots-Tag: noindex
 *     /llms.txt        -> the agent index, plain text (agentDocs.ts)
 *     /grokbot.md, /claude.md -> the setup guides, markdown
 *     /agents, /grokbot, /claude -> those guides as HTML, from the same source
 *     /llms-full.txt, /agents.md -> the agent primer (agentPrimer.ts)
 *     / with Accept: text/markdown -> the agent primer, not the app
 *     /sitemap.xml, /shared-ai-memory, /mcp, /mcp.md -> constants (publicPages.ts)
 *     /guides, /guides/<slug>, /guides/<slug>.md -> the guides (guides.ts, guideFront.ts)
 *     /static/public/, the fonts -> the files those pages load, as files for a crawler too
 *     /connect         -> 301 to /mcp (the bare path only; /connect/<...> is the app's)
 *     /signup, /?page=signup -> 301 to /login on the same host
 *     /privacy, /terms -> 301 to /legal/privacy/, /legal/terms/ (static files)
 *     everything else  -> a link-preview crawler gets server-rendered meta
 *                         tags (a homepage website page's own card, or a
 *                         404 for an address that is no page); everyone else
 *                         gets the Expo web app, path unchanged
 *   http://<production host> -> 301 to the same URL on https
 *   www.context.lc     -> 301 https://context.lc<path><search>
 *
 * Deliberately NOT here:
 *
 *   mcp.context.lc     the MCP gateway (apps/mcp) is its own Worker on its own
 *                      custom domain. It never passes through this one — a
 *                      customer's storage credentials should not travel one
 *                      hop further than they have to.
 *   <user>@context.lc  Cloudflare Email Routing on the apex. Email Routing is
 *                      MX-level and never touches HTTP, so it coexists with
 *                      this Worker on the same hostname with no interaction.
 */

import {
  isCrawler,
  OG_CARD_PATH,
  linkCardFrom,
  shareCardFrom,
  type ShareCard,
  type LinkCardName,
  GOOGLE_CONNECT_GUIDE_PATH,
  consoleNoteFrom,
  noteLinkFrom,
  NOTE_LINK_PREVIEW,
  previewFor,
  shareCardTokenFrom,
  shortLinkCardFrom,
  shareTokenFrom,
  type PreviewMeta,
} from "./preview";
import { handleSiteFrom, siteCardFrom, siteRoutePath } from "./preview/sites";
import { noteCardLinkFrom, signedNoteLinkFrom, type SignedNoteLink } from "./noteLinkCards";
import { agentDocFor, type AgentDocName } from "./agentDocs";
import { prefersMarkdown } from "./agentPrimer";
import { downloadFor } from "./download";
import { PAGE_VIEWER_PREFIX } from "./pageViewer";
export { downloadResponse } from "./download";
import { iconFor, ROBOTS_PATH, type IconName } from "./icons";
import { ingestTarget } from "./analyticsIngest";
import { MCP_PAGE_PATH, publicPageFor, type PublicPageName } from "./publicPages";
import { homePagePathOf } from "./homeSite";
import { cleanSiteLookupFrom, cleanUrlRedirect } from "./cleanUrls";
import { isPageLookFile } from "./pageShell";
import { WRITING_PATH } from "./writing";
import { INDEXNOW_KEY_PATH } from "./indexNow";

/** The services this Worker fronts. index.ts maps each to a real origin. */
export type Upstream = "expo" | "convex";

export type RouteDecision =
  | { kind: "redirect"; location: string }
  // The Mac app's dmg on GitHub, a temporary redirect that is never cached.
  // See `download.ts`.
  | { kind: "download"; location: string }
  // Server-rendered OpenGraph/Twitter tags for a link-preview crawler. `meta`
  // is always one of the frozen constants in preview.ts — never anything
  // derived from the request. See that file for why.
  | { kind: "preview"; meta: PreviewMeta }
  // A crawler asking for a share link. The token is shape-checked
  // (`shareTokenFrom`) before it gets here, so it is 64 hex characters and
  // nothing else. The caller looks the title up and MUST fall back to
  // GENERIC_PREVIEW on absence, error, or timeout — see index.ts.
  | { kind: "share-preview"; token: string }
  // The card image for a share. Fetched by the same crawler that just asked
  // for the preview HTML, so it sits AHEAD of the crawler check with the other
  // machine endpoints — a crawler asking for a PNG wants the bytes.
  | { kind: "share-card"; token: string }
  | { kind: "short-link-card"; handle: string; slug: string }
  // A crawler asking for a readable team link. Shape-checked before it gets
  // here, so `slug` and `path` are well-formed and nothing an attacker types
  // reaches an upstream unchecked.
  // `link` marks the `/note/@slug/<path>` address, whose untitled card is
  // NOTE_LINK_PREVIEW rather than the product card.
  // `clean` marks `/console/<slug>/<path>`, whose untitled card is the console's.
  | { kind: "note-preview"; slug: string; path: string; link?: true; clean?: true }
  // A note link Tex texted with its name and key, and the card its tags point
  // at. Only shape-checked here; the control plane checks the key.
  | { kind: "signed-note-preview"; link: SignedNoteLink }
  | { kind: "note-card"; link: SignedNoteLink }
  // A crawler asking for an address a website may own: the page's own tags
  // when it is a live public page, else the legacy short link at the same
  // address when there is one, else the product card. See `preview/sites.ts`.
  | {
      kind: "site-preview";
      handle: string;
      routePath: string;
      legacySlug?: string;
      /** Where the page lives, for its canonical URL and its card's. */
      origin: string;
      prefix: string;
    }
  | { kind: "site-card"; handle: string; routePath: string; version: string | null }
  | {
      kind: "short-link-preview";
      handle: string;
      slug: string;
      /** Custom-domain root preview: the website route checked before `slug`. */
      routePath?: string;
    }
  // The app's analytics on their way to PostHog. `target` is built from two
  // fixed origins and the path; see `analyticsIngest.ts`.
  | { kind: "ingest"; target: string }
  // The Worker's own OpenGraph card image, served from the bundle.
  | { kind: "og-card" }
  /** The picture of one kind of link (`preview/linkCards.ts`). */
  | { kind: "link-card"; name: LinkCardName }
  /** The picture a shared link shows (`preview/shareCards.ts`). */
  | { kind: "share-picture"; card: ShareCard }
  | { kind: "google-connect-guide" }
  // The site's favicons, served from the bundle. See `icons.ts`.
  | { kind: "icon"; name: IconName }
  // The apex's robots.txt, plain text from the Worker. See `icons.ts`.
  | { kind: "robots" }
  // Agent docs: /llms.txt, the guides as markdown, and the same guides as HTML.
  // No auth. Ahead of the crawler branch so a bot gets the file, not a card.
  | { kind: "agent-doc"; doc: AgentDocName }
  // /sitemap.xml, /shared-ai-memory, /mcp, /mcp.md and the guides, from constants (`publicPages.ts`).
  | { kind: "public-page"; page: PublicPageName }
  | { kind: "writing" }
  | { kind: "first-touch-script" }
  | { kind: "indexnow-key" }
  // A crawler asking for an address that is neither a page nor a screen.
  | { kind: "not-found" }
  // A crawler asking for one of the homepage website's own addresses
  // (`/devlog`): that page's card, or a 404 when the site has no such page.
  // The handle is the deployment's home site, chosen in index.ts.
  | { kind: "home-page-preview"; routePath: string }
  // `path` is the full path + query to request from the upstream. It is never
  // rewritten today, but naming it separately keeps the tests honest about
  // that and makes a future prefix rule a one-line change.
  //
  // `cache: "immutable"` marks content-hashed build output that is safe to
  // cache at the edge forever; index.ts turns it into a `cf` cache hint.
  | { kind: "proxy"; upstream: Upstream; path: string; cache?: "immutable" }
  // A page link, `/p/@slug/<path>.page.md`, for a person: the page viewer (`pageViewer.ts`).
  | { kind: "page-viewer" }
  // Clean URLs (SUPA-233, behind CLEAN_URLS="on"): `/<workspace>` or `/<workspace>/<path>`
  // site lookup for a non-crawler visitor. index.ts verifies the workspace has a published
  // site and returns 404 when unpublished (never falling through to editor).
  | { kind: "clean-site"; handle: string; routePath: string; path: string };

export const APEX = "context.lc";
export const WWW_HOST = "www.context.lc";

/**
 * Paths the apex hands to Convex instead of to the Expo web app.
 *
 * Kept in sync BY HAND with apps/convex/http.ts, which today registers exactly
 * one thing: `auth.addHttpRoutes(http)` from @convex-dev/auth. That adds
 * `/api/auth/signin/*` and `/api/auth/callback/*` (plus two `/.well-known/`
 * documents, which are deliberately excluded — see below).
 *
 * NARROW ON PURPOSE. `/api/` as a whole would be wrong: Expo Router serves its
 * own API routes (`app/api/foo+api.ts`) at `/api/foo` on EAS Hosting, so a
 * broad prefix would silently steal them the day someone adds one. Every entry
 * here is a path Convex actually owns.
 *
 * When apps/convex/http.ts grows explicit routes of its own, add them here in
 * the same commit — and consider porting events-os's
 * `infra/router/src/drift.test.ts`, which parses http.ts's route literals and
 * fails when this list falls behind. That guard exists because a missing
 * prefix is not a degraded experience, it is a dead link: the Worker serves
 * the web app's 404 and Convex is never consulted.
 */
export const CONVEX_PREFIXES = [
  "/api/auth/",
  // Rows a sheet source key adds (`apps/convex/functions/lib/sheetSourceRoute.ts`):
  // `POST /api/sheets/rows`, the key in the Authorization header, which the
  // proxy forwards untouched.
  "/api/sheets/",
] as const;

/**
 * `/.well-known/openid-configuration` and `/.well-known/jwks.json` are
 * registered by @convex-dev/auth but are NOT routed here, for two reasons:
 *
 *  1. Nobody asks context.lc for them. `apps/convex/auth.config.ts` sets the
 *     issuer to `CONVEX_SITE_URL`, so Convex fetches its own JWKS from the
 *     `*.convex.site` origin directly. Proxying them through the apex would
 *     publish a second, unused copy of the discovery document.
 *  2. The apex `/.well-known/` namespace belongs to the web app — it is where
 *     `apple-app-site-association` and `assetlinks.json` have to live if
 *     universal links are ever turned on (app.config.js's `associatedDomains`
 *     is empty today). Handing the whole prefix to Convex would foreclose that.
 */

/** Expo's content-hashed bundle output: the filename changes when the bytes
 *  do, so it is safe to cache at the edge indefinitely. The Static Assets
 *  branch applies this itself (`expoCache.ts`). It returns before `cache`
 *  is read, and a missing file there is the shell, which must not be cached. */
const IMMUTABLE_PREFIX = "/_expo/";

/** The production hostnames this Worker is attached to (wrangler.jsonc's comment). */
const HTTPS_HOSTS: ReadonlySet<string> = new Set([APEX, WWW_HOST]);

/** The complete public legal documents, served as static files for everyone. */
const LEGAL_DOCUMENTS: ReadonlySet<string> = new Set([
  "/legal/privacy",
  "/legal/privacy/",
  "/legal/terms",
  "/legal/terms/",
]);

/** The app's short legal addresses, and the document each one is. */
const LEGAL_SHORT_PATHS: Readonly<Record<string, string>> = {
  "/privacy": "/legal/privacy/",
  "/terms": "/legal/terms/",
};

function normaliseTrailing(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

function isConvexPath(pathname: string): boolean {
  return CONVEX_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Decide what to do with a request.
 *
 * `userAgent` is the request's `User-Agent` header, or nothing. It is used for
 * exactly one thing — telling a link-preview crawler apart from a person — and
 * it can only ever *add* the preview branch. Omit it and every request routes
 * as it did before previews existed.
 */
export interface RouteOptions {
  /** Enable Clean URLs (SUPA-233 Option A). Off by default. */
  cleanUrls?: boolean;
}

export function route(
  url: URL,
  userAgent?: string | null,
  accept?: string | null,
  options?: RouteOptions,
): RouteDecision {
  const { hostname, pathname, search } = url;

  // A plain-HTTP request to a production host moves to HTTPS, in one hop:
  // `http://www.` goes straight to the HTTPS apex. Cloudflare's "Always Use
  // HTTPS" normally answers before the Worker runs; this is the same answer
  // if that zone setting is ever off. Exact hosts only, so `wrangler dev` on
  // http://localhost and workers.dev previews are untouched.
  if (url.protocol === "http:" && HTTPS_HOSTS.has(hostname)) {
    const host = hostname === WWW_HOST ? APEX : hostname;
    return { kind: "redirect", location: `https://${host}${pathname}${search}` };
  }

  // Checked before the path rules on purpose: one canonical origin for the app
  // means one origin in cookies, CORS, and OAuth redirect_uri allow-lists.
  // Crawlers are redirected too, so the card they cache is the apex's.
  if (hostname === WWW_HOST) {
    return {
      kind: "redirect",
      location: `https://${APEX}${pathname}${search}`,
    };
  }
  // The apex — and any other host that reaches this Worker, e.g. its
  // workers.dev preview URL — gets the apex's path rules.
  const path = `${pathname}${search}`;

  // The three checks below sit AHEAD of the crawler check on purpose: they are
  // machine endpoints, and a crawler that asked for one wants the bytes, not
  // an HTML card. In particular a crawler fetching /og/card.png must get the
  // image — it arrives with the same User-Agent that triggered the preview.
  if (isConvexPath(pathname)) {
    return { kind: "proxy", upstream: "convex", path };
  }

  const ingest = ingestTarget(url);
  if (ingest !== null) return { kind: "ingest", target: ingest };

  if (pathname === OG_CARD_PATH) {
    return { kind: "og-card" };
  }
  // The card a Connect Gmail link unfurls with (`preview/meta.ts`).
  const linkCard = linkCardFrom(pathname);
  if (linkCard !== null) return { kind: "link-card", name: linkCard };
  const sharePicture = shareCardFrom(pathname);
  if (sharePicture !== null) return { kind: "share-picture", card: sharePicture };

  if (pathname === GOOGLE_CONNECT_GUIDE_PATH) {
    return { kind: "google-connect-guide" };
  }

  // The favicons, for the same reason: Google's favicon fetcher is a crawler,
  // and a crawler asking for an icon wants the icon, not an HTML card.
  const icon = iconFor(pathname);
  if (icon !== null) return { kind: "icon", name: icon };

  // robots.txt too: it is the first thing Googlebot fetches, and the crawler
  // branch below would answer it with the HTML product card.
  if (pathname === ROBOTS_PATH) return { kind: "robots" };

  // Same reason as robots.txt: a crawler that asked for the guide wants the
  // guide.
  const agentDoc = agentDocFor(pathname);
  if (agentDoc !== null) return { kind: "agent-doc", doc: agentDoc };
  if (pathname.replace(/\/+$/, "") === WRITING_PATH) return { kind: "writing" };
  if (pathname === "/first-touch.js") return { kind: "first-touch-script" };
  if (pathname === INDEXNOW_KEY_PATH) return { kind: "indexnow-key" };
  const publicPage = publicPageFor(pathname);
  if (publicPage !== null) return { kind: "public-page", page: publicPage };
  // There is no Markdown index at /guides.md. Do not send a .md URL to the
  // app's link-preview fallback, which would return HTML with a root canonical.
  if (pathname === "/guides.md") return { kind: "not-found" };

  // The legal pages have one complete public document each
  // (`apps/mobile/public/legal/`). The short addresses are the app's screens
  // for the same words; they move to the document, for a crawler and a
  // person alike, so the address search engines keep is the self-canonical one.
  const legal = LEGAL_SHORT_PATHS[normaliseTrailing(pathname)];
  if (legal !== undefined) return { kind: "redirect", location: `https://${APEX}${legal}` };

  // Bare `/connect` is no app screen (the app's are `/connect/<provider>/...`,
  // untouched below). It is where someone guesses the connection page is, so
  // it moves to that page, for a crawler and a person alike. The exact path
  // only: a prefix rule here would swallow a connect link's one-use token.
  if (normaliseTrailing(pathname) === "/connect") {
    return { kind: "redirect", location: `https://${APEX}${MCP_PAGE_PATH}` };
  }

  // Sign-up has no page of its own: `/login` signs a new person up as well.
  // `/signup` and `/?page=signup` are where people guess it is, and both drew
  // the site's "Nothing here" (Urkel's audit, 2026-12-01), so they move there.
  // To this host's `/login`, so a preview or staging keeps its own sign-in.
  if (isSignupGuess(url)) {
    const login = new URL("/login", url.origin);
    // Only forward approved, non-identifying source codes.
    const approvedSources = new Set(["x", "instagram", "tiktok", "google"]);
    for (const key of ["utm_source", "ref"]) {
      const value = url.searchParams.get(key);
      if (value !== null && approvedSources.has(value)) login.searchParams.set(key, value);
    }
    return { kind: "redirect", location: login.toString() };
  }

  // The homepage, for an agent that asked for Markdown rather than HTML: the
  // primer, not an app whose words arrive with its JavaScript. A browser never
  // names text/markdown, so it is untouched. Ahead of the crawler check: an
  // agent that says what it reads gets that, whatever its User-Agent.
  if (pathname === "/" && prefersMarkdown(accept)) return { kind: "agent-doc", doc: "agents-md" };

  // A download link pasted into Slack is still a download link: ahead of the
  // crawler check, so the unfurler is sent to the file rather than a card.
  const download = downloadFor(pathname);
  if (download !== null) return { kind: "download", location: download };

  // Before the crawler check, like `/og/card.png` above and for the same
  // reason: this is the image the preview tags point at, and it is requested
  // with the same User-Agent that triggered them.
  const cardToken = shareCardTokenFrom(pathname);
  if (cardToken !== null) {
    return { kind: "share-card", token: cardToken };
  }

  // A short link's card, for the same reason and at the same point in the
  // order: it is the image the preview tags point at, requested with the same
  // User-Agent that triggered them. Its address carries a name rather than a
  // token, which is the whole reason short links can have a card at all — see
  // `previewForShortLink`.
  const shortCard = shortLinkCardFrom(pathname);
  if (shortCard !== null) {
    return {
      kind: "short-link-card",
      handle: shortCard.handle,
      slug: shortCard.slug,
    };
  }

  // A signed note link's card, for the same reason and at the same point.
  const noteCard = noteCardLinkFrom(url);
  if (noteCard !== null) return { kind: "note-card", link: noteCard };

  // A website page's card, addressed by the handle and path the crawler used.
  const siteCard = siteCardFrom(url, false);
  if (siteCard !== null && siteCard.handle !== null) {
    return {
      kind: "site-card",
      handle: siteCard.handle,
      routePath: siteCard.routePath,
      version: siteCard.version,
    };
  }

  if (pathname.startsWith(IMMUTABLE_PREFIX)) {
    return { kind: "proxy", upstream: "expo", path, cache: "immutable" };
  }

  // This is a complete public document, not the app shell or a link card.
  // Automated directory reviewers must receive the same policy as a person.
  if (LEGAL_DOCUMENTS.has(pathname)) {
    return { kind: "proxy", upstream: "expo", path };
  }

  // What the public pages are drawn with. Googlebot draws a page before it
  // judges it, and a link card in place of the stylesheet leaves it bare.
  if (isPageLookFile(pathname)) return { kind: "proxy", upstream: "expo", path };

  // Everything left is a page. Crawlers do not run JavaScript, so the SPA's
  // single index.html would unfurl every URL identically and wrongly; they get
  // real tags instead. `previewFor` reads only the path, and only to look it
  // up in a static table — it never consults an upstream, so nothing about the
  // requested name reaches the response. See preview.ts.
  if (isCrawler(userAgent)) {
    // A readable team link. Guessable, and answered only for notes the owner
    // has explicitly linked — see `consoleNoteFrom`.
    const note = consoleNoteFrom(url);
    if (note !== null) {
      const clean = url.pathname.split("/").filter(Boolean).length > 2;
      return { kind: "note-preview", slug: note.slug, path: note.path, ...(clean ? { clean } : {}) };
    }
    // A note link Tex texted with its name and a key: its own card when the
    // control plane says the key is Tex's (`noteLinkCards.ts`).
    const signedNote = signedNoteLinkFrom(url);
    if (signedNote !== null) return { kind: "signed-note-preview", link: signedNote };
    // The note link Tex texts. The same answer as the console link, and the
    // same constant card for every address it refuses.
    const noteLink = noteLinkFrom(url);
    if (noteLink !== null) {
      return noteLink.note === null
        ? { kind: "preview", meta: NOTE_LINK_PREVIEW }
        : { kind: "note-preview", slug: noteLink.note.slug, path: noteLink.note.path, link: true };
    }

    // A website address, `/@seyi/writing`. It unfurls as the page
    // only when that is a live public page of a site its owner turned on,
    // which is what the address already shows anyone who opens it; a short
    // link at the same address is asked about next, exactly as the app
    // resolves it, and everything else is the product card. The short link's
    // own bound is unchanged: the probe space is names the owner typed. `/@seyi`
    // alone is not one of these and stays frozen; see `handleSiteFrom`.
    const site = handleSiteFrom(url);
    if (site !== null) {
      return {
        kind: "site-preview",
        handle: site.handle,
        routePath: site.routePath,
        ...(site.legacySlug === null ? {} : { legacySlug: site.legacySlug }),
        origin: `https://${APEX}`,
        prefix: `/@${site.handle}`,
      };
    }

    if (options?.cleanUrls === true) {
      const cleanSite = cleanSiteLookupFrom(url);
      if (cleanSite !== null) {
        return {
          kind: "site-preview",
          handle: cleanSite.handle,
          routePath: cleanSite.routePath,
          ...(cleanSite.legacySlug === null ? {} : { legacySlug: cleanSite.legacySlug }),
          origin: `https://${APEX}`,
          prefix: `/${cleanSite.handle}`,
        };
      }
    }

    // The one path whose card is not decided here. A share token is
    // unguessable and was handed out deliberately, so its link may carry the
    // note's title — see `previewForShare`. Everything else, including every
    // name-bearing path, still resolves against the static table and cannot
    // reach an upstream.
    const shareToken = shareTokenFrom(pathname);
    if (shareToken !== null) {
      return { kind: "share-preview", token: shareToken };
    }
    // An address the homepage website may own (`homeSite.ts`). App screens,
    // `/@handle` and files are not among them, so a console path still gets
    // the frozen card below; `/` and `/a` are the landing and keep theirs.
    // Validated the way `/@handle/<path>` is before it reaches the control
    // plane; a path the site's own router would refuse is no page.
    const homePage = homePagePathOf(url);
    if (homePage !== null && homePage !== "/" && homePage !== "/a") {
      if (url.pathname.length > 3072 || /%(?:2f|5c)/i.test(url.pathname)) return { kind: "not-found" };
      const routePath = siteRoutePath(homePage);
      return routePath === null ? { kind: "not-found" } : { kind: "home-page-preview", routePath };
    }
    return { kind: "preview", meta: previewFor(pathname, url.searchParams.get("settings")) };
  }

  // Clean URLs (SUPA-233 Option A, off by default): 301 redirects from legacy
  // encoded console/note/handle URLs, uppercase paths, and trailing slashes.
  // Runs AFTER all machine/Worker/public/legal/card/immutable routes so none
  // of them can ever be displaced, and AFTER the crawler branch: a link-preview
  // crawler gets the card for the address it asked about. Ahead of that branch,
  // the redirect sent `/note/@context/deploy-check.md` to
  // `/console/context/deploy-check.md` (and `/console/@slug?note=...` likewise),
  // where no note card is served, so iMessage showed the generic Context card
  // (Deploy to Production, 2026-12-20 03:00Z). A person still gets the 301.
  if (options?.cleanUrls === true) {
    const cleanRedirect = cleanUrlRedirect(url);
    if (cleanRedirect !== null) {
      return { kind: "redirect", location: cleanRedirect };
    }
  }

  // A page link opens the page viewer, not the app (`pageViewer.ts`). After
  // the crawler branch: a crawler gets the note link's card for it.
  if (pathname.startsWith(PAGE_VIEWER_PREFIX)) return { kind: "page-viewer" };

  // Clean URLs (SUPA-233 Option A, off by default): `/<workspace>` and
  // `/<workspace>/<path>` resolve to published sites (or 404 if unpublished).
  if (options?.cleanUrls === true) {
    const cleanSite = cleanSiteLookupFrom(url);
    if (cleanSite !== null) {
      return {
        kind: "clean-site",
        handle: cleanSite.handle,
        routePath: cleanSite.routePath,
        path,
      };
    }
  }

  return { kind: "proxy", upstream: "expo", path };
}

/** `/signup`, or the homepage asking for a site page named `signup`. */
function isSignupGuess(url: URL): boolean {
  const path = normaliseTrailing(url.pathname);
  if (path === "/signup") return true;
  return url.pathname === "/" && url.searchParams.get("page") === "signup";
}
