/**
 * Moves and trashes a file operation still asks for, made in the workspace's own object (SUPA-93): the app's and the
 * AI clients' own moves go to the gateway, so what is left here is a plugin's rename and delete, the undo of a new
 * folder, and taking notes out of a workspace once they are copied into another.
 *
 * The object judges the move for this caller and makes it in one transaction (`apps/mcp/src/workspaceStore/moveWrites.js`,
 * `treeWrites.js`), with the links, history, audit line and access that follow it. Nothing here moves a row.
 *
 * `attachObjectMoves` hangs the two calls on the store, non-enumerably as the barrier's other seams are, and only for
 * the operations that use them. A landing from another workspace gets `narrowArrivals` instead.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import type { Clearance } from "../clearance";
import { FileOpError, notFound } from "../fileOps/errors";
import type { ObjectMoves } from "../fileOps/moving";
import type { FileStore } from "../fileOps/store";
import { type WorkspaceObjectClient, consoleWorkspaceClient } from "../workspaceObjects/door";

const MOVING = new Set(["pluginRename", "pluginDelete", "removeNewFolder", "contextMoveDelete", "contextMoveFinish"]);

type Answer = { ok?: boolean; code?: string; to?: string; etag?: string; currentEtag?: string; said?: string; error?: string; answer?: { to?: string } };

const NOT_NOW = "This workspace could not finish that just now. Try again in a moment.";

/** The object's refusal as the console words it. `to`: the name asked for, which a taken one names. */
function refusalOf(answer: Answer, to?: string): Error {
  const said = answer.said;
  switch (answer.code) {
    case "NOT_FOUND":
    case "HIDDEN":
      return notFound();
    case "TAKEN":
    case "TWIN":
      return new FileOpError("DESTINATION_EXISTS", said ?? (to === undefined ? "Something already has that name." : `Something already exists at ${to}.`));
    case "CHANGED":
      return new FileOpError("CONFLICT", "That note changed somewhere else after this was asked for.", answer.currentEtag);
    case "MOVE_NOT_ALLOWED":
      return new FileOpError("MOVE_NOT_ALLOWED", said ?? "You would lose access to what you're moving, so it stays where it is.");
    case "MOVE_VIEW_ONLY":
      return new FileOpError("MOVE_VIEW_ONLY", said ?? "You can only view that folder, so nothing was moved.");
    case "OWN_FOLDER":
    case "ARCHIVE_STAYS":
    case "BUILT_IN_ARCHIVED":
    case "INVALID":
      return new FileOpError("PATH_INVALID", said ?? "That move is not possible.");
    default:
      // Not ready, or a code this side does not know: nothing moved, and it is not the caller's to put right.
      return new Error(NOT_NOW);
  }
}

/**
 * Ask once, and once more when no answer came back: the change may have landed with its answer lost, and then the
 * second ask finds nothing at the old name. `MIRROR_PENDING` is a change that landed.
 */
async function settled(ask: () => Promise<unknown>): Promise<{ answer: Answer; again: boolean }> {
  let again = false;
  for (;;) {
    try {
      const answer = (await ask()) as Answer;
      if (answer.code === "MIRROR_PENDING") return { answer: { ...answer.answer, ok: true }, again };
      return { answer, again };
    } catch (error) {
      if (again) throw error;
      again = true;
    }
  }
}

/** The two calls, over one workspace's object. Exported for its tests. */
export function objectMoves(client: Pick<WorkspaceObjectClient, "write">, userId: string): ObjectMoves {
  const caller = (clearance: Clearance) => ({ scope: clearance.scope, groups: [...clearance.names], userId });
  return {
    async trash({ path, clearance, expectedEtag, plannedFiles }) {
      const { answer, again } = await settled(() => client.write.trash({ path, ...(expectedEtag === undefined ? {} : { expectedEtag }), ...(plannedFiles === undefined ? {} : { plannedFiles }), ...caller(clearance) }));
      if (answer.ok !== true && !(again && answer.code === "NOT_FOUND")) throw refusalOf(answer);
      return { from: path, to: answer.to ?? path, paths: [path] };
    },
    async move({ from, to, clearance, expectedEtag }) {
      const { answer, again } = await settled(() => client.write.move({ from, to, ...(expectedEtag === undefined ? {} : { expectedEtag }), ...caller(clearance) }));
      if (answer.ok !== true && !(again && answer.code === "NOT_FOUND")) throw refusalOf(answer, to);
      return { from, to, paths: [to], ...(answer.etag === undefined ? {} : { etag: answer.etag }) };
    },
  };
}

export function attachObjectMoves(
  ctx: ActionCtx,
  args: { workspaceId: Id<"workspaces">; operation: { kind: string }; actorUserId?: string },
  store: FileStore,
): void {
  const { kind } = args.operation;
  if (!MOVING.has(kind) && kind !== "contextMoveImport") return;
  const client = consoleWorkspaceClient(ctx, args.workspaceId, { caller: `file:${kind}` });
  if (client === null) return;
  const attach = (name: string, value: unknown) => Object.defineProperty(store, name, { value, enumerable: false, configurable: true });
  if (kind === "contextMoveImport") return void attach("narrowArrivals", (paths: string[]) => keepPrivate(client, paths));
  // The object judges a move by who asks for it, and shows nothing to nobody: a caller that forgot is a fault here,
  // not a "not found" about somebody's note.
  if (args.actorUserId === undefined) throw new Error(`${kind} names nobody it is made for`);
  attach("objectMoves", objectMoves(client, args.actorUserId));
}

/**
 * Keeps notes about to land from another workspace private: each path is closed in the object before its note is
 * written there, and the note's row takes that when it is born (`writePending` in
 * `apps/mcp/src/workspaceStore/accessWrite.js`). A name already taken is left as it is, since the landing refuses it.
 * Fails closed: a note that cannot be kept private is not landed at all.
 */
async function keepPrivate(client: Pick<WorkspaceObjectClient, "write" | "rows">, paths: readonly string[]): Promise<void> {
  const held = (await client.rows.names({ paths: [...paths], canWrite: true })) as { served?: boolean; files?: string[]; folders?: string[] };
  if (held.served !== true) throw new Error(NOT_NOW);
  const taken = new Set([...(held.files ?? []), ...(held.folders ?? [])]);
  for (const path of paths) {
    if (taken.has(path)) continue;
    const answer = (await client.write.access({ path, kind: "file", base: "private", actor: { role: "owner" } })) as Answer;
    if (answer.ok !== true && answer.code !== "MIRROR_PENDING") {
      throw new FileOpError("PRIVACY_MANIFEST_BUSY", "The notes could not be kept private where they are going, so nothing was moved. Try again.");
    }
  }
}
