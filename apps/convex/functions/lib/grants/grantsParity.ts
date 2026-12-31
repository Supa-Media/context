/**
 * The grants half of the access dry run (`functions/workspaceObjectAccessParity.ts` with `grants: true`; SUPA-93 step
 * 2, `docs/decisions/storage-and-credentials/privacy-from-the-object.md`, the 2026-12-24 entry, point 6). For every
 * outsider grant in an object-home workspace, Convex's guest view (`authorizeGrant`: the names after the block rule,
 * the guest rules, the live node) is compared with the object's (`ws.grants.view`, `apps/mcp/src/workspaceStore/
 * grantView.js`) for the same person and the same row. Nothing is written anywhere.
 *
 * A workspace whose copy has stopped (`copyStale`, read through the existing copy-stale probe `jobPaths.carry` with no
 * paths) is `skipped:copy-stale`: Convex's guest view refuses on purpose from the stale copy, so comparing it against
 * the object would count a false `object-only` difference.
 *
 * Counts only: the report names no path, no name, no address and no account. The workflow's log is public.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { objectDoor } from "../rowWatch/objectDoor";
import type { ObjectAccessSet } from "../nodes/accessSet";

/** The most (person, row) pairs one workspace is checked for; past it the workspace is counted skipped, never cut short quietly. */
export const MAX_GRANT_CHECKS = 300;

/** Convex's answer for one pair (`authorizeGrant`). */
export type ConvexGrant = { path: string; kind: "file" | "folder"; names: string[]; canEdit: boolean } | null;
/** The object's answer for one pair (`grantViewAnswer`). */
export type ObjectGrant =
  | { served: false }
  | { served: true; view: null | { path: string; kind: string; noteId?: string | null; names: string[]; mayEdit: boolean } };

/**
 * One pair compared, in one word: `equal`, `skipped` (the object says it is not its to judge), or a difference:
 * `convex-only` (Convex opens it, the object does not), `object-only`, or `path`, `kind`, `names`, `edit` where both
 * open it and that part differs (the first that does, in that order).
 */
export type PairWord = "equal" | "skipped" | "convex-only" | "object-only" | "path" | "kind" | "names" | "edit";

export function comparePair(convex: ConvexGrant, object: ObjectGrant): PairWord {
  if (!object.served) return "skipped";
  const view = object.view;
  if (convex === null && view === null) return "equal";
  if (view === null) return "convex-only";
  if (convex === null) return "object-only";
  if (convex.path !== view.path) return "path";
  if (convex.kind !== view.kind) return "kind";
  const a = [...convex.names].sort();
  const b = [...view.names].sort();
  if (a.length !== b.length || a.some((name, i) => name !== b[i])) return "names";
  // `mayEdit` is only ever true for a note; `canEdit` likewise (`guestCanEdit`).
  if (convex.canEdit !== view.mayEdit) return "edit";
  return "equal";
}

export type GrantCounts = Record<PairWord, number> & {
  /** Grantees no single account answers to (an address nobody holds, or two do): they reach nothing on either side. */
  nobody: number;
  /** Of the equal pairs, those both sides open (the rest both refuse): equal by refusing alone proves less. */
  open: number;
  /** Pairs whose person is the reserved reviewer: refused by the gateway before the object is asked, so Convex alone. */
  reviewer: number;
};

const emptyCounts = (): GrantCounts => ({ equal: 0, skipped: 0, "convex-only": 0, "object-only": 0, path: 0, kind: 0, names: 0, edit: 0, nobody: 0, reviewer: 0, open: 0 });

const DIFFERS: PairWord[] = ["convex-only", "object-only", "path", "kind", "names", "edit"];

/**
 * The workspace's grants in one word, as the report prints it: `none` (no outsider grant), `equal <pairs> open:<n>`,
 * `differs <word>:<n> …`, or `skipped:<why>` (`not-served:<n>` when the object declined some pairs, `too-many`, or
 * `copy-stale` when Convex's copy has stopped and is not the authority).
 * Differences win over skips: a workspace with both is counted as differing.
 */
