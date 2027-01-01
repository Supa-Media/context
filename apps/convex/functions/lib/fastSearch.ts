/**
 * Which workspaces still have an old search database (D1).
 *
 * Nothing fills, searches or reads these databases any more: each is a copy of notes, and of a Mac's texts, that is
 * only ever deleted.
 */

import type { Doc } from "../../_generated/dataModel";

/** The current generation. A row without it is legacy and fails closed. */
export const FAST_SEARCH_GENERATION = "premium-v1" as const;

/**
 * The old database's id while it may still exist, whatever its row's status: one being released keeps its texts until
 * Cloudflare has deleted it, and a delete that failed leaves it there. `null` for one from before they were ours.
 */
export function oldDatabaseOf(binding: Doc<"searchIndexes"> | null): string | null {
  if (binding === null || binding.generation !== FAST_SEARCH_GENERATION) return null;
  return binding.databaseId || null;
}
