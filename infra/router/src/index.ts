/**
 * context-router — the Cloudflare Worker that makes https://context.lc the
 * public address of the Expo web app, and hands the auth flow's HTTP routes to
 * Convex.
 *
 * All the routing *decisions* live in ./route.ts as a pure, config-free
 * function so they can be unit-tested without the Workers runtime. This module
 * resolves an upstream to a real origin, validates that configuration, and
 * turns a decision into an actual Response.
 */
import { GENERIC_PREVIEW, NOTE_LINK_PREVIEW, previewFor, previewForNote, previewForShortLink, previewForShare, renderPreviewHtml, SHORT_CARD_PREFIX } from "./preview";
import { isSitePictureRequest, sitePictureResponse } from "./sitePictures"; // and its pictures
import { isSiteFileRequest, siteFileResponse } from "./siteFiles"; // and its PDFs
import { isSitePageRequest, SITE_REVISION_PATH, sitePageResponse, siteRevisionResponse, wantsCheck } from "./sitePages"; // any site's page, kept per Publish
import { downloadResponse, route, type RouteDecision } from "./route";
import { isPlatformHost } from "./site";
import { checkPublishedCleanSite, shortLinkSlugIn } from "./cleanUrls";
import { finishedPageResponse } from "./finishedPage"; // a public page, drawn here
import { countVisit } from "./siteVisits";
import { isCleanUrlsEnvOn } from "@context/shared/src/cleanUrls.cjs";
import { siteResponse } from "./siteWorker";
import { withPageAhead } from "./pageAhead";
import { homePagePreviewResponse, siteCardResponse, sitePreviewResponse } from "./siteCards";
import { noteCardResponse, signedNotePreviewResponse } from "./noteLinkCards";
import { homeSiteHandle, isHomeDocument, retiredHomePageRedirect, withHomeSite } from "./homeSite";
import { notFoundResponse, publicPageResponse } from "./publicPages";
import { writingResponse } from "./writing";
import { appLinksResponse } from "./appLinks";
import { withBingVerification } from "./bingVerification";
import { indexNowKeyResponse } from "./indexNow";
import { firstTouchScriptResponse, withPublicFirstTouch } from "./publicFirstTouch";
import { labRedirectResponse } from "./labRedirect";
import { textsSimulatorResponse } from "./textsSimulator";
import { devSignInResponse } from "./devSignIn";
import { signInDeviceResponse } from "./signInDevice";
import { messagesCardResponse } from "./messagesCards";
import { pictureResponse } from "./messagesPicture";
import { threadsResponse } from "./messagesThreads";
import { agentDocResponse } from "./agentDocs";
import { iconResponse, robotsResponse, staticAsset, withNoindex } from "./icons";
import { originFor, readOrigin, VAR_NAME } from "./upstream";
// Bundled as bytes by the `Data` rule in wrangler.jsonc, so the OpenGraph card
// ships with the Worker. Deliberately not an Expo bundle asset: the one thing
// a crawler is guaranteed to fetch should not depend on an upstream that might
// be mid-deploy. See og-card.source.html for how the image is produced.
import ogCard from "./og-card.png";
import linkStill from "./og-less-chaos.png";
import linkVideo from "./og-less-chaos.mp4";
import { LINK_CARD_IMAGES } from "./linkCardImages";
import { SHARE_CARD_IMAGES } from "./shareCardImages";
import { shareCardOf, type ShareCard } from "./preview/shareCards";
import googleConnectGuide from "./og-google-connect.png"; // Tex texts it with a Google link (og-google-connect.source.html)
import { ingestResponse } from "./analyticsIngest";
import { pageViewerResponse } from "./pageViewer";
import { withSecurityHeaders } from "./securityHeaders";
import { withExpoAssetCache } from "./expoCache";
import { withVideoRange } from "./videoRange";
import { assetsWithStyleNonce } from "./styleNonce";
import { withNoteReaderShell } from "./noteReader";
import { cspReportResponse, isCspReportPath } from "./cspReport";
import { isPluginSandboxPath, pluginSandboxResponse } from "./pluginSandbox";
import { coverOf, noteTitle, SHARE_TITLE_TIMEOUT_MS } from "./previewTitles";
import { COVER_VERSION } from "./preview/meta";

