/**
 * `/_site/page`: a website's page as an anonymous visitor sees it, kept at the
 * edge for as long as the site's revision holds still.
 *
 * Edits under `website/` wait for Publish (`docs/decisions/websites.md`), so
 * between two Publishes a page's answer changes only when a restriction lands,
 * and that moves the revision too. Each visit asks Convex's `/site/revision`
 * (one database read) and serves the copy kept under it; only a miss asks
 * `/site/page`, which is the one request that reads the customer's bucket. So
 * a page is read once per Publish per colo, not once per visit.
 *
 * A copy is also asked about again after `CHECKED_SECONDS`, whatever the
 * revision says: Convex reads the live note and says whether the address still
 * has the same kind of answer (`/site/page` with `check`), which is much less
 * than making the page again. That bounds the one case a revision cannot see
 * coming, a restriction whose signal never moved it. The copy is served only
 * after that answer, and made again behind the visit. Convex says which
 * answers may be kept at all (never "unavailable", which is also what a bucket
 * outage looks like).
 *
 * Signed-in visitors never come here: a members-only page is not the same
 * page for everybody, so the app asks Convex directly for them. This copy is
 * handed to anyone, so it is only ever what anyone may see; Convex answers
 * `/site/page` as nobody, whatever arrives with the request, and nothing from
 * the browser but the address reaches it.
 *
 * On a customer's domain the handle is the domain's binding and never read
 * from the request, exactly as for every other path there (`site.ts`).
 */

import { askPublishedCleanSite } from "./cleanUrls";
import type { SiteBinding } from "./site";
import { linkPictures } from "./sitePictures";

export const SITE_PAGE_PATH = "/_site/page";
export const SITE_REVISION_PATH = "/_site/revision";

const REVISION_TIMEOUT_MS = 1_500;
const PAGE_TIMEOUT_MS = 10_000;
const CHECK_TIMEOUT_MS = 3_000;
/** See above: the bound on a restriction nobody told Context about. */
const CHECKED_SECONDS = 300;
/**
 * How long a copy stays. It is served once checked, or as the fallback for an
 * answer Convex calls incomplete (`stale`): part of the page could not be
 * read, which is not the site changing. Only ever for the same revision it was
 * made under, so it never outlives a Publish or a restriction made through
 * Context.
 */
const KEPT_SECONDS = 86_400;
/**
 * A page's words plus the pictures it carries: its design's, and every one it
 * shows for an app that reads no addresses. Convex leaves out a page's last
 * inline pictures past 15 MB of answer (`MAX_PAGE_ANSWER`, `lib/websites/images.ts`).
 */
const MAX_ANSWER = 16_000_000;

const HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const CONTROL = /[\u0000-\u001f\u007f\\]/;
const KINDS = new Set(["page", "authentication_required", "unavailable", "legacy_short_link"]);

export interface SitePageAsk {
  handle: string;
  routePath: string;
  legacySlug: string | null;
  /** For an app that reads no picture addresses: every picture inside the answer, kept apart from the answer with addresses. */
  inline?: true;
}

export function isSitePageRequest(url: URL): boolean {
  return url.pathname === SITE_PAGE_PATH;
}

/**
 * The address asked for, or `null`. On a platform host the handle is a query
 * parameter; on a customer's domain it is the binding's, and the only legacy
 * slug is the one the owner chose for `/`.
 */
export function sitePageAsk(url: URL, bound: SiteBinding | null): SitePageAsk | null {
  const routePath = url.searchParams.get("path");
  if (routePath === null || !routePath.startsWith("/") || routePath.length > 1024 || CONTROL.test(routePath)) {
    return null;
  }
  if (bound !== null) {
    return { handle: bound.handle, routePath, legacySlug: routePath === "/" ? bound.homeSlug : null };
  }
  const handle = url.searchParams.get("handle");
  if (handle === null || !HANDLE.test(handle)) return null;
  const legacy = url.searchParams.get("legacy");
  if (legacy !== null && !SLUG.test(legacy)) return null;
  return { handle, routePath, legacySlug: legacy };
}

export function cacheOrNull(): Cache | null {
  try {
    return caches.default;
  } catch {
    return null;
  }
}

async function postJson(url: string, body: unknown, limitMs: number): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.json();
}

