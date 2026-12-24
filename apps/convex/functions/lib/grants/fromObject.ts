/**
 * Whose rows judge an outsider's grant (SUPA-93 step 2, `docs/decisions/storage-and-credentials/
 * privacy-from-the-object.md`, the 2026-12-24 entry): for a workspace on its object with `shares.grants-from-object`
 * on for it, the granted read, save and listing (`lib/shares/grantedRead.ts`) ask the workspace object
 * (`ws.grants.view`, `apps/mcp/src/workspaceStore/grantView.js`) instead of Convex's copy (`authorizeGrant`,
 * `./outsider.ts`). A grant the owner took back in the object is then refused at once, whatever the copy still says.
 *
 * Nothing about who may see what changes: the object renders the same guest rules from the same rows and applies the
 * same block rule (parity run 51500817774: 98 workspaces, 109 pairs, 0 differ). Only the source moves.
 *
 * - Off, or a workspace not on its object: Convex's `authorizeGrant`, as before.
 * - On: the object's answer. `served: false` (it does not hold the access set yet, a narrowing is still landing, or
 *   the reader blocked somebody and the held set does not name each grant's writer) asks Convex, as before.
 * - The tree copy stopped (`copyStale`): the object's answer whatever the flag, and `served: false` refuses, because
 *   the copy is then the stale side. Convex's rows are never read for that workspace.
 * - An object that cannot be reached throws (`ObjectUnreachable`): the read fails, as an outage does, and opens
 *   nothing. It is not told apart from a revoked grant, nor answered from the copy.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { normalizePath } from "../fileOps";
import { flagOnForEveryMember } from "../featureFlags";
import { objectHomeNow } from "../nodes/listing";
import { copyStale } from "../nodes/treeCopyStop";
import { objectDoor, ObjectUnreachable } from "../rowWatch/objectDoor";

export const GRANTS_FROM_OBJECT_FLAG = "shares.grants-from-object";
/** The most members a workspace may have and still be switched by a `people` (staff) row. */
const GRANTS_FROM_OBJECT_MAX_MEMBERS = 25;

/** The object's grant view refuses a locator outside these at its door (`grantView.js` `checkFields`). */
const NOTE_ID = /^[a-z0-9-]{1,64}$/;
const MAX_PATH = 4096;

/** Who judges this workspace's grants: Convex's copy, the object (Convex when it declines), or the object alone. */
export type GrantJudge = "convex" | "object" | "object-only";

export async function grantJudgeOf(ctx: Pick<QueryCtx, "db">, workspaceId: Id<"workspaces">): Promise<GrantJudge> {
  if (!(await objectHomeNow(ctx.db, workspaceId))) return "convex";
  if (await copyStale(ctx, workspaceId)) return "object-only";
  const on = await flagOnForEveryMember(ctx, workspaceId, GRANTS_FROM_OBJECT_FLAG, {
    maxMembers: GRANTS_FROM_OBJECT_MAX_MEMBERS,
    everyoneUnbounded: true,
  });
  return on ? "object" : "convex";
}

/** A grant as `authorizeGrant` answers it, and, for a folder listed by the object, the entry paths it lets the reader see. */
export interface ResolvedGrant {
  path: string;
  kind: "file" | "folder";
  names: string[];
  canEdit: boolean;
  /** Set only when the object judged a folder asked with `list`: the children it opens. `null`: judge them in Convex. */
  visible: Set<string> | null;
}

/** The object's answer (`grantViewAnswer`). */
type ObjectAnswer =
  | { served: false }
  | {
      served: true;
      view: null | { path: string; kind: string; names: string[]; mayEdit: boolean; entries?: { path: string }[] };
    };

type Locator = { workspaceId: Id<"workspaces">; noteId?: string; path?: string };

/** The locator as the object takes it, or null where it could name nothing (Convex's `liveNodeFor` refuses the same). */
function objectLocator(locator: Locator): { noteId: string } | { path: string } | null {
  if ((locator.noteId === undefined) === (locator.path === undefined)) return null;
  if (locator.noteId !== undefined) return NOTE_ID.test(locator.noteId) ? { noteId: locator.noteId } : null;
  const path = normalizePath(locator.path as string);
  return path === null || path === "" || path.length > MAX_PATH || path.includes("\0") ? null : { path };
}

