/**
 * Access asked for on a path that has no row yet, in rows mode (`setAccess`). A note saved private is written to the bucket after
 * its privacy is decided, so its row does not exist when the tier is asked for;
 * this keeps the ask until the row is born, and then gives the row that access
 * in the same mutation (`convexNodeTable.insert`).
 *
 * Fail closed while it waits: a private pending entry is rendered as a private
 * override (or folder rule) by `accessRowsOf`, so the path is closed to members
 * before its row exists. A team pending entry is not rendered: the path inherits,
 * which is the narrower answer where the folder is private.
 *
 * An entry is dropped unapplied after `PENDING_TTL_MS`. A note whose row is born
 * after that inherits, as a note with no row always has.
 */

import type { Doc } from "../../_generated/dataModel";
import type { AccessRow } from "../../functions/lib/nodes/rowAccess";

/** How long a pending access waits for its row before it is dropped. */
export const PENDING_TTL_MS = 60 * 60 * 1000;

export type PendingEntry = NonNullable<Doc<"nodeAccessState">["pending"]>[number];

/** The entries still waiting at `now`. */
export function livePending(entries: readonly PendingEntry[] | undefined, now: number): PendingEntry[] {
  return (entries ?? []).filter((entry) => entry.at >= now - PENDING_TTL_MS);
}

/**
 * The rows a reader judges by, with the private pending entries that have no row among them added as rows that
 * carry only their base. Team pending entries are left out (see the header).
 */
export function withPendingPrivate(rows: AccessRow[], pending: readonly PendingEntry[] | undefined, now: number): AccessRow[] {
  const held = new Set(rows.map((row) => row.path));
  const extra: AccessRow[] = [];
  for (const entry of livePending(pending, now)) {
    if (entry.base !== "private" || held.has(entry.path)) continue;
    extra.push({ path: entry.path, noteId: "", kind: entry.kind, base: "private", grantees: [] });
  }
  return extra.length === 0 ? rows : [...rows, ...extra];
}