/**
 * The answer's shape, in the key: a copy kept before pages carried their
 * pictures, design or page icons, whose HTML page lost an embed, or that
 * left out pictures past the old 4 MB or 7 MB, is not served in place of one that does.
 */
const PAGE_FORMAT = "v9";

/** Our own key, built from checked parts; the request's URL never reaches it. */
export function pageKey(ask: SitePageAsk, revision: string, kind: "copy" | "checked" | "visit" = "copy"): Request {
  const legacy = ask.legacySlug === null ? "" : `?legacy=${ask.legacySlug}`;
  const shape = ask.inline ? `${PAGE_FORMAT}-inline` : PAGE_FORMAT;
  const format = kind === "copy" ? shape : `${shape}-${kind}`;
  return new Request(
    `https://site-page.invalid/${format}/${ask.handle}/${encodeURIComponent(revision)}/${encodeURIComponent(ask.routePath)}${legacy}`,
  );
}

/** Convex's answer, or `null` when it is not one. The address is passed on as it came. */
export function parseSitePage(
  value: unknown,
): { revision: string | null; cacheable: boolean; stale: boolean; memberParts: boolean; kind: string; address: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  const revision = body.revision;
  if (revision !== null && (typeof revision !== "string" || revision.length > 200)) return null;
  const address = body.address as Record<string, unknown> | null;
  if (typeof address !== "object" || address === null || !KINDS.has(address.kind as string)) return null;
  const text = JSON.stringify(address);
  if (text.length > MAX_ANSWER) return null;
  return {
    revision,
    cacheable: body.cacheable === true && revision !== null,
    // Never both: an answer that may be kept is the copy, not a reason to want one.
    stale: body.stale === true && body.cacheable !== true && revision !== null,
    memberParts: body.memberParts === true,
    kind: address.kind as string,
    address: text,
  };
}

/**
 * The site's revision, read before the page it is sent with; empty for no
 * site. The answer may be asked for ahead of the app (`pageAhead.ts`), so the
 * app compares this with the revision it watches and asks again if they
 * differ. Read in the app by `edgeAddress.ts`.
 */
export const SITE_REVISION_HEADER = "Site-Revision";

function answer(status: number, body: string, revision?: string | null): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // The app asks again when the revision moves; a browser's own copy
      // would outlive a restriction.
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
      "X-Content-Type-Options": "nosniff",
      ...(revision === undefined ? {} : { [SITE_REVISION_HEADER]: encodeURIComponent(revision ?? "") }),
    },
  });
}

/** The site's revision, or `null` for no such site. Throws when Convex does not answer. */
export async function siteRevision(convexOrigin: string, handle: string): Promise<string | null> {
  const asked = await postJson(`${convexOrigin}/site/revision`, { handle }, REVISION_TIMEOUT_MS);
  const revision = (asked as { revision?: unknown } | null)?.revision;
  return typeof revision === "string" && revision.length <= 200 ? revision : null;
}

/** The site's revision and, for a page kept here a while, whether its live note still publishes it. */
async function standing(ask: SitePageAsk, convexOrigin: string): Promise<{ revision: string | null; stands: boolean }> {
  if (!(await wantsCheck(ask))) return { revision: await siteRevision(convexOrigin, ask.handle), stands: false };
  const { page, revision, stands } = await askPublishedCleanSite(ask.handle, ask.routePath, convexOrigin, true);
  return page === "published" || revision !== null ? { revision, stands } : { revision: await siteRevision(convexOrigin, ask.handle), stands: false };
}

/** A page's answer. `read` is its JSON text, read only by who needs it. */
export interface SitePageAnswer {
  kind: string;
  /** The revision it is kept under, or `null` for an answer that is not kept. */
  keptUnder: string | null;
  /** Names this copy and no other, so what is made from it is never served for the next one. */
  copy: string | null;
  /** The copy kept for this revision, in place of an answer Convex calls incomplete. */
  fallback?: true;
  /** A signed-in member may be shown more than this. */
  memberParts: boolean;
  read: () => Promise<string>;
}

const COPY = "Site-Copy";
const KIND = "Site-Kind";
const MEMBER_PARTS = "Site-Member-Parts";

const askBody = (ask: SitePageAsk) => ({
  handle: ask.handle,
  routePath: ask.routePath,
  ...(ask.legacySlug === null ? {} : { legacySlug: ask.legacySlug }),
});