export type { Env } from "./env";
import type { Env } from "./env";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    // A customer's domain has a routing table of its own, and it is closed:
    // see `site.ts`. Decided by the hostname the request arrived at, which is
    // the one thing about it a client cannot choose for another host.
    if (!isPlatformHost(url.hostname)) {
      return await siteResponse(request, url, env, ctx, respond);
    }
    // Staging, previews and workers.dev say noindex on everything (`icons.ts`).
    return withNoindex(
      withSecurityHeaders(await withBingVerification(await platformResponse(request, url, env, ctx), url, env), url.pathname, env.CONVEX_ORIGIN),
      url.hostname,
    );
  },
};

/** Everything a platform host answers; `fetch` hardens it (`securityHeaders.ts`). */
async function platformResponse(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (isCspReportPath(url.pathname)) return await cspReportResponse(request);
    if (isPluginSandboxPath(url.pathname)) return await pluginSandboxResponse(request, url, env);
    const lab = labRedirectResponse(url); // the Tex Lab's old addresses, now tex.lc/lab
    if (lab !== null) return lab;
    const simulator = textsSimulatorResponse(request, url, env);
    if (simulator !== null) return await simulator;
    const devSignIn = devSignInResponse(request, url, env); // previews and staging only
    if (devSignIn !== null) return await devSignIn;
    const device = signInDeviceResponse(request, url, env); // the signed-in device's id, in an httpOnly cookie
    if (device !== null) return await device;
    const threads = await threadsResponse(request, url, env); // a chat's live view of its jobs
    if (threads !== null) return threads;
    const picture = await pictureResponse(request, url, env); // a drawn card's picture, for its opened card
    if (picture !== null) return picture;
    const card = messagesCardResponse(request, url); // the Messages extension's pages
    if (card !== null) return card;
    if (isSitePageRequest(url)) return await sitePageResponse(request, url, readOrigin(env.CONVEX_ORIGIN), ctx);
    if (isSitePictureRequest(url)) return await sitePictureResponse(request, url, readOrigin(env.CONVEX_ORIGIN), ctx, null, env.GATEWAY);
    if (isSiteFileRequest(url)) return await siteFileResponse(request, url, readOrigin(env.CONVEX_ORIGIN), ctx);
    if (url.pathname === SITE_REVISION_PATH) return await siteRevisionResponse(request, url, readOrigin(env.CONVEX_ORIGIN));
    const decision = route(
      url,
      request.headers.get("User-Agent"),
      request.headers.get("Accept"),
      { cleanUrls: isCleanUrlsEnvOn(env as unknown as Record<string, unknown>) },
    );
    const appDocument = decision.kind === "preview" || decision.kind === "home-page-preview" || (decision.kind === "proxy" && decision.upstream === "expo");
    // A retired homepage address (`/pricing`) moves for a person and a crawler alike.
    const retired = appDocument ? retiredHomePageRedirect(request, url) : null;
    if (retired !== null) return retired;
    if (decision.kind === "proxy" && decision.upstream === "expo" && isHomeDocument(request, url)) {
      return await withHomeSite(() => respond(decision, request, env, ctx), env, readOrigin(env.CONVEX_ORIGIN), ctx, url);
    }
    return await respond(decision, request, env, ctx);
}

