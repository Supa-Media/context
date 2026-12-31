/**
 * Clean URLs (SUPA-233 Option A) routing helpers for context-router.
 *
 * Active ONLY when `env.CLEAN_URLS === "on"` (off by default).
 *
 * Canonical scheme when enabled:
 *   - Published site: /<workspace> and /<workspace>/<path>
 *   - Console editor: /console/<workspace> and /console/<workspace>/<note-path>
 *   - 301 redirects from legacy `/console/@slug?note=...`, `/console/%40slug?slug=...`,
 *     `/@workspace`, `/%40workspace`, `/note/@workspace/<path>`, uppercase paths,
 *     and trailing slashes — with zero percent-encoding in redirect targets.
 *   - Unpublished workspace `/<workspace>` returns 404 (never falls through to
 *     the editor or reveals whether a private workspace exists).
 */

import {
  cleanConsolePath,
  cleanSitePath,
  consolePathWithoutIndex,
  isProtectedTopLevelSegment,
  normalizeWorkspaceSlug,
} from "@context/shared/src/cleanUrls.cjs";
import type { SiteVisit } from "./siteVisits";
import { SHORT_LINK_SLUG } from "./preview/shortLinks";
import { siteRoutePath } from "./preview/sites";

const CONSOLE_APP_SECTIONS = new Set(["search", "map", "connections", "shared"]);
const STATIC_ROOT_FILE =
  /^\/[a-z0-9][a-z0-9._-]*\.(?:js|png|ico|svg|webmanifest|json|css|woff2?|ttf|txt|map|xml|md)$/i;
/**
 * The note editor's spelling dictionaries (`scripts/build-spelling-dictionaries.mjs`), served by the app at a
 * case-sensitive address: `/spelling/en-US.aff`. Read as `/<workspace>/<path>` they were 301'd to `/spelling/en-us.aff`,
 * which is no file, so no dictionary loaded and the editor checked no spelling. Only these files, not the segment: a
 * workspace named `spelling` keeps its site.
 */
const SPELLING_DICTIONARY_FILE = /^\/spelling\/[a-z]{2}-[A-Z]{2}\.(?:aff|dic|license\.txt)$/;
const MESSAGE_ANCHOR_SUFFIX = /#(msg-[0-9a-f]{16})$/i;
/** One database read, usually about 0.25 s; a visitor sees nothing until it answers. */
const SITE_CHECK_TIMEOUT_MS = 1_000;
/** With the live note asked too: past Convex's own limit for the note (`STANDS_LIMIT_MS`, 2 s) and the read before it. */
const SITE_NOTE_CHECK_TIMEOUT_MS = 3_000;
/**
 * Whether the live note is asked as well, for a page kept here that nobody has checked lately (`wantsCheck`). A document
 * asks it as `finished`: only when the router can draw the page itself, so one the app draws waits for nothing.
 */
export type LiveCheck = "page" | "finished" | null;

function safeDecodeSegment(raw: string): string | null {
  if (/%(?:2f|5c)/i.test(raw)) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** Build a query string preserving non-legacy parameters without percent-encoding keys unnecessarily. */
function preservedSearch(params: URLSearchParams, omit: ReadonlySet<string>): string {
  const kept = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (!omit.has(key)) kept.append(key, value);
  }
  const str = kept.toString();
  return str === "" ? "" : `?${str}`;
}

/** Split an optional `#msg-...` anchor from a `?note=` query value. */
/**
 * The note part a redirect may carry for a stored path, or `null` to leave
 * the request to the app. The Worker has no view of a workspace's tree, so it
 * never rewrites a note path in a way only a tree lookup could undo: a path
 * that is URL-safe as stored (`Projects/Brief.md`, `notes/a-b.md`) is carried
 * verbatim and the app moves the address to its clean form once it has
 * resolved the note; anything that would need percent-encoding (spaces,
 * punctuation, non-ASCII) stays on its legacy address, which the app opens and
 * then rewrites to the clean path. Normalizing it here (`Notes/A B.md` ->
 * `notes/a-b.md`) could land on a different note.
 */
function redirectableNotePath(slug: string, rawPath: string, anchor: string | null): string | null {
  return consolePathWithoutIndex(slug, rawPath, anchor);
}

function splitNoteParam(raw: string): { path: string; anchor: string | null } {
  const match = MESSAGE_ANCHOR_SUFFIX.exec(raw);
  if (!match) return { path: raw, anchor: null };
  return { path: raw.slice(0, match.index), anchor: match[1]!.toLowerCase() };
}