/**
 * The grant `userId` holds on what `locator` names, or `null` for every refusal alike. `list` asks the object for a
 * folder's visible children too (only where it judges).
 */
export async function resolveGrant(
  ctx: ActionCtx,
  userId: Id<"users">,
  locator: Locator,
  { list = false }: { list?: boolean } = {},
): Promise<ResolvedGrant | null> {
  const fromConvex = async (): Promise<ResolvedGrant | null> => {
    const grant = await ctx.runQuery(internal.functions.shares.authorizeGrantRead, {
      userId,
      workspaceId: locator.workspaceId,
      ...(locator.noteId === undefined ? {} : { noteId: locator.noteId }),
      ...(locator.path === undefined ? {} : { path: locator.path }),
    });
    return grant === null ? null : { ...grant, visible: null };
  };

  const reader = await ctx.runQuery(internal.functions.grantReader.readerOf, {
    grantee: { kind: "user", id: userId },
    workspaceId: locator.workspaceId,
    judge: true,
  });
  const judge: GrantJudge = reader !== null && "judge" in reader && reader.judge !== undefined ? reader.judge : "convex";
  if (reader === null || judge === "convex") return await fromConvex();
  // The reserved reviewer reaches nothing through a grant (`reviewerAccount.ts`), on either side.
  if (reader.reviewer) return null;
  const where = objectLocator(locator);
  if (where === null) return null;

  const call = objectDoor(ctx, locator.workspaceId, { caller: "grants.fromObject" });
  const answer = await call<ObjectAnswer>("ws.grants.view", {
    userId,
    emails: reader.emails,
    ...(reader.blocked.length > 0 ? { blocked: reader.blocked } : {}),
    ...where,
    ...(list ? { list: true } : {}),
  });
  if (!answer.served) return judge === "object-only" ? null : await fromConvex();
  const view = answer.view;
  if (view === null || (view.kind !== "file" && view.kind !== "folder")) return null;
  const visible = list && view.kind === "folder" ? new Set((view.entries ?? []).map((entry) => entry.path)) : null;
  return { path: view.path, kind: view.kind, names: [...view.names], canEdit: view.kind === "file" && view.mayEdit === true, visible };
}

/**
 * Of the grants Convex's copy lists for `userId` in one workspace (Shared with me, `grantedItemsFor`), the note ids the
 * judge keeps. `null`: Convex judges this workspace's grants (the flag off, not on its object, or the reader unknown),
 * so its own list stands as it is.
 *
 * Each grant is asked of the object by its note id (`ws.grants.view`), as the granted read asks it, so the list never
 * shows a grant the read would refuse. Only narrows: a note id not given is never kept.
 * - `view: null`: dropped (the owner took it back in the object, or it is held back there).
 * - `served: false`: kept where Convex still judges behind the object (`object`), dropped once the copy has stopped.
 * - An object that cannot be reached: every grant in that workspace is dropped for this answer, never read from the
 *   copy. The list asks again on its next change.
 */
export async function grantsTheObjectKeeps(
  ctx: ActionCtx,
  userId: Id<"users">,
  workspaceId: Id<"workspaces">,
  noteIds: readonly string[],
): Promise<Set<string> | null> {
  const reader = await ctx.runQuery(internal.functions.grantReader.readerOf, {
    grantee: { kind: "user", id: userId },
    workspaceId,
    judge: true,
  });
  const judge: GrantJudge = reader !== null && "judge" in reader && reader.judge !== undefined ? reader.judge : "convex";
  if (reader === null || judge === "convex") return null;
  const kept = new Set<string>();
  if (reader.reviewer) return kept;

  const call = objectDoor(ctx, workspaceId, { caller: "grants.fromObject.list" });
  const asked = [...new Set(noteIds)].filter((noteId) => NOTE_ID.test(noteId));
  try {
    const answers = await Promise.all(
      asked.map((noteId) =>
        call<ObjectAnswer>("ws.grants.view", {
          userId,
          emails: reader.emails,
          ...(reader.blocked.length > 0 ? { blocked: reader.blocked } : {}),
          noteId,
        }),
      ),
    );
    answers.forEach((answer, index) => {
      if (!answer.served ? judge === "object" : answer.view !== null) kept.add(asked[index]);
    });
  } catch (error) {
    if (error instanceof ObjectUnreachable) return new Set();
    throw error;
  }
  return kept;
}