async function respond(
  decision: RouteDecision,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
    switch (decision.kind) {
      case "preview":
        return new Response(renderPreviewHtml(decision.meta), {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            // This response depends on the User-Agent, and the body is a
            // constant string that costs nothing to regenerate. Letting a
            // shared cache keep it would risk handing the crawler shell to a
            // person on the same URL, so: don't store it, and say so twice for
            // caches that honour only one of the two.
            "Cache-Control": "no-store",
            Vary: "User-Agent",
            // Belt and braces against a preview being framed or sniffed into
            // something else. It is inert HTML with no script of its own.
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
          },
        });

      case "share-preview": {
        // A share link's card may carry the note's title — the one deliberate
        // exception to the frozen-card rule, argued in preview.ts. Everything
        // about this branch is built so that failing produces the frozen card
        // rather than an error or a partial one.
        const [title, openToAnyone, cover, card] = await shareTitle(
          decision.token,
          readOrigin(env.CONVEX_ORIGIN),
        );
        const meta = previewForShare(title, decision.token, openToAnyone, cover, card);
        return new Response(renderPreviewHtml(meta), {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            Vary: "User-Agent",
            // A share's card must never be indexed, whatever the tags say.
            // The header is what a crawler obeys when it has not parsed the
            // body yet, and it is the half that survives a template change.
            "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
          },
        });
      }

      case "share-card":
        return await shareCardResponse(request.url, decision.token, env, ctx);

      case "short-link-card":
        return await shortLinkCardResponse(
          request.url,
          decision.handle,
          decision.slug,
          env,
          ctx,
        );

      case "note-preview": {
        const titled = previewForNote(
          ...(await noteTitle(decision.slug, decision.path, readOrigin(env.CONVEX_ORIGIN))),
        );
        const untitled = decision.link === true ? NOTE_LINK_PREVIEW : decision.clean === true ? previewFor("/console") : GENERIC_PREVIEW;
        const meta = titled === GENERIC_PREVIEW ? untitled : titled;
        return new Response(renderPreviewHtml(meta), {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            Vary: "User-Agent",
            "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
          },
        });
      }

      case "short-link-preview": {
        const [shortTitle, cardVersion, cover, card] = await shortLinkPreview(
          decision.handle,
          decision.slug,
          readOrigin(env.CONVEX_ORIGIN),
          decision.routePath,
        );
        const meta = previewForShortLink(
          shortTitle,
          decision.handle,
          decision.slug,
          cardVersion,
          cover,
          card,
        );
        return new Response(renderPreviewHtml(meta), {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            Vary: "User-Agent",
            "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
          },
        });
      }

      case "site-preview":
        return await sitePreviewResponse(
          decision,
          readOrigin(env.CONVEX_ORIGIN),
          ctx,
          (slug) =>
            respond(
              {
                kind: "short-link-preview",
                handle: decision.handle,
                slug,
                ...(decision.routePath === "/" ? { routePath: "/" } : {}),
              },
              request,
              env,
              ctx,
            ),
        );

      case "site-card":
        return await siteCardResponse(decision, readOrigin(env.CONVEX_ORIGIN), ctx);

      case "signed-note-preview":
        return await signedNotePreviewResponse(decision.link, readOrigin(env.CONVEX_ORIGIN), ctx);

      case "note-card":
        return await noteCardResponse(decision.link, readOrigin(env.CONVEX_ORIGIN), ctx);

      case "og-card":
        // A day, not a year: the path is not content-hashed, so a longer TTL
        // would need a purge to correct a bad card.
        return staticAsset(ogCard, "image/png");

      case "link-still":
        return staticAsset(linkStill, "image/png");
      // In pieces when asked: Apple's players ask for a video that way.
      case "link-video":
        return await withVideoRange(request, staticAsset(linkVideo, "video/mp4"));

      case "link-card":
        return staticAsset(LINK_CARD_IMAGES[decision.name], "image/png");
      case "share-picture":
        return staticAsset(SHARE_CARD_IMAGES[decision.card], "image/png");
      case "google-connect-guide": return staticAsset(googleConnectGuide, "image/png");

      case "icon":
        return iconResponse(decision.name);

      case "app-links":
        return appLinksResponse(request.method, env.APPLE_APP_ID);

      case "robots":
        return robotsResponse(new URL(request.url).hostname);

      case "agent-doc": {
        const response = agentDocResponse(decision.doc, request.method);
        return ["agents", "claude", "grokbot"].includes(decision.doc)
          ? await withPublicFirstTouch(response, request.method)
          : response;
      }

      case "public-page": {
        const response = publicPageResponse(decision.page, request.method);
        const isGuide = decision.page === "guides" || decision.page === "shared-ai-memory" || decision.page === "mcp" || (typeof decision.page === "object" && !decision.page.markdown);
        return isGuide ? await withPublicFirstTouch(response, request.method) : response;
      }

      case "writing":
        return writingResponse(request.method);

      case "first-touch-script":
        return firstTouchScriptResponse(request.method);

      case "indexnow-key":
        return indexNowKeyResponse(request.method);

      case "not-found":
        return notFoundResponse();

      case "home-page-preview": // the homepage website's page, or a 404 (`siteCards.ts`)
        return await homePagePreviewResponse(homeSiteHandle(env), decision.routePath, readOrigin(env.CONVEX_ORIGIN), ctx);

      case "redirect":
        // Deterministic (host-only) redirects are safe to cache. A plain
        // `Response.redirect()` isn't cacheable at the edge, so build the
        // response by hand with an explicit Cache-Control.
        return new Response(null, {
          status: 301,
          headers: {
            Location: decision.location,
            "Cache-Control": "public, max-age=86400",
          },
        });

      case "download": return downloadResponse(decision.location);
      case "ingest": return ingestResponse(request, decision.target);
      case "page-viewer":
        return await pageViewerResponse(request, new URL(request.url), env);

      case "clean-site": {
        const origin = readOrigin(env.CONVEX_ORIGIN);
        const ask = { handle: decision.handle, routePath: decision.routePath, legacySlug: shortLinkSlugIn(decision.routePath) };
        const { page, revision, stands, memberParts, visit } = await checkPublishedCleanSite(ask.handle, ask.routePath, origin, await wantsCheck(ask));
        // Only a definite "no" is a 404; a check that could not be answered
        // serves the app, which decides for itself (`checkPublishedCleanSite`).
        // So does a path that may be a short link's name: `/@seyi/intake` is
        // redirected here, is no page of the site, and 404'd every short link
        // from 2026-12-19. The app opens the link, or says "Nothing here".
        if (page === "missing" && shortLinkSlugIn(decision.routePath) === null) {
          return notFoundResponse();
        }
        if (page === "published") countVisit(env.SITE_VISITS, request, visit, ask.handle, "platform");
        const finished = page === "published" && !memberParts ? await finishedPageResponse(request, ask, origin, ctx, { revision, stands }, "platform") : null;
        if (finished !== null) return finished;
        const shell = await respond({ kind: "proxy", upstream: "expo", path: decision.path }, request, env, ctx);
        return withPageAhead(shell, ask);
      }

      case "proxy": {
        if (decision.upstream === "expo" && env.ASSETS) {
          // Static Assets and Worker code are one version. Passing the original
          // request preserves the path, query and navigation headers so
          // Cloudflare's SPA fallback can distinguish documents from missing
          // files. The repository's staging and production configurations
          // always provide this binding; EXPO_ORIGIN remains only as a
          // compatibility fallback for external self-hosted configurations.
          // The shell gets a fresh style nonce in its report-only policy (`styleNonce.ts`).
          // `/_expo/` is cached here, not by `decision.cache` below: this
          // branch returns first, and the binding's own header revalidates
          // (`expoCache.ts`).
          const pathname = new URL(request.url).pathname;
          const served = await assetsWithStyleNonce(request, env.ASSETS, pathname, env.CONVEX_ORIGIN);
          if (pathname.startsWith("/_expo/")) return withExpoAssetCache(served);
          if (pathname.endsWith(".mp4")) return await withVideoRange(request, served);
          // A note's address also gets the note reader (`noteReader.ts`).
          return await withNoteReaderShell(request, served, env);
        }
        const origin = originFor(decision.upstream, env);
        if (!origin) {
          return new Response(
            `context-router is misconfigured: ${VAR_NAME[decision.upstream]} ` +
              `is not set to a bare https origin.\n`,
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }

        const target = new URL(`${origin}${decision.path}`);
        // Passing the original `request` as the second argument copies its
        // method, headers, and body onto the new URL — the standard Workers
        // proxy idiom. The response is returned without ever being read, so
        // the body streams straight through and SSE / chunked responses keep
        // working.
        // https://developers.cloudflare.com/workers/examples/respond-with-another-site/
        const proxyRequest = new Request(target, request);
        proxyRequest.headers.set("Host", target.host);

        if (decision.cache === "immutable") {
          // Cookie-bearing requests are ineligible for edge caching, so strip
          // the cookie before handing off. Safe here and only here: this
          // branch is content-hashed static bundle output, identical for every
          // visitor and never varying by session.
          proxyRequest.headers.delete("Cookie");
          return fetch(proxyRequest, {
            cf: { cacheEverything: true, cacheTtl: 31536000 },
          });
        }

        return fetch(proxyRequest);
      }
    }
}

