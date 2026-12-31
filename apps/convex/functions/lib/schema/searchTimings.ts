import { defineTable } from "convex/server";
import { v } from "convex/values";

/** Where a search was asked from. */
export const searchSurfaceValidator = v.union(
  /** What a person waited for in the app, measured on their device. */
  v.literal("screen"),
  /** The app's palette, measured in the control plane. */
  v.literal("app"),
  /** The search page across every workspace, one row per workspace asked. */
  v.literal("page"),
  /** An AI client's `search_notes` or `search`, measured in the gateway. */
  v.literal("ai"),
);

/** Which index answered, or that nothing did. */
export const searchAnsweredByValidator = v.union(
  v.literal("fast"),
  v.literal("index"),
  v.literal("scan"),
  v.literal("none"),
  v.literal("failed"),
);

/**
 * What a miss did to the index before it answered, for the console's and the
 * gateway's index searches: `none` (no miss, or no refresh asked for), `listed`
 * (the bucket was listed, the index did not change and the miss stood),
 * `rechecked` (the listing changed the index, the re-ask found no hit and the
 * miss stood), `found` (the re-ask turned up the hit), `failed` (the listing
 * could not run, and the first answer stood).
 */
export const searchRefreshValidator = v.union(
  v.literal("none"),
  v.literal("listed"),
  v.literal("rechecked"),
  v.literal("found"),
  v.literal("failed"),
);

/**
 * What a refresh's listing did, as counts, on the rows where it ran: the
 * documents it moved and removed, the notes still pending after it, whether
 * the listing was cut short, and how much it read: `pages` store list calls and
 * the `objects` those pages returned. `pages` and `objects` are optional because
 * rows written before they existed have neither.
 */
export const searchRefreshWorkValidator = v.object({
  touched: v.number(),
  removed: v.number(),
  pending: v.number(),
  truncated: v.boolean(),
  pages: v.optional(v.number()),
  objects: v.optional(v.number()),
});

/**
 * Who searched, for the search quality log: set on the one quality row per
 * search (the app's `screen` row, or a legacy AI client's or Tex gateway row).
 * Rows without it are timing-only and never counted as quality.
 */
export const searchWhoValidator = v.union(v.literal("app"), v.literal("ai"), v.literal("tex"));

/**
 * One row per search: how long it took and which index answered, so search
 * speed can be watched rather than guessed at (asked for by the owner,
 * 2026-10-07: "make sure that we are able to track the average search
 * latency").
 *
 * Since 2026-12-31 (SUPA-93) the current gateway writes no rows here: its
 * search timing goes to Analytics Engine (`observability/callCounts.js`).
 * The table stays for legacy rows, older app builds and the temporary routes.
 *
 * METADATA ONLY. Never the query, a path, a title, a snippet or a count of
 * what the workspace holds: a search is the clearest record there is of what
 * somebody is looking for in their own notes, and that is theirs. Kept
 * `SEARCH_TIMING_RETENTION_MS` (`functions/searchTimings.ts`).
 */
export const searchTimingTables = {
  searchTimings: defineTable({
    workspaceId: v.id("workspaces"),
    surface: searchSurfaceValidator,
    /** Absent on `screen` rows: the device does not know which index answered. */
    answeredBy: v.optional(searchAnsweredByValidator),
    /** Whether anything came back, so a slow miss can be told from a slow hit. */
    found: v.boolean(),
    /** Index searches only: what the miss refresh did (`searchRefreshValidator`). Absent elsewhere. */
    refresh: v.optional(searchRefreshValidator),
    /** Index searches whose refresh listed: the listing's counts (`searchRefreshWorkValidator`). */
    refreshWork: v.optional(searchRefreshWorkValidator),
    ms: v.number(),
    at: v.number(),
    /**
     * Quality rows only, and only as the gateway sent them: an HMAC-SHA-256
     * (16 lowercase hex) of the searcher's grant or user id, under a key
     * Convex never holds (`apps/mcp/src/search/quality.js`). Links a search to
     * the same searcher's next gateway search, in any workspace. Cleared with
     * `hits` by the pairing sweep once `pairUntil` passes.
     */
    who: v.optional(searchWhoValidator),
    actor: v.optional(v.string()),
    /**
     * Gateway quality rows only: the results in order, each an HMAC-SHA-256
     * (16 lowercase hex) of the address the caller reads the note by (the plain
     * path, or `@name/path` for another workspace's). Cleared with `actor` by
     * the pairing sweep once `pairUntil` passes.
     */
    hits: v.optional(v.array(v.string())),
    /**
     * Set when `actor` or `hits` is stored: `at` plus `SEARCH_PAIR_RETENTION_MS`
     * (15 minutes). Nothing pairs a search with an open or a re-search after
     * it, and the sweep clears `actor`, `hits` and this field together. Absent
     * on a row that never held pairing data, and on every app row (the app
     * pairs by row id, on the device; `reportOpen` and `reportAgain`).
     */
    pairUntil: v.optional(v.number()),
    /** 1-based position of the first result opened. */
    opened: v.optional(v.number()),
    /** The same searcher searched this workspace again within 60 s with nothing opened. */
    again: v.optional(v.boolean()),
  })
    .index("by_at", ["at"])
    .index("by_surface_at", ["surface", "at"])
    .index("by_workspace_at", ["workspaceId", "at"])
    .index("by_workspace_surface_at", ["workspaceId", "surface", "at"])
    .index("by_actor_at", ["actor", "at"])
    .index("by_pairUntil", ["pairUntil"]),
};
