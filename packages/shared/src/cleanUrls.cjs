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
    "mail",
    "org",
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
    "alert",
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

const PLAIN_ASCII = /^[\x20-\x7e]*$/;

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
  // Plain ASCII has none to strip, and on an iPhone each `normalize` is a call to the system.
  const plain = PLAIN_ASCII.test(value) ? value : value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const ascii = plain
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

/**
 * Path segments at the console workspace root that belong to the app, not to
 * a note or folder: `/console/<ws>/settings` is the Settings redirect route
 * (`apps/mobile/app/(app)/(workspace)/console/[slug]/settings.tsx`), which Expo Router
 * matches ahead of the `[...note]` catch-all. A root note or folder whose
 * clean name would be one of these takes a suffix instead (`settings-2`).
 */
const RESERVED_CONSOLE_ROOT_SEGMENTS = Object.freeze(new Set(["settings"]));

/** Characters a stored path may keep verbatim in a URL path with zero percent-encoding. */
const URL_SAFE_STORED_PATH = /^[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/;

/**
 * True when `storedPath` is already its own clean form, so turning it into a
 * clean URL loses nothing and needs no lookup to come back.
 */
function isLosslessNotePath(storedPath) {
  return typeof storedPath === "string" && normalizeNotePath(storedPath) === storedPath;
}

/**
 * True when `storedPath` can sit in a URL path verbatim with zero
 * percent-encoding (letters of either case, digits, `.`, `_`, `~`, `-`), so a
 * link can name the stored note exactly even without the workspace's tree.
 */
function isUrlSafeStoredPath(storedPath) {
  if (typeof storedPath !== "string" || !URL_SAFE_STORED_PATH.test(storedPath)) return false;
  return storedPath.split("/").every((part) => part !== "." && part !== ".." && !part.startsWith("."));
}

function suffixed(cleanName, n, isFolder) {
  if (isFolder) return `${cleanName}-${n}`;
  const dot = cleanName.lastIndexOf(".");
  return dot > 0 ? `${cleanName.slice(0, dot)}-${n}${cleanName.slice(dot)}` : `${cleanName}-${n}`;
}

function compareCodepoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function trimSlashes(path) {
  return path.replace(/^\/+|\/+$/g, "");
}

/**
 * The clean name of each item in one folder, folders first: the rules
 * `buildCleanPathIndex` explains. An item with no clean form is left out.
 */
function rankCleanChildren(parent, children) {
  const ranked = children
    .map((child) => ({ ...child, base: normalizeUrlSegment(child.name), clean: null }))
    .filter((child) => child.base !== null)
    .sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      const aLossless = a.base === a.name;
      const bLossless = b.base === b.name;
      if (aLossless !== bLossless) return aLossless ? -1 : 1;
      return compareCodepoints(a.name, b.name);
    });
  const claimed = new Set(parent === "" ? RESERVED_CONSOLE_ROOT_SEGMENTS : []);
  for (const child of ranked) {
    let clean = child.base;
    for (let n = 2; claimed.has(clean); n += 1) clean = suffixed(child.base, n, child.isFolder);
    claimed.add(clean);
    child.clean = clean;
  }
  return ranked;
}

/**
 * Build the two-way map between a workspace's stored note and folder paths and
 * their clean URL paths (SUPA-233).
 *
 * `normalizeNotePath` alone is lossy: "Notes/A B.md", "notes/a-b.md" and
 * "Notes/a&b.md" all normalize to "notes/a-b.md", and nothing can turn the
 * clean form back into the stored one. This index gives every stored path
 * exactly one clean path and resolves each clean path back to exactly one
 * stored path, folder by folder:
 *
 *   - Folders before notes: a folder owns its plain clean name, a clashing note
 *     takes a suffix (the brief's note/folder clash rule).
 *   - A name that is already clean keeps it, so a lossless path never moves;
 *     the rest follow in code-point order of their stored names, so the same
 *     tree always gives the same answer.
 *   - A later claimant takes the first free `-2`, `-3`, ... (before the file
 *     extension for a note: `a-b-2.md`).
 *   - At the workspace root, app segments (`settings`) are never handed out.
 *
 * `entries` is any iterable of stored note paths (strings) or
 * `{ path, kind: "file" | "folder" }`. Every ancestor of a note counts as a
 * folder. A name with no clean form (nothing URL-safe left) is left out and
 * keeps its legacy address.
 */