/**
 * The title for a share token, or `null`.
 *
 * `null` on every failure, and the list of failures is deliberately everything:
 * no CONVEX_ORIGIN, a non-200, a body that is not JSON, a `title` that is not a
 * string, a timeout, a thrown fetch. `previewForShare(null)` is GENERIC_PREVIEW
 * byte for byte, so all of them land on the frozen card — which is the same
 * answer a revoked share gets, and that is what keeps revocation invisible to
 * a crawler.
 *
 * The obligation `preview.ts` wrote down for whoever wired an upstream in here
 * was "a negative response byte-identical to a positive one's absence". This is
 * that: there is one `null` and one card, and no branch that reports *why*.
 *
 * POST, because a GET would put the share token in this Worker's outbound URL
 * and from there into logs — the control plane's routes are POST for the same
 * reason.
 */
async function shareTitle(
  token: string,
  convexOrigin: string | null,
): Promise<[string | null, boolean, string | null, ShareCard | null]> {
  // Every failure below answers the same pair, and it has to be the *pair*
  // rather than the title alone: an absence that came back "sign-in required"
  // and a live open link that came back "no sign-in" would be two answers where
  // this route has always had one. `previewForShare(null, …)` renders
  // GENERIC_PREVIEW whatever the second value is, so the pair is belt and
  // braces rather than the only guard — which is how two copies of a rule are
  // held here.
  if (!convexOrigin) return [null, false, null, null];

  const timeout =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(SHARE_TITLE_TIMEOUT_MS)
      : undefined;

  try {
    const response = await fetch(`${convexOrigin}/share/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      ...(timeout ? { signal: timeout } : {}),
    });
    if (!response.ok) return [null, false, null, null];
    const body: unknown = await response.json();
    const payload = body as { title?: unknown; openToAnyone?: unknown } | null;
    const title = payload?.title;
    if (typeof title !== "string" || title.trim() === "") return [null, false, null, null];
    // Strictly `=== true`, so an upstream that is older than this deployment —
    // or newer, or compromised — sends the reader to sign in rather than
    // telling them they need no account. The direction an unknown falls is
    // the same one the whole file falls in: towards saying less.
    return [title, payload?.openToAnyone === true, coverOf((payload as { cover?: unknown }).cover), shareCardOf((payload as { card?: unknown }).card)];
  } catch {
    return [null, false, null, null];
  }
}

/**
 * How long a rendered card sits in the edge cache.
 *
 * An hour, not a year, and the short TTL is not the invalidation strategy — the
 * title hash in the URL is (see `shareCardPath`). The Workers Cache API is
 * per-datacenter and `cache.delete` purges only the colo the Worker ran in, so
 * there is no global purge to reach for. An hour just bounds how long a colo
 * keeps serving a card whose share was revoked a moment ago; the URL changing
 * is what makes an *edited* title take effect at once.
 */
const CARD_CACHE_SECONDS = 3600;

/**
 * How long the control plane gets to hand back a card.
 *
 * Longer than the 1.5s the title fetch allows, because this reads a *bucket* —
 * a round trip to somebody's R2 or S3 rather than a row lookup. Still short:
 * an unfurler waits a couple of seconds and then shows nothing, so a slow card
 * is worth abandoning for the static one.
 *
 * The card is **pre-rendered**, so this is never waiting on a render. If it
 * ever is, the design has drifted.
 */
const CARD_FETCH_TIMEOUT_MS = 3_000;

/**
 * The longest title this edge will draw, matching `MAX_PREVIEW_TITLE` in the
 * control plane. A second copy on purpose — see where it is used.
 */
const MAX_CARD_TITLE = 60;

/**
 * The card image for one share.
 *
 * Every failure lands on the static product card with a 200. That is the whole
 * design: a crawler that receives a 5xx shows **no card at all**, which is a
 * worse outcome than a generic one, and it is the outcome an unhandled throw
 * would produce. So the rules are:
 *
 *  - No title (revoked, expired, title switched off, control plane unreachable)
 *    → static card. Identical to what `previewForShare(null)` does for the
 *    tags, which is what keeps revocation invisible.
 *  - A title with a glyph our fonts cannot draw → static card, because satori
 *    would silently render tofu rather than fail.
 *  - Anything thrown → static card.
 *
 * **The `?v=` parameter is never read.** The title is re-resolved from the
 * token on every render. An endpoint that drew the text it was handed would
 * make context.lc an arbitrary-text image generator carrying our own branding,
 * which is a phishing asset rather than a feature.
 */
async function shareCardResponse(
  url: string,
  token: string,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const cache = cacheOrNull();
  // **Rebuilt from the token and a validated `v`, never from the URL as sent.**
  //
  // It used to be synthesised from the token alone, which made the `?v=` hash
  // `preview.ts` computes buy nothing: every version of a title collapsed into
  // one entry, so an owner retitling a share got the old card for the whole
  // TTL. The Workers Cache API is per-datacenter and `cache.delete` purges only
  // the colo the Worker ran in, so a changed title being a different key is the
  // only invalidation there is.
  //
  // Keying on `request.url` directly would fix that and hand the key to the
  // caller. This is an unauthenticated path: `?v=x&x=1`, a reordered query, a
  // different case, a four-thousand-character value and a fragment are six
  // distinct entries for one card, each miss an upstream POST and — for anyone
  // holding a real token — a fresh wasm render. Reconstructing the key keeps
  // the canonical shape the old code had *and* the invalidation it lacked.
  //
  // A malformed `v` is dropped rather than refused, because it is a cache hint
  // and not a request: an unfurler that mangles the query should still get a
  // card. And the query stays a **key**, never an input — the title is
  // re-resolved from the token on every render, so nothing here reaches what
  // is drawn.
  const version = new URL(url).searchParams.get("v");
  const suffix = version !== null && COVER_VERSION.test(version) ? `?v=${version}` : "";
  const cacheKey = new Request(`https://context.lc/og/s/${token}.png${suffix}`);

  // The cache is best-effort, and saying so in the doc above was not enough:
  // `caches.default` and `cache.match` sat outside every `try`, so a colo whose
  // cache was unavailable produced the 5xx — a crawler showing **no card at
  // all** — that this whole function exists to avoid. A `put` that rejects was
  // already contained, because the response has been returned by then.
  try {
    // `?.` here is the type talking, not a guard: with `cache` null the `try`
    // below catches just as it does a colo fault, so replacing it with `!`
    // changes no behaviour and fails no test. The `try` is what makes both
    // safe. Said in place rather than left to look load-bearing.
    const cached = await cache?.match(cacheKey);
    if (cached) return cached;
  } catch {
    // Fall through and render. A cache we cannot read is a slow request, not a
    // failed one.
  }

  const response = await renderedCard(token, env);
  if (response.ok && cache !== null) ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

/**
 * The colo's cache, or nothing.
 *
 * `caches` is a global the runtime supplies and a test environment does not, so
 * reading `caches.default` unguarded threw a `ReferenceError` out of `fetch`
 * before any of this handler ran — which is both a 5xx in a runtime that lacks
 * it and the mechanical reason this handler had no end-to-end test until now.
 */
function cacheOrNull(): Cache | null {
  try {
    return caches.default;
  } catch {
    return null;
  }
}

/**
 * The card image for one short link.
 *
 * `shareCardResponse`'s twin, and every rule in its doc applies here word for
 * word: every failure lands on the static product card with a 200, the cache
 * key is reconstructed rather than taken from the caller, and the `?v=` is a
 * key and never an input — the picture is re-resolved from the handle and slug
 * upstream, so nothing in the query reaches what is drawn.
 *
 * What differs is the address, and it is the whole point of the route: this one
 * carries a name where the other carries a 64-character token. That is what
 * lets a short link have a card without its token being published to whoever
 * guessed the name.
 */
async function shortLinkCardResponse(
  url: string,
  handle: string,
  slug: string,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const cache = cacheOrNull();
  const version = new URL(url).searchParams.get("v");
  const suffix = version !== null && COVER_VERSION.test(version) ? `?v=${version}` : "";
  const cacheKey = new Request(
    `https://context.lc${SHORT_CARD_PREFIX}@${handle}/${slug}.png${suffix}`,
  );

  try {
    const cached = await cache?.match(cacheKey);
    if (cached) return cached;
  } catch {
    // A cache we cannot read is a slow request, not a failed one.
  }

  const response = await renderedShortLinkCard(handle, slug, env);
  if (response.ok && cache !== null) ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

async function renderedShortLinkCard(
  handle: string,
  slug: string,
  env: Env,
): Promise<Response> {
  const origin = readOrigin(env.CONVEX_ORIGIN);
  if (origin === null) return staticCard();

  try {
    const timeout =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(CARD_FETCH_TIMEOUT_MS)
        : undefined;

    const response = await fetch(`${origin}/share/short/card`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, slug }),
      ...(timeout ? { signal: timeout } : {}),
    });

    // 404 is every absence: no such name, no such slug, revoked, expired, a
    // link shared with named people, never rendered, bucket unreachable. All
    // of them mean the static product card, which is what keeps a revoked
    // link indistinguishable from one that never existed.
    if (!response.ok) return staticCard();

    const bytes = await response.arrayBuffer();
    if (bytes.byteLength === 0) return staticCard();

    return withCardHeaders(new Response(bytes));
  } catch {
    return staticCard();
  }
}

async function renderedCard(token: string, env: Env): Promise<Response> {
  const origin = readOrigin(env.CONVEX_ORIGIN);
  if (origin === null) return staticCard();

  try {
    const timeout =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(CARD_FETCH_TIMEOUT_MS)
        : undefined;

    const response = await fetch(`${origin}/share/card`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      ...(timeout ? { signal: timeout } : {}),
    });

    // 404 is every absence: unknown token, revoked, expired, title off, never
    // rendered, bucket unreachable. All of them mean the static product card,
    // which is what keeps revocation invisible to a crawler.
    if (!response.ok) return staticCard();

    const bytes = await response.arrayBuffer();
    // A zero-length body is not a card. Guarded because an empty 200 would
    // otherwise be cached and served as a broken image forever.
    if (bytes.byteLength === 0) return staticCard();

    return withCardHeaders(new Response(bytes));
  } catch {
    // A timeout, a dead socket, a control plane mid-deploy. A crawler that gets
    // an error shows no card at all, which is worse than a generic one.
    return staticCard();
  }
}

