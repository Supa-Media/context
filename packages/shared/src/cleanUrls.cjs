"use strict";

/**
 * Clean URLs (SUPA-233, Option A): shared normalization, canonical builders,
 * and top-level route protection.
 *
 * Off by default until explicitly enabled via `CLEAN_URLS="on"` (edge/router/env)
 * or the `"urls.clean-urls"` feature flag (`packages/shared/src/texShared/flags.cjs`).
 *
 * Canonical scheme when enabled:
 *   - Published site:  /<workspace> and /<workspace>/<path>
 *   - Console editor:  /console/<workspace> and /console/<workspace>/<note-path>
 *   - Zero percent-encoding: lowercase ASCII workspace handles without `@`,
 *     note/folder segments normalized to `a-z`, `0-9`, `-`, `_`, `.`, no
 *     trailing slashes, and no `?note=` or `?slug=` query parameters.
 */

const CLEAN_URLS_FLAG = "urls.clean-urls";
const CLEAN_URLS_ENV_VAR = "CLEAN_URLS";

/**
 * The 6 Worker/static route conflicts identified in `projects/clean-urls/appendix.md`
 * that MUST be reserved in the name namespace and protected ahead of site lookup.
 */
const CLEAN_URL_CONFLICT_NAMES = Object.freeze([
  "agents",
  "grokbot",
  "claude",
  "shared-ai-memory",
  "drawing-assets",
  "texts-simulator",
]);

/**
 * Every top-level path segment that belongs to the app, Worker, or platform
 * and MUST NEVER be displaced by a `/<workspace>` site lookup.
 */
const PROTECTED_TOP_LEVEL_SEGMENTS = Object.freeze(
  new Set([
    // Core app & platform routes
    "console",
    "s",
    "note",
    "p",
    "api",
    "login",
    "logout",
    "auth",
    "oauth",
    "sign-in",
    "sign-up",
    "signin",
    "signup",
    "settings",
    "account",
    "billing",
    "help",
    "docs",
    "about",
    "privacy",
    "terms",
    "status",
    "assets",
    "static",
    "_next",
    "_expo",
    "_site",
    "_page",
    "_device",
    "favicon.ico",
    "robots.txt",
    "sitemap.xml",
    "apple-touch-icon.png",
    "icon.png",
    ".well-known",
    // The 6 Worker/static conflicts from appendix.md
    ...CLEAN_URL_CONFLICT_NAMES,
    // Other Worker-served routes & files
    "agents.md",
    "grokbot.md",
    "claude.md",
    "llms.txt",
    "llms-full.txt",
    "mcp",
    "mcp.md",
    "og",
    "ingest",
    "legal",
    "health",
    "csp-report",
    "plugin-sandbox",
    "messages",
    // Existing Expo app routes (`APP_SEGMENTS`)
    "add-gmail",
    "admin",
    "authorize",
    "connect",
    "data",
    "dev-sign-in",
    "download",
    "e2e-fixture",
    "invite",
    "join",
    "lab",
    "meetings",
    "not-me",
    "preview",
    "render",
    "stop-new-email",
    "support",
    "tex",
    "text",
    "texts",
    "vault",
    "waitlist",
    "welcome",
    "workspace",
    // Single-letter landing test routes
    "a",
    "b",
    "c",
  ]),
);

const WORKSPACE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;

/** True only when `env.CLEAN_URLS === "on"` (off by default). */
function isCleanUrlsEnvOn(env) {
  return env != null && env[CLEAN_URLS_ENV_VAR] === "on";
}

/** True when `segment` is a protected app/Worker route that site lookup may never claim. */
function isProtectedTopLevelSegment(segment) {
  if (typeof segment !== "string" || segment === "") return true;
  const lower = segment.toLowerCase();
  if (PROTECTED_TOP_LEVEL_SEGMENTS.has(lower)) return true;
  if (lower.startsWith("_") || lower.startsWith(".")) return true;
  return false;
}

/**
 * Normalize a raw workspace handle (`@Supa`, `%40supa`, `supa`) into a
 * lowercase handle without `@`, or `null` if invalid.
 */
function normalizeWorkspaceSlug(raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (value === "" || CONTROL_OR_BACKSLASH.test(value)) return null;
  if (/^%40/i.test(value)) {
    value = "@" + value.slice(3);
  }
  if (value.startsWith("@")) {
    value = value.slice(1);
  }
  const lower = value.toLowerCase();
  if (!WORKSPACE_SLUG_RE.test(lower)) return null;
  return lower;
}

