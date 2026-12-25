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
/**
 * Characters of sheet text kept at most, across workspaces. A parsed sheet holds about six bytes of heap per character
 * of its text, and everything kept here stays for the isolate's life, beside every request it serves. At the old 8M
 * cap a busy isolate carried about 45 MB of sheets before any call started, a third of its 128 MB, and ordinary
 * writes died with it (`projects/context-mcp-memory`, 2026-12-05). 1M keeps that under about 7 MB.
 */
export const SHEET_CACHE_CHARS = 1024 * 1024;
/** A sheet larger than this is read each time rather than crowd out the rest. */
export const LARGEST_KEPT = SHEET_CACHE_CHARS;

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

/**
 * The cache for one workspace's sheets: `get(path, etag)` is undefined for a miss; `set` keeps one; `has(path)` is
 * whether any version of it is kept, so a caller with none skips asking which version is stored.
 */
export function sheetCacheFor(workspaceId) {
  const keyOf = (path) => `${workspaceId}\u0000${path}`;
  return {
    has: (path) => kept.has(keyOf(path)),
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