/**
 * Compute a 301 redirect Location for legacy, uppercase, trailing-slash, or
 * percent-encoded URLs when Clean URLs are enabled; `null` if already canonical
 * or outside the clean-URL redirect rules.
 */
export function cleanUrlRedirect(url: URL): string | null {
  const { origin, pathname, search, searchParams } = url;
  if (pathname === "/" || pathname.length > 3072) return null;

  // 1. Legacy `/note/@workspace/<path>` (and `/note/%40workspace/...`) -> `/console/<workspace>/<path>`
  if (/^\/note\//i.test(pathname)) {
    const rest = pathname.slice("/note/".length);
    const parts = rest.split("/").filter((p) => p !== "");
    if (parts.length >= 2) {
      const slug = normalizeWorkspaceSlug(parts[0]!);
      const decoded = parts.slice(1).map((part) => safeDecodeSegment(part));
      const rawPath = decoded.every((part) => part !== null) ? decoded.join("/") : null;
      if (slug !== null && rawPath !== null) {
        const targetPath = redirectableNotePath(slug, rawPath, null);
        if (targetPath !== null) {
          const qs = preservedSearch(searchParams, new Set(["note", "slug"]));
          return `${origin}${targetPath}${qs}`;
        }
      }
    }
    return null;
  }

  // 2. Console URLs (`/console/...`)
  if (/^\/console(?:\/|$)/i.test(pathname)) {
    const trimmed = pathname.replace(/\/+$/, "");
    if (trimmed.toLowerCase() === "/console") {
      // Redirect `/console/` or `/Console` to `/console`
      if (pathname !== "/console") {
        return `${origin}/console${search}`;
      }
      return null;
    }

    const rawSegments = trimmed.slice("/console/".length).split("/").filter((s) => s !== "");
    if (rawSegments.length === 0) return null;

    const firstRaw = rawSegments[0]!;
    const firstLower = firstRaw.toLowerCase();

    // App-level console sections (`/console/search`, `/console/map`, `/console/connections`, `/console/shared`)
    if (CONSOLE_APP_SECTIONS.has(firstLower) && rawSegments.length === 1) {
      const canonical = `/console/${firstLower}`;
      if (pathname !== canonical) {
        return `${origin}${canonical}${search}`;
      }
      return null;
    }

    // Workspace console URL: `/console/@supa?note=org`, `/console/%40supa?slug=%40supa`, `/console/Supa/Org/`
    const slug = normalizeWorkspaceSlug(firstRaw);
    if (slug === null) return null;

    // `/console/<ws>/settings` (with or without the `@`) is the old path form of
    // the Settings overlay, `/console/<ws>?settings=home`. It moves here, before
    // the app loads, and never in the app on a cold load: the console layout's
    // replace runs before the router has registered its nested navigators, so
    // on a phone it replaced the whole app screen and the console came back
    // up without `?settings=`, on the Notes list (Bug Basher QA at main
    // 311ebad6, 2026-12-19; navigation log on draft #1043, run 50500811388).
    // A section the address already names is kept; other parameters ride along.
    if (rawSegments.length === 2 && rawSegments[1]!.toLowerCase() === "settings") {
      const params = new URLSearchParams();
      params.set("settings", searchParams.get("settings") || "home");
      for (const [key, value] of searchParams.entries()) {
        if (key !== "slug" && key !== "settings") params.append(key, value);
      }
      return `${origin}/console/${slug}?${params.toString()}`;
    }

    // Agent Mail was `?mail=1` on the console until it had an address of its own (SUPA-290).
    if (rawSegments.length === 1 && searchParams.get("mail") === "1") return `${origin}/mail/${slug}`;
    // And the org chart was `?org=1` until the Organization app had one (SUPA-460).
    if (rawSegments.length === 1 && searchParams.get("org") === "1") return `${origin}/org/${slug}`;

    const hasLegacyQuery = searchParams.has("note") || searchParams.has("slug");
    let canonicalPath: string | null;

    if (rawSegments.length > 1) {
      // A path the app reads as segments: only the workspace part and trailing
      // slash are canonicalized here; the note part is carried as given (see
      // `redirectableNotePath`), or the request is left to the app.
      const decoded = rawSegments.slice(1).map((part) => safeDecodeSegment(part));
      if (decoded.some((part) => part === null)) return null;
      canonicalPath = redirectableNotePath(slug, decoded.join("/"), null);
    } else if (searchParams.has("note")) {
      const split = splitNoteParam(searchParams.get("note") ?? "");
      canonicalPath = redirectableNotePath(slug, split.path, split.anchor);
    } else {
      canonicalPath = cleanConsolePath(slug);
    }
    // The note part cannot be named without percent-encoding: no redirect at
    // all (a target would carry the encoded `?note=`); the app opens the legacy
    // address, resolves the note against the tree and moves to its clean path.
    if (canonicalPath === null) return null;

    const qs = preservedSearch(searchParams, new Set(["note", "slug"]));
    const [pathOnly, hashPart] = canonicalPath.split("#");
    const target = `${origin}${pathOnly}${qs}${hashPart ? `#${hashPart}` : ""}`;

    // Redirect if path changed (e.g. `@`, `%40`, uppercase, trailing slash, percent-encoding)
    // OR if legacy `?note=` / `?slug=` query params were present.
    if (pathname !== pathOnly || hasLegacyQuery) {
      return target;
    }
    return null;
  }

  // Agent Mail, `/mail/<workspace>/<note path>`: the console's address of the note with one word changed, so the
  // workspace is written the same way. What it asks for rides along as it is.
  if (/^\/mail\//i.test(pathname)) {
    const [first, ...rest] = pathname.slice("/mail/".length).split("/").filter((s) => s !== "");
    const slug = first === undefined ? null : normalizeWorkspaceSlug(first);
    if (slug === null) return null;
    const canonical = `/mail/${[slug, ...rest].join("/")}`;
    // One whose note needs percent-encoding is left to the app, as the console's is: it reads the workspace either way.
    return pathname === canonical || canonical.includes("%") ? null : `${origin}${canonical}${search}`;
  }

  // The Organization app, `/org/<workspace>`: nothing after the workspace is part of its address.
  if (/^\/org\//i.test(pathname)) {
    const first = pathname.slice("/org/".length).split("/").find((s) => s !== "");
    const slug = first === undefined ? null : normalizeWorkspaceSlug(first);
    return slug === null || pathname === `/org/${slug}` ? null : `${origin}/org/${slug}${search}`;
  }

  // 3. Legacy `/@workspace` and `/%40workspace` (with optional path) -> `/<workspace>` or `/<workspace>/<path>`
  if (pathname.startsWith("/@") || /^\/%40/i.test(pathname)) {
    const rawSegments = pathname.slice(1).split("/").filter((s) => s !== "");
    if (rawSegments.length === 0) return null;
    const slug = normalizeWorkspaceSlug(rawSegments[0]!);
    if (slug === null || isProtectedTopLevelSegment(slug)) return null;

    const restPath = rawSegments.length > 1 ? rawSegments.slice(1).join("/") : "/";
    const canonical = cleanSitePath(slug, restPath);
    if (canonical === null) return null;
    return `${origin}${canonical}${search}`;
  }

  // 4. Clean site canonicalization: uppercase, trailing slash, or percent-encoding
  //    on non-protected `/<workspace>` and `/<workspace>/<path>` routes.
  if (STATIC_ROOT_FILE.test(pathname) || SPELLING_DICTIONARY_FILE.test(pathname)) return null;
  const rawSegments = pathname.slice(1).split("/").filter((s) => s !== "");
  if (rawSegments.length === 0) return null;

  const firstDecoded = safeDecodeSegment(rawSegments[0]!);
  if (firstDecoded === null) return null;
  if (isProtectedTopLevelSegment(firstDecoded)) return null;

  const slug = normalizeWorkspaceSlug(firstDecoded);
  if (slug === null) return null;

  const restPath = rawSegments.length > 1 ? rawSegments.slice(1).join("/") : "/";
  const canonical = cleanSitePath(slug, restPath);
  if (canonical === null) return null;

  if (pathname !== canonical) {
    return `${origin}${canonical}${search}`;
  }
  return null;
}

