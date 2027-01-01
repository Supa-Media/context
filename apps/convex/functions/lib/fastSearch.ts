/**
 * Which workspaces still have an old search database (D1).
 *
 * Nothing fills, searches or reads these databases any more: each is a copy of notes, and of a Mac's texts, that is
 * only ever deleted.
 */

import type { Doc } from "../../_generated/dataModel";

/** The current generation. A row without it is legacy and fails closed. */
export const FAST_SEARCH_GENERATION = "premium-v1" as const;

/** The stored half: is it on for this context? Absent means no. */
export function fastSearchOptedIn(
  binding: Doc<"searchIndexes"> | null,
): boolean {
  return (
    binding !== null &&
    binding.generation === FAST_SEARCH_GENERATION &&
    binding.optedIn === true
  );
}

/**
 * The old database's id while it is this workspace's, whatever its row's status: one that failed or never
 * finished still has what it took. `null` for a released one, and for one from before they were ours.
 */
export function oldDatabaseOf(binding: Doc<"searchIndexes"> | null): string | null {
  if (!fastSearchOptedIn(binding) || binding!.status === "releasing" || binding!.status === "off") return null;
  return binding!.databaseId || null;
}
