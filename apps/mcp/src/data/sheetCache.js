/**
 * Parsed sheets kept in this isolate's memory between requests, so the Areas page's readings (`live/metricsRoute.js`)
 * parse a large synced sheet once per change rather than once per page load (Dev, 2026-12-01: the Areas page loads
 * "super slow"; Architect, 2026-12-01: "key the cache only on the feeding sheets' etags plus the caller's visibility,
 * with no time-based cache").
 *
 * A sheet is kept under its workspace, its path and the etag it was stored at: a changed sheet has a new etag and is
 * read again, and nothing here expires by time. The cache never decides who may read a sheet: a caller asks it only
 * after its own `canSee` passed for that path (`orient/areaMetrics.js` `sheetAt`), so what one reader may see is
 * never served to another who may not. Nothing here is written anywhere.
 */

/** Sheets kept at most, across workspaces. */
export const SHEET_CACHE_ENTRIES = 24;
/** Characters of sheet text kept at most, across workspaces: an isolate has 128 MB, and a parsed sheet is a few times its text. */
export const SHEET_CACHE_CHARS = 8 * 1024 * 1024;
/** A sheet larger than this is read each time rather than crowd out the rest. */
const LARGEST_KEPT = 4 * 1024 * 1024;

const kept = new Map();
let chars = 0;

/** Forgets every sheet (tests). */
export function forgetSheets() {
  kept.clear();
  chars = 0;
}

/** How many sheets are kept now (tests). */
export function sheetsKept() {
  return kept.size;
}

/** The cache for one workspace's sheets: `get(path, etag)` is undefined for a miss; `set` keeps one. */
export function sheetCacheFor(workspaceId) {
  const keyOf = (path) => `${workspaceId}\u0000${path}`;
  return {
    get(path, etag) {
      const key = keyOf(path);
      const entry = kept.get(key);
      if (entry === undefined || entry.etag !== etag) return undefined;
      // The newest use last, so the oldest is dropped first.
      kept.delete(key);
      kept.set(key, entry);
      return entry.sheet;
    },
    set(path, etag, sheet, size) {
      const key = keyOf(path);
      const was = kept.get(key);
      if (was !== undefined) {
        chars -= was.size;
        kept.delete(key);
      }
      if (typeof workspaceId !== "string" || workspaceId === "" || !(size <= LARGEST_KEPT)) return;
      kept.set(key, { etag, sheet, size });
      chars += size;
      while (kept.size > SHEET_CACHE_ENTRIES || chars > SHEET_CACHE_CHARS) {
        const [oldest, entry] = kept.entries().next().value;
        kept.delete(oldest);
        chars -= entry.size;
      }
    },
  };
}
