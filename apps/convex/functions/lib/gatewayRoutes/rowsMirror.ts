/**
 * `POST /gateway/rows/mirror` — `{ workspaceId, changes: [{ seq, op, record, objectAt }] }` →
 * `{ applied: [], skipped: [{ seq, reason }] }`, behind the gateway's secret only (`gatewayRoute`).
 *
 * The caller is a workspace object that has just taken a change. The object holds the tree and access rows and Convex
 * keeps no copy, so every change answers `stopped`, the word the object keeps its own access changes by
 * (`apps/mcp/src/workspaceStore/mirrorOutbox.js`). What is written here is the audit trail, which stays in the control
 * plane (a trash, restore, move or visibility change a person asked for, and a removed account's grants), and what a
 * move leaves naming the old path (`functions/objectRowsMirror.ts`, `functions/objectAccessMirror.ts`). A change whose shape is refused is skipped as "bad change" and not retried. A
 * transient failure, or one that takes too long, stops the batch (`stopped: true`), and the caller sends the rest again. A body that is not a batch
 * is a 400.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { badRequest, json } from "../gatewayAuth";
import { markNestedSite } from "../websites/routeChangeAt";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The most changes one batch may carry. */
export const ROWS_MIRROR_MAX_CHANGES = 100;

/** How long a batch may run before the rest is left for the next: the gateway waits 10 s, and a batch it gave up on is sent whole again. */
const BATCH_MS = 6_000;

/** The word for a change the workspace object alone keeps. */
export const COPY_STOPPED = "stopped";

/** Errors a Convex argument check throws, as `runMutation` surfaces them (`Validator error: ...`). */
const VALIDATION_ERROR = /validator/i;

const OPS = new Set(["wrote", "tree", "adopt", "access", "accessPending", "dropGrantee", "narrowBases"]);

const fieldsOf = (value: unknown) => (value !== null && typeof value === "object" ? value : {}) as Record<string, unknown>;

/** A change under a site's folder nested somewhere else. Never fails the change, which is recorded: the sweep looks again. */
async function markNested(ctx: ActionCtx, workspaceId: Id<"workspaces">, paths: unknown[], gone = false): Promise<void> {
  await markNestedSite(ctx, { workspaceId, paths: paths.filter((path): path is string => typeof path === "string"), unsafe: true, gone }).catch(() => {});
}

/** What the control plane writes for one change: nothing, for most. */
async function record(ctx: ActionCtx, workspaceId: Id<"workspaces">, op: unknown, change: Record<string, unknown>): Promise<void> {
  if (op === "dropGrantee") {
    const { id, actorUserId, dropped } = change;
    await ctx.runMutation(internal.functions.objectAccessMirror.dropGrantee, { workspaceId, id, actorUserId, ...(dropped === undefined ? {} : { dropped }) } as never);
    return;
  }
  if (op === "access") {
    if (change.audit === undefined) return;
    const { added, removed, rowId: nodeId } = change;
    const lists = fieldsOf(change.audit).action === "access.list" ? { added, removed, nodeId } : {};
    const nested = await ctx.runMutation(internal.functions.objectAccessMirror.access, { workspaceId, path: change.path, change: change.audit, ...lists } as never);
    if (nested) await markNested(ctx, workspaceId, [change.path]);
  } else if (op === "tree") {
    const moves = (Array.isArray(change.moves) ? change.moves : []).map(fieldsOf);
    // Nothing moved: nothing to say.
    if (moves.length === 0) return;
    const nested = await ctx.runMutation(internal.functions.objectRowsMirror.tree, {
      workspaceId,
      moves: moves.map(({ kind, from, to }) => ({ kind, from, to })),
      trash: change.trash === true,
      at: Date.now(),
      ...(change.audit === undefined ? {} : { asked: change.audit }),
    } as never);
    if (nested) await markNested(ctx, workspaceId, moves.flatMap(({ from, to }) => [from, to]), change.trash === true && moves.some(({ kind }) => kind === "folder"));
  }
}

export async function gatewayRowsMirrorHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const workspaceId = body.workspaceId;
  const changes = body.changes;
  if (typeof workspaceId !== "string" || !ID.test(workspaceId)) return badRequest();
  if (!Array.isArray(changes) || changes.length > ROWS_MIRROR_MAX_CHANGES) return badRequest();

  const skipped: Array<{ seq: unknown; reason: string }> = [];
  const began = Date.now();
  for (const change of changes) {
    if (Date.now() - began > BATCH_MS) return json({ applied: [], skipped, stopped: true });
    const entry = fieldsOf(change);
    const seq = entry.seq ?? null;
    if (!OPS.has(entry.op as string)) {
      skipped.push({ seq, reason: "unknown op" });
      continue;
    }
    try {
      await record(ctx, workspaceId as Id<"workspaces">, entry.op, fieldsOf(entry.record));
      skipped.push({ seq, reason: COPY_STOPPED });
    } catch (error) {
      // A shape the validator refused: this change alone is dropped. Anything else may be transient, so the batch
      // stops here and the caller sends the rest again.
      if (VALIDATION_ERROR.test(String((error as Error)?.message ?? error))) {
        skipped.push({ seq, reason: "bad change" });
        continue;
      }
      return json({ applied: [], skipped, stopped: true });
    }
  }
  return json({ applied: [], skipped });
}