function staticCard(): Response {
  return withCardHeaders(new Response(ogCard));
}

function withCardHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Content-Type", "image/png");
  headers.set("Cache-Control", `public, max-age=${CARD_CACHE_SECONDS}`);
  // The same refusal the share preview HTML carries. A card with a title on it
  // is still not search-engine material.
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, { status: 200, headers });
}

/**
 * A short link's title and the version of its card, or two nulls.
 *
 * A pair rather than a title, for the reason `noteTitle` beside it returns a
 * triple: the card is addressed by the name this function was already given,
 * so the only thing missing was a cache-buster — and that comes back
 * pre-computed because a folder card draws names this route does not
 * disclose. See `previewForShortLink`.
 */
async function shortLinkPreview(
  handle: string,
  slug: string,
  convexOrigin: string | null,
  routePath?: string,
): Promise<[string | null, string | null, boolean, ShareCard | null]> {
  if (!convexOrigin) return [null, null, false, null];

  const timeout =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(SHARE_TITLE_TIMEOUT_MS)
      : undefined;

  try {
    const response = await fetch(`${convexOrigin}/share/short`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        handle,
        slug,
        ...(routePath === undefined ? {} : { routePath }),
      }),
      ...(timeout ? { signal: timeout } : {}),
    });
    if (!response.ok) return [null, null, false, null];
    const body: unknown = await response.json();
    const payload = body as { title?: unknown; cardVersion?: unknown; cover?: unknown } | null;
    const title = payload?.title;
    const version = payload?.cardVersion;
    return [
      typeof title === "string" && title.trim() !== "" ? title : null,
      // Shape-checked here as well as where it is interpolated. This value
      // goes into a URL our own tags point at, and "upstream would not send
      // anything else" is the assumption that makes a path built by
      // concatenation into a redirect.
      typeof version === "string" && COVER_VERSION.test(version) ? version : null,
      payload?.cover === true,
      shareCardOf((payload as { card?: unknown } | null)?.card),
    ];
  } catch {
    return [null, null, false, null];
  }
}