function buildCleanPathIndex(entries) {
  const folders = new Set();
  const notes = new Set();
  for (const entry of entries ?? []) {
    const path = typeof entry === "string" ? entry : entry?.path;
    const kind = typeof entry === "string" ? "file" : entry?.kind;
    if (typeof path !== "string") continue;
    const trimmed = trimSlashes(path);
    if (trimmed === "") continue;
    if (kind === "folder") folders.add(trimmed);
    else notes.add(trimmed);
    const parts = trimmed.split("/");
    for (let i = 1; i < parts.length; i += 1) folders.add(parts.slice(0, i).join("/"));
  }
  // A path listed as a note and implied as a folder is a folder.
  for (const folder of folders) notes.delete(folder);

  const childrenOf = new Map();
  const addChild = (path, isFolder) => {
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? "" : path.slice(0, slash);
    const name = slash < 0 ? path : path.slice(slash + 1);
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent).push({ path, name, isFolder });
  };
  for (const folder of folders) addChild(folder, true);
  for (const note of notes) addChild(note, false);

  const toClean = new Map();
  const toStored = new Map();
  const cleanFolder = new Map([["", ""]]);
  const queue = [""];
  while (queue.length > 0) {
    const parent = queue.shift();
    const parentClean = cleanFolder.get(parent);
    const ranked = rankCleanChildren(parent, childrenOf.get(parent) ?? []);
    for (const child of ranked) {
      const full = parentClean === "" ? child.clean : `${parentClean}/${child.clean}`;
      toClean.set(child.path, full);
      toStored.set(full, child.path);
      if (child.isFolder) {
        cleanFolder.set(child.path, full);
        queue.push(child.path);
      }
    }
  }
  return { toClean, toStored };
}

/**
 * The clean URL path for a stored note or folder path, or `null` when there is
 * none that is certain to come back to the same item.
 *
 * With an index: its answer. For a path the index does not know: the path
 * itself if it is already clean, else `null`, so a caller keeps a legacy link
 * rather than handing out a clean one that could open another note.
 */
function cleanNotePathFor(index, storedPath) {
  if (typeof storedPath !== "string") return null;
  const trimmed = trimSlashes(storedPath);
  if (trimmed === "") return null;
  const known = index?.toClean?.get(trimmed);
  if (known !== undefined) return known;
  if (!isLosslessNotePath(trimmed)) return null;
  // Lossless but unknown: still refuse a clean path the index gave to another item.
  if (index?.toStored?.has(trimmed)) return null;
  if (RESERVED_CONSOLE_ROOT_SEGMENTS.has(trimmed.split("/")[0])) return null;
  return trimmed;
}

/**
 * The stored note or folder path a requested console path names, or `null`.
 *
 * Accepts a clean path (`notes/a-b-2.md`) or a stored path given literally
 * (`Notes/A B.md`: an old `?note=` value, a gateway link or a hand-typed
 * address). The clean map is asked first because every link the app hands out
 * is clean.
 */
function resolveCleanNotePath(index, requested) {
  if (typeof requested !== "string") return null;
  const trimmed = trimSlashes(requested);
  if (trimmed === "") return null;
  const stored = index?.toStored?.get(trimmed);
  if (stored !== undefined) return stored;
  if (index?.toClean?.has(trimmed)) return trimmed;
  return null;
}

/**
 * The console path a link may name for a stored note when no tree index is at
 * hand (the gateway, the edge Worker): the stored path verbatim when it needs
 * no percent-encoding (lowercase-clean paths are already canonical; any other
 * the app resolves literally and then moves the address to its clean form),
 * else `null`, so the caller keeps the legacy link rather than guess.
 */
function consolePathWithoutIndex(workspace, storedPath, anchor = null) {
  const slug = normalizeWorkspaceSlug(workspace);
  if (slug === null || typeof storedPath !== "string") return null;
  const trimmed = trimSlashes(storedPath);
  if (trimmed === "") return `/console/${slug}`;
  if (!isUrlSafeStoredPath(trimmed)) return null;
  if (RESERVED_CONSOLE_ROOT_SEGMENTS.has(trimmed.split("/")[0].toLowerCase())) return null;
  const suffix = typeof anchor === "string" && /^[a-z0-9_-]+$/i.test(anchor) ? `#${anchor}` : "";
  return `/console/${slug}/${trimmed}${suffix}`;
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
  RESERVED_CONSOLE_ROOT_SEGMENTS,
  isLosslessNotePath,
  isUrlSafeStoredPath,
  buildCleanPathIndex,
  rankCleanChildren,
  cleanNotePathFor,
  resolveCleanNotePath,
  consolePathWithoutIndex,
};