function held(response: Response, keptUnder: string | null): SitePageAnswer {
  return {
    kind: response.headers.get(KIND) ?? "",
    keptUnder,
    copy: response.headers.get(COPY),
    memberParts: response.headers.get(MEMBER_PARTS) === "1",
    read: () => response.text(),
  };
}

const mark = (seconds: number) => new Response("1", { headers: { "Cache-Control": `public, max-age=${seconds}` } });

async function markChecked(cache: Cache, ask: SitePageAsk, revision: string): Promise<void> {
  await Promise.all([
    cache.put(pageKey(ask, revision, "checked"), mark(CHECKED_SECONDS)),
    cache.put(visitKey(ask, "lately"), mark(CHECKED_SECONDS)),
    cache.put(visitKey(ask, "kept"), mark(KEPT_SECONDS)),
  ]).catch(() => undefined);
}

/** Under no revision: read before the site's revision is known, and only ever to decide what to ask for. */
function visitKey(ask: SitePageAsk, kind: "lately" | "kept"): Request {
  return pageKey(ask, kind, "visit");
}

/**
 * Whether to have the live note asked along with the site's revision: this address was kept here, and not checked in
 * the last `CHECKED_SECONDS`. A wrong guess costs one question; what is served is decided by `readSitePage`.
 */
export async function wantsCheck(ask: SitePageAsk): Promise<boolean> {
  const cache = cacheOrNull();
  if (cache === null) return false;
  const held = async (kind: "lately" | "kept") => (await cache.match(visitKey(ask, kind)).catch(() => undefined)) !== undefined;
  const [lately, kept] = await Promise.all([held("lately"), held("kept")]);
  return kept && !lately;
}

/**
 * What names a copy: its own words, at its own address. Making the same page
 * again gives the same name, so the pictures and HTML made from it still
 * stand; anything taken out of it gives another, and they stop being served.
 */