/**
 * Parse a canonical clean published-site address (`/<workspace>` or `/<workspace>/<path>`)
 * when Clean URLs are enabled. Returns `null` for any protected app/Worker route or
 * invalid handle so site lookup can NEVER displace an app or Worker route.
 */
export function cleanSiteLookupFrom(
  url: URL,
): { handle: string; routePath: string; legacySlug: string | null } | null {
  const { pathname } = url;
  if (pathname === "/" || pathname.length > 3072 || /%(?:2f|5c)/i.test(pathname)) return null;
  if (STATIC_ROOT_FILE.test(pathname) || SPELLING_DICTIONARY_FILE.test(pathname)) return null;

  const segments = pathname.slice(1).split("/").filter((s) => s !== "");
  if (segments.length === 0) return null;

  const first = segments[0]!;
  if (first.startsWith("@") || isProtectedTopLevelSegment(first)) return null;

  const handle = normalizeWorkspaceSlug(first);
  if (handle === null || handle !== first) return null;

  const rawRest = segments.length === 1 ? "/" : `/${segments.slice(1).join("/")}`;
  const routePath = siteRoutePath(rawRest);
  if (routePath === null) return null;

  return { handle, routePath, legacySlug: shortLinkSlugIn(routePath) };
}

/** The short link's name a site path may be (`/intake`), or `null` when it cannot be one. */
export function shortLinkSlugIn(routePath: string): string | null {
  const single = routePath.slice(1);
  return SHORT_LINK_SLUG.test(single) ? single : null;
}

