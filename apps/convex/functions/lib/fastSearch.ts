/**
 * Which workspaces still have an old search database (D1), and whether the gateway may be told about it.
 *
 * Nothing fills or searches these databases any more. One may still hold older replay lines and an old index of a Mac's
 * texts, so the gateway is told where it is until both are gone.
 */

import type { Doc } from "../../_generated/dataModel";

/** The current generation. A row without it is legacy and fails closed. */
export const FAST_SEARCH_GENERATION = "premium-v1" as const;

/** May this context have the fast index? Every known kind of workspace may. */
export function fastSearchEntitled(workspace: Doc<"workspaces">): boolean {
  return workspace.kind === "personal" || workspace.kind === "shared";
}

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

/** Both halves. The only function anything outside this module should ask. */
export function fastSearchActive(
  workspace: Doc<"workspaces">,
  binding: Doc<"searchIndexes"> | null,
): boolean {
  return fastSearchEntitled(workspace) && fastSearchOptedIn(binding);
}

/**
 * Whether the gateway is told about this workspace's database. `null` is every reason not to (never turned on, turned
 * off, still being made, failed, no database id), and the caller cannot tell them apart: the answer decides whether a
 * D1 credential leaves this deployment.
 */
export type SearchProjectionState = "backfilling" | "ready";

export function searchProjectionState(
  workspace: Doc<"workspaces">,
  binding: Doc<"searchIndexes"> | null,
): SearchProjectionState | null {
  if (!fastSearchActive(workspace, binding)) return null;
  // `fastSearchActive` is true, so `binding` is non-null and `optedIn`.
  if (typeof binding!.databaseId !== "string" || binding!.databaseId.length === 0) {
    return null;
  }
  switch (binding!.status) {
    case "backfilling":
      return "backfilling";
    case "ready":
      return "ready";
    default:
      return null;
  }
}