/**
 * Normalize a single note/folder URL segment to URL-safe lowercase ASCII
 * (`a-z`, `0-9`, `-`, `_`, `.`) with zero percent-encoding.
 */
function normalizeUrlSegment(raw) {
  if (typeof raw !== "string") return null;
  if (CONTROL_OR_BACKSLASH.test(raw)) return null;
  let value = raw;
  if (value.includes("%")) {
    try {
      value = decodeURIComponent(value);
    } catch {
      return null;
    }
  }
  if (CONTROL_OR_BACKSLASH.test(value)) return null;
  value = value.trim();
  if (value === "" || value === "." || value === "..") return null;

  // Strip diacritics and lowercase to ASCII URL-safe characters: a-z, 0-9, -, _, .
  const ascii = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/-+\./g, ".")
    .replace(/\.-+/g, ".")
    .replace(/^-+|-+$/g, "");

  if (ascii === "" || ascii === "." || ascii === ".." || ascii.startsWith(".")) {
    return null;
  }
  return ascii;
}

/**
 * Normalize a note or folder path (`1-Projects/My Note.md` -> `1-projects/my-note.md`)
 * to clean, lowercase ASCII path segments with zero percent-encoding.
 * Returns `null` for empty, malformed, or traversal paths.
 */
function normalizeNotePath(rawPath) {
  if (typeof rawPath !== "string") return null;
  if (rawPath.length > 2048 || CONTROL_OR_BACKSLASH.test(rawPath)) return null;
  const trimmed = rawPath.trim().replace(/^\/+|\/+$/g, "");
  if (trimmed === "") return null;

  const rawSegments = trimmed.split("/");
  const out = [];
  for (const part of rawSegments) {
    if (part === "" || part === "." || part === "..") return null;
    const clean = normalizeUrlSegment(part);
    if (clean === null) return null;
    out.push(clean);
  }
  return out.length === 0 ? null : out.join("/");
}

/**
 * Canonical published site path when clean URLs are enabled:
 * `/<workspace>` or `/<workspace>/<normalized-path>`.
 * Never contains `@`, trailing slash, or percent-encoding.
 */
function cleanSitePath(workspace, routePath = "/") {
  const slug = normalizeWorkspaceSlug(workspace);
  if (slug === null) return null;
  if (routePath == null || routePath === "" || routePath === "/") {
    return `/${slug}`;
  }
  const normalized = normalizeNotePath(routePath);
  if (normalized === null) return null;
  return `/${slug}/${normalized}`;
}

/**
 * Canonical console editor path when clean URLs are enabled:
 * `/console/<workspace>` or `/console/<workspace>/<normalized-note-path>`.
 * Never contains `@`, `?note=`, `?slug=`, trailing slash, or percent-encoding.
 */
function cleanConsolePath(workspace, notePath = null, anchor = null) {
  const slug = normalizeWorkspaceSlug(workspace);
  if (slug === null) return null;
  const base = `/console/${slug}`;
  if (notePath == null || notePath === "") {
    return base;
  }
  const normalized = normalizeNotePath(notePath);
  if (normalized === null) return base;
  const suffix = typeof anchor === "string" && /^[a-z0-9_-]+$/i.test(anchor) ? `#${anchor}` : "";
  return `${base}/${normalized}${suffix}`;
}

/**
 * Full canonical console URL (`https://context.lc/console/<workspace>/<path>`).
 */
function cleanConsoleUrl(origin, workspace, notePath = null, anchor = null) {
  if (typeof origin !== "string" || origin === "") return null;
  const path = cleanConsolePath(workspace, notePath, anchor);
  if (path === null) return null;
  return `${origin.replace(/\/+$/, "")}${path}`;
}

/** True when `value` contains any percent-encoded sequence (`%XX`). */
function hasPercentEncoding(value) {
  return typeof value === "string" && /%[0-9a-f]{2}/i.test(value);
}

module.exports = {
  CLEAN_URLS_FLAG,
  CLEAN_URLS_ENV_VAR,
  CLEAN_URL_CONFLICT_NAMES,
  PROTECTED_TOP_LEVEL_SEGMENTS,
  isCleanUrlsEnvOn,
  isProtectedTopLevelSegment,
  normalizeWorkspaceSlug,
  normalizeUrlSegment,
  normalizeNotePath,
  cleanSitePath,
  cleanConsolePath,
  cleanConsoleUrl,
  hasPercentEncoding,
};
