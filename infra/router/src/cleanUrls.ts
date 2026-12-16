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
  isProtectedTopLevelSegment,
  normalizeNotePath,
  normalizeWorkspaceSlug,
} from "@context/shared/src/cleanUrls.cjs";
import { SHORT_LINK_SLUG } from "./preview/shortLinks";
import { parseSitePreview, siteRoutePath } from "./preview/sites";

const CONSOLE_APP_SECTIONS = new Set(["search", "map", "connections", "shared"]);
const STATIC_ROOT_FILE =
  /^\/[a-z0-9][a-z0-9._-]*\.(?:js|png|ico|svg|webmanifest|json|css|woff2?|ttf|txt|map|xml|md)$/i;
const MESSAGE_ANCHOR_SUFFIX = /#(msg-[0-9a-f]{16})$/i;
const SITE_CHECK_TIMEOUT_MS = 2_000;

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
      const rawPath = parts.slice(1).join("/");
      const notePath = normalizeNotePath(rawPath);
      if (slug !== null && notePath !== null) {
        const targetPath = cleanConsolePath(slug, notePath);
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

    // `/console/@slug/settings` keeps its own redirect to `?settings=...` in the app,
    // except we still strip `@`, lowercase, and strip trailing slash.
    if (rawSegments.length === 2 && rawSegments[1]!.toLowerCase() === "settings") {
      const canonical = `/console/${slug}/settings`;
      const qs = preservedSearch(searchParams, new Set(["slug"]));
      const target = `${origin}${canonical}${qs}`;
      return target === url.href ? null : target;
    }

    const hasLegacyQuery = searchParams.has("note") || searchParams.has("slug");
    let notePath: string | null = null;
    let anchor: string | null = null;

    if (rawSegments.length > 1) {
      notePath = normalizeNotePath(rawSegments.slice(1).join("/"));
    } else if (searchParams.has("note")) {
      const rawNote = searchParams.get("note") ?? "";
      const split = splitNoteParam(rawNote);
      notePath = normalizeNotePath(split.path);
      anchor = split.anchor;
    }

    const canonicalPath = cleanConsolePath(slug, notePath, anchor);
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
  if (STATIC_ROOT_FILE.test(pathname)) return null;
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
  if (STATIC_ROOT_FILE.test(pathname)) return null;

  const segments = pathname.slice(1).split("/").filter((s) => s !== "");
  if (segments.length === 0) return null;

  const first = segments[0]!;
  if (first.startsWith("@") || isProtectedTopLevelSegment(first)) return null;

  const handle = normalizeWorkspaceSlug(first);
  if (handle === null || handle !== first) return null;

  const rawRest = segments.length === 1 ? "/" : `/${segments.slice(1).join("/")}`;
  const routePath = siteRoutePath(rawRest);
  if (routePath === null) return null;

  const single = routePath === "/" ? "" : routePath.slice(1);
  const legacySlug =
    single !== "" && !single.includes("/") && SHORT_LINK_SLUG.test(single) ? single : null;

  return { handle, routePath, legacySlug };
}

/**
 * Ask the control plane whether `<handle>` has a live published site at `routePath`.
 * Returns `false` for unpublished workspaces, unknown workspaces, timeouts, or errors,
 * so the Worker returns 404 without revealing whether a private workspace exists.
 */
export async function isPublishedCleanSite(
  handle: string,
  routePath: string,
  convexOrigin: string | null,
): Promise<boolean> {
  if (convexOrigin === null) return false;
  try {
    const response = await fetch(`${convexOrigin}/site/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, routePath }),
      signal: AbortSignal.timeout(SITE_CHECK_TIMEOUT_MS),
    });
    if (!response.ok) return false;
    const answer = parseSitePreview(await response.json());
    return answer.siteName !== null;
  } catch {
    return false;
  }
}