async function copyName(ask: SitePageAsk, revision: string, memberParts: boolean, address: string): Promise<string> {
  const text = JSON.stringify([pageKey(ask, revision).url, memberParts, address]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Whether this address was made or checked under `revision` in the last `CHECKED_SECONDS`. */
async function recentlyChecked(cache: Cache, ask: SitePageAsk, revision: string): Promise<boolean> {
  return (await cache.match(pageKey(ask, revision, "checked")).catch(() => undefined)) !== undefined;
}

/** Whether Convex, reading the live note now, still answers `kind` here under `revision`. Anything unclear is no. */
async function stillStands(ask: SitePageAsk, convexOrigin: string, revision: string, kind: string): Promise<boolean> {
  try {
    const now = (await postJson(`${convexOrigin}/site/page`, { ...askBody(ask), check: true }, CHECK_TIMEOUT_MS)) as Record<string, unknown> | null;
    return kind !== "" && now?.revision === revision && now.kind === kind;
  } catch {
    return false;
  }
}

/** Ask Convex for the whole answer, and keep it when it may be kept. */
async function askSitePage(ask: SitePageAsk, convexOrigin: string, ctx: ExecutionContext): Promise<SitePageAnswer | null> {
  const page = parseSitePage(await postJson(`${convexOrigin}/site/page`, { ...askBody(ask), ...(ask.inline ? {} : { pictures: "linked" }) }, PAGE_TIMEOUT_MS));
  if (page === null) return null;
  const cache = cacheOrNull();
  const { address, kind, memberParts, revision } = page;
  if (cache !== null && page.cacheable && revision !== null) {
    const copy = await copyName(ask, revision, memberParts, address);
    const kept = new Response(address, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${KEPT_SECONDS}`,
        [COPY]: copy,
        [KIND]: kind,
        ...(memberParts ? { [MEMBER_PARTS]: "1" } : {}),
      },
    });
    ctx.waitUntil(cache.put(pageKey(ask, revision), kept).then(() => markChecked(cache, ask, revision)).catch(() => undefined));
    return { kind, keptUnder: revision, copy, memberParts, read: async () => address };
  }
  // Part of the page could not be read just now (its look, or the note):
  // the copy kept for this same revision is the site, this answer is not.
  if (cache !== null && page.stale && revision !== null) {
    const fallback = await cache.match(pageKey(ask, revision)).catch(() => undefined);
    if (fallback) return { ...held(fallback, null), copy: null, fallback: true };
  } else if (cache !== null && !page.cacheable && revision !== null) {
    // The address answers nothing that may be kept now, so what was kept for it goes.
    ctx.waitUntil(Promise.all([cache.delete(pageKey(ask, revision)), cache.delete(pageKey(ask, revision, "checked"))]).catch(() => undefined));
  }
  return { kind, keptUnder: null, copy: null, memberParts, read: async () => address };
}

/**
 * The page's answer, from the kept copy when there is one that still stands.
 * `null` when Convex's answer is not one; throws when it does not answer.
 */
export async function readSitePage(
  ask: SitePageAsk,
  convexOrigin: string,
  ctx: ExecutionContext,
  revision: string | null,
  /** The live note was asked beside `revision` and still publishes a page to anyone. */
  stands = false,
): Promise<SitePageAnswer | null> {
  const cache = cacheOrNull();
  if (cache !== null && revision !== null) {
    const hit = await cache.match(pageKey(ask, revision)).catch(() => undefined);
    if (hit) {
      const answer = held(hit, revision);
      if (await recentlyChecked(cache, ask, revision)) return answer;
      if ((stands && answer.kind === "page") || (await stillStands(ask, convexOrigin, revision, answer.kind))) {
        await markChecked(cache, ask, revision);
        // What the page names besides itself (a list, a linked share, its look) is judged again behind this visit.
        // If that fails, this copy is not served again: the next visit waits for the whole answer. (A look that could
        // not be read is not a failure: `stale` keeps the copy, see `KEPT_SECONDS`.)
        const drop = () => cache.delete(pageKey(ask, revision)).then(() => undefined, () => undefined);
        ctx.waitUntil(askSitePage(ask, convexOrigin, ctx).then((made) => (made === null ? drop() : undefined), drop));
        return answer;
      }
    }
  }
  return await askSitePage(ask, convexOrigin, ctx);
}

/** `/_site/revision`: the site's revision, for an open page to see that it moved (`finishedPage.ts`). */
export async function siteRevisionResponse(request: Request, url: URL, convexOrigin: string | null, bound: SiteBinding | null = null): Promise<Response> {
  if (request.method !== "GET") return answer(405, "{}");
  const handle = bound?.handle ?? url.searchParams.get("handle");
  if (handle === null || !HANDLE.test(handle)) return answer(400, "{}");
  if (convexOrigin === null) return answer(503, "{}");
  try {
    return answer(200, JSON.stringify({ revision: await siteRevision(convexOrigin, handle) }));
  } catch {
    return answer(503, "{}");
  }
}

/**
 * The page's answer as JSON. Any failure is a 503 with nothing in it, and the
 * app asks Convex itself.
 *
 * An app that says `pictures=linked` gets a page with its stored pictures at
 * their own addresses, and a kept page's others too (`sitePictures.ts`). One
 * that does not (an older bundle) gets a copy of its own with them inline.
 */
export async function sitePageResponse(
  request: Request,
  url: URL,
  convexOrigin: string | null,
  ctx: ExecutionContext,
  bound: SiteBinding | null = null,
): Promise<Response> {
  if (request.method !== "GET") return answer(405, "{}");
  const named = sitePageAsk(url, bound);
  if (named === null) return answer(400, "{}");
  const linked = url.searchParams.get("pictures") === "linked";
  const ask: SitePageAsk = linked ? named : { ...named, inline: true };
  if (convexOrigin === null) return answer(503, "{}");
  try {
    const { revision, stands } = await standing(ask, convexOrigin);
    const page = await readSitePage(ask, convexOrigin, ctx, revision, stands);
    if (page === null) return answer(503, "{}");
    if (linked && page.kind === "page" && page.keptUnder === null && page.fallback !== true) {
      // Not kept, so neither could its pictures be: each would have the page made again. It carries them itself.
      const whole = await readSitePage({ ...ask, inline: true }, convexOrigin, ctx, revision);
      if (whole !== null) return answer(200, await whole.read(), revision);
    }
    return answer(200, linked && page.keptUnder !== null ? await linkPictures(ask, await page.read(), page.copy) : await page.read(), revision);
  } catch {
    return answer(503, "{}");
  }
}