/** What the published-site check learned about a clean site address. */
export type CleanSiteCheck = "published" | "missing" | "unknown";

/** That, and the site's revision when the control plane said one. */
export interface CleanSiteStanding {
  page: CleanSiteCheck;
  revision: string | null;
  /** The site's own design draws it, so it may be sent finished (`finishedPage.ts`). */
  designed: boolean;
  /** The live note was asked just now and still publishes the page. False says nothing (`sitePages.ts`). */
  stands: boolean;
  visit: SiteVisit | null;
}

/** What a visit to the page is counted under, or `null` from a control plane that does not say. */
function visitOf(value: unknown): SiteVisit | null {
  const { site, page } = (value ?? {}) as { site?: unknown; page?: unknown };
  return typeof site === "string" && /^[0-9a-f]{32}$/.test(site) && typeof page === "string" && page.startsWith("/") ? { site, page } : null;
}

const UNKNOWN: CleanSiteStanding = { page: "unknown", revision: null, designed: false, stands: false, visit: null };

/** One ask of the control plane; `unknown` when it could not answer (timeout, error, non-200). */
export async function askPublishedCleanSite(
  handle: string,
  routePath: string,
  convexOrigin: string,
  check: LiveCheck = null,
): Promise<CleanSiteStanding> {
  try {
    const response = await fetch(`${convexOrigin}/site/revision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, routePath, ...(check === null ? {} : { check: check === "page" ? true : check }) }),
      signal: AbortSignal.timeout(check === null ? SITE_CHECK_TIMEOUT_MS : SITE_NOTE_CHECK_TIMEOUT_MS),
    });
    if (!response.ok) return UNKNOWN;
    const said = (await response.json()) as { page?: unknown; revision?: unknown; designed?: unknown; stands?: unknown; visit?: unknown } | null;
    const revision = typeof said?.revision === "string" && said.revision.length <= 200 ? said.revision : null;
    return said?.page === "published" || said?.page === "missing" ? { page: said.page, revision, designed: said.designed === true, stands: said.stands === true, visit: visitOf(said.visit) } : { ...UNKNOWN, revision };
  } catch {
    return UNKNOWN;
  }
}

/**
 * Ask the control plane whether `<handle>` has a live published site at `routePath`.
 *
 * `missing` (a definite "no": unpublished, unknown workspace, or no control
 * plane configured) is the only answer the Worker turns into its 404. When the
 * control plane could not be asked, the ask is retried once and then answered
 * `unknown`: a slow or failed check on a fresh Worker version is not proof the
 * site is missing. Reading it as missing 404'd `/seyi` and `/supa` for about a
 * minute right after `CLEAN_URLS` went on (2026-12-19 23:25Z), and `/supa` on 3
 * of 6 requests at 02:00Z. On `unknown` the Worker serves the app, which asks
 * for the site itself and draws "Nothing here" for one that is not published,
 * so an unpublished workspace still never reaches the editor.
 *
 * Asked of `/site/revision`, which reads the site's published rows and nothing
 * else. It was `/site/preview` until 2026-12-31: that reads the note and its
 * card's picture, took about as long as its 2 s limit, was then asked again,
 * and so held every visit's first byte for 2 to 4 s. The page's words are
 * still judged from the live note, by `/site/page`; this answer carries none.
 */
export async function checkPublishedCleanSite(
  handle: string,
  routePath: string,
  convexOrigin: string | null,
  check: LiveCheck = null,
): Promise<CleanSiteStanding> {
  if (convexOrigin === null) return { page: "missing", revision: null, designed: false, stands: false, visit: null };
  const first = await askPublishedCleanSite(handle, routePath, convexOrigin, check);
  if (first.page !== "unknown") return first;
  return await askPublishedCleanSite(handle, routePath, convexOrigin);
}
