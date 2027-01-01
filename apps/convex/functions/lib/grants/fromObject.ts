/**
 * An outsider's grant: a note or folder whose own list names an account that is not in the workspace. The workspace's
 * object holds the lists and judges every granted read, save and listing (`lib/shares/grantedRead.ts`) itself
 * (`ws.grants.view`, `apps/mcp/src/workspaceStore/grantView.js`;
 * `docs/decisions/storage-and-credentials/privacy-from-the-object.md`), so a grant the owner took back is refused at once.
 *
 * - `served: false` (it does not hold the access set, or the reader blocked somebody and the held set does not name
 *   each grant's writer) refuses.
 * - An object that cannot be reached throws (`ObjectUnreachable`): the read fails, as an outage does, and opens
 *   nothing. It is not told apart from a revoked grant.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { normalizePath } from "../fileOps";
import { objectDoor } from "../rowWatch/objectDoor";

/** The object's grant view refuses a locator outside these at its door (`grantView.js` `checkFields`). */
const NOTE_ID = /^[a-z0-9_-]{1,64}$/;
const MAX_PATH = 4096;

/** A grant, and, for a folder asked with `list`, the entry paths it lets the reader see. */
export interface ResolvedGrant {
  path: string;
  kind: "file" | "folder";
  names: string[];
  canEdit: boolean;
  /** The children a folder asked with `list` opens; empty for anything else. */
  visible: Set<string>;
}

/** The object's answer (`grantViewAnswer`). */
type ObjectAnswer =
  | { served: false }
  | {
      served: true;
      view: null | { path: string; kind: string; names: string[]; mayEdit: boolean; entries?: { path: string }[] };
    };

type Locator = { workspaceId: Id<"workspaces">; noteId?: string; path?: string };

/** The locator as the object takes it, or null where it could name nothing. */
function objectLocator(locator: Locator): { noteId: string } | { path: string } | null {
  if ((locator.noteId === undefined) === (locator.path === undefined)) return null;
  if (locator.noteId !== undefined) return NOTE_ID.test(locator.noteId) ? { noteId: locator.noteId } : null;
  const path = normalizePath(locator.path as string);
  return path === null || path === "" || path.length > MAX_PATH || path.includes("\0") ? null : { path };
}

/**
 * The grant `userId` holds on what `locator` names, or `null` for every refusal alike. `list` asks the object for a
 * folder's visible children too.
 */
export async function resolveGrant(
  ctx: ActionCtx,
  userId: Id<"users">,
  locator: Locator,
  { list = false }: { list?: boolean } = {},
): Promise<ResolvedGrant | null> {
  const reader = await ctx.runQuery(internal.functions.grantReader.readerOf, { grantee: { kind: "user", id: userId }, workspaceId: locator.workspaceId });
  // No object is opened (and so made) for a workspace that isn't there, and the reserved reviewer reaches nothing through a grant (`reviewerAccount.ts`).
  if (reader === null || !reader.workspace || reader.reviewer) return null;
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
  if (!answer.served) return null;
  const view = answer.view;
  if (view === null || (view.kind !== "file" && view.kind !== "folder")) return null;
  const visible = new Set(list && view.kind === "folder" ? (view.entries ?? []).map((entry) => entry.path) : []);
  return { path: view.path, kind: view.kind, names: [...view.names], canEdit: view.kind === "file" && view.mayEdit === true, visible };
}