export function grantsWord(counts: GrantCounts, tooMany = false): string {
  if (tooMany) return "skipped:too-many";
  const differ = DIFFERS.filter((word) => counts[word] > 0);
  if (differ.length > 0) return `differs ${differ.map((word) => `${word}:${counts[word]}`).join(" ")}`;
  if (counts.skipped > 0) return `skipped:not-served:${counts.skipped}`;
  const pairs = counts.equal + counts.reviewer;
  return pairs === 0 ? "none" : `equal ${pairs} open:${counts.open}`;
}

/** Every `user` and `email` grantee in the set, with the row tokens (note ids) each is named on. */
export function granteesOf(access: Pick<ObjectAccessSet, "rows">): Map<string, { kind: "user" | "email"; id: string; tokens: Set<string> }> {
  const out = new Map<string, { kind: "user" | "email"; id: string; tokens: Set<string> }>();
  for (const row of access.rows) {
    for (const grantee of row.grantees) {
      if (grantee.kind !== "user" && grantee.kind !== "email") continue;
      const key = `${grantee.kind}:${grantee.id}`;
      const entry = out.get(key) ?? { kind: grantee.kind, id: grantee.id, tokens: new Set<string>() };
      entry.tokens.add(row.token);
      out.set(key, entry);
    }
  }
  return out;
}

/**
 * Compare every outsider grant in one object-home workspace. Throws when the object cannot be reached or refuses; the
 * caller records the error's name. A person named on a row both by account and by address is asked once per row.
 */
export async function compareGrants(ctx: ActionCtx, workspaceId: Id<"workspaces">, access: Pick<ObjectAccessSet, "rows">): Promise<string> {
  // Convex's guest view refuses a stale copy on purpose (`authorizeGrant`): skip rather than report the object's
  // valid grants as `object-only` differences. `jobPaths.carry` with no paths is the existing copy-stale probe
  // (`arrangeInObject.ts`, `builtInFolders.ts`): it answers `{stopped: true}` while the copy is stale.
  if (!Array.isArray(await ctx.runQuery(internal.functions.jobPaths.carry, { workspaceId, paths: [] }))) return "skipped:copy-stale";
  const counts = emptyCounts();
  const grantees = granteesOf(access);
  const pairs = new Map<Id<"users">, { reader: { emails: string[]; blocked: string[]; reviewer: boolean }; tokens: Set<string> }>();
  for (const grantee of grantees.values()) {
    const reader = await ctx.runQuery(internal.functions.grantReader.readerOf, { grantee: { kind: grantee.kind, id: grantee.id }, workspaceId });
    if (reader === null) {
      counts.nobody += 1;
      continue;
    }
    const entry = pairs.get(reader.userId) ?? { reader: { emails: reader.emails, blocked: reader.blocked, reviewer: reader.reviewer }, tokens: new Set<string>() };
    for (const token of grantee.tokens) entry.tokens.add(token);
    pairs.set(reader.userId, entry);
  }
  let total = 0;
  for (const { tokens } of pairs.values()) total += tokens.size;
  if (total > MAX_GRANT_CHECKS) return grantsWord(counts, true);

  const call = objectDoor(ctx, workspaceId);
  for (const [userId, { reader, tokens }] of pairs) {
    for (const noteId of tokens) {
      const convex: ConvexGrant = await ctx.runQuery(internal.functions.shares.authorizeGrantRead, { userId, workspaceId, noteId });
      if (reader.reviewer) {
        // The reserved reviewer is refused before the object is asked (`fromObject.ts`): Convex must refuse too.
        counts[convex === null ? "reviewer" : "convex-only"] += 1;
        continue;
      }
      const object = await call<ObjectGrant>("ws.grants.view", {
        userId,
        emails: reader.emails,
        ...(reader.blocked.length > 0 ? { blocked: reader.blocked } : {}),
        noteId,
      });
      const word = comparePair(convex, object);
      counts[word] += 1;
      if (word === "equal" && convex !== null) counts.open += 1;
    }
  }
  return grantsWord(counts);
}
