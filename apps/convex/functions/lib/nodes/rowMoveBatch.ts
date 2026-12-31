/**
 * A batch of moves in a keyed workspace (`move_notes` applied, as row changes):
 * the batch lands whole or not at all. Each move's names are read (`plan`),
 * every move is judged before anything moves, and the moves are then made in
 * their planned order: consecutive small moves in one mutation under
 * `ROW_MOVE_MAX` rows, and a move whose own subtree is over `ROW_MOVE_MAX`
 * through the paged move (`startRowMove`), which pages it in chunks of
 * `ROW_MOVE_PAGE`. A move refused while the batch runs takes every move already
 * made back (and the carried rules with them).
 *
 * Order matters: an archive merge plans a hidden destination's displacement
 * before the visible arrival at the name it frees (`archivePath`), so keeping
 * the planned order lets the arrival land as it would with nothing there.
 *
 * In order, as `rowMoveStart.ts` does for one move:
 *  1. Each move's names are read (`plan`) and judged as a single move is: a
 *     source the caller cannot see is not found, and every destination must be
 *     one the caller can see. The caller's visible rows are capped together;
 *     hidden rows an archive merge carries never change that decision or the
 *     answer, and each transaction never holds more than `ROW_MOVE_MAX` rows.
 *  2. Every refusal a move can know up front is checked before any write: the
 *     source and its version, the Archive and built-in folder fences, and the
 *     rules' narrowing/refusals (`narrowRowsForMovesDetailed`), judged in the
 *     planned order on the rules the moves before each leave.
 *  3. The rows move in planned order: a small run in one mutation (carrying its
 *     narrowing, in rows mode, in that same transaction) and an over-cap move
 *     through `startRowMove`. A refusal takes the batch's moves back.
 *  4. The old names' rules go (`releasePrivacy`), forwarding is recorded, icons
 *     follow, and the search index follows.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { recordForwarding } from "../../../../mcp/src/forwarding.js";
import { remapIcons } from "@context/shared/src/folderIcons.cjs";
import type { Clearance } from "../clearance";
import { clearanceOf } from "../clearance";
import { FileOpError, notFound } from "../fileOps/errors";
import { folderVisibleAtScope } from "../fileOps/listing";
import { assertMoveDestinationsVisible } from "../fileOps/moveRules";
import { hidesBeneath } from "./builtJudge";
import type { MoveResult } from "../fileOps/moving";
import { loadPrivacyState, type PrivacyState } from "../fileOps/privacyState";
import { followInProjection, type ProjectionClient } from "../fileOps/search";
import type { FileStore } from "../fileOps/store";
import { catchUpKeyedRows } from "./rowCatchUp";
import { queueLinkRepair } from "./linkRepair";
import { rowEtagFor } from "./handedVersion";
import { canSee, foldPath } from "../privacy";
import { type AddedRules, carryPrivacy, releasePrivacy } from "./movePrivacy";
import { ROW_MOVE_MAX, type RowMoveRefusal } from "./rowMove";
import { ROW_MOVE_LEASE_MS } from "./rowMoveChunks";
import type { NarrowUndo } from "./setAccess";
import { narrowingRefusal, refusal, startRowMove } from "./rowMoveStart";

/** One note or folder to move in the batch, old name to new. */
export interface BatchMove {
  from: string;
  to: string;
  /** The version the caller read, for a note: refused `CONFLICT` when it has moved on. */
  expectedEtag?: string;
  /** An archive merge's own internal step (a split displacement restoring visible content): never counted or shown. */
  internal?: boolean;
}

interface Planned {
  move: BatchMove;
  kind: "file" | "folder";
  files: string[];
  rows: number;
  /** The move's source root is visible to the caller; a false one is an internal archive carry. */
  rootSeen: boolean;
  /** Rows that count against `ROW_MOVE_MAX` for the caller: its visible rows, never hidden carried ones. */
  visibleRows: number;
  /** A folder on built paths: its files are not listed, and the rules beneath it are judged (`hiddenBeneath`). */
  builtFolder: boolean;
  /** The move's subtree is over the per-move cap, so it goes through the paged move (`startRowMove`). */
  tooLarge: boolean;
  /** An internal archive step, silent in the caller's answer and never counted. */
  internal: boolean;
  /** The path this move's source stood at before earlier moves of this batch (equal to `from` when not chained). */
  sourceAtStart: string;
  /** Whether an earlier move of this batch moves its source here (`sourceAtStart !== from`). */
  chained: boolean;
}

/** The refusal a batch's throw carries (`nodeRowMoves.rowMoveBatch`): which move, and why. */
function batchRefusal(error: unknown, planned: readonly Planned[], clearance: Clearance, state: PrivacyState): unknown {
  const data = (error as { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return error;
  const record = data as { batchRefusal?: boolean; batchNarrow?: boolean; refusal?: RowMoveRefusal | string; index?: number; reason?: RowMoveRefusal };
  if (record.batchNarrow === true && typeof record.refusal === "string") return narrowingRefusal(record.refusal as Parameters<typeof narrowingRefusal>[0]);
  if (record.batchRefusal !== true) return error;
  const { index, reason } = record as { index: number; reason: RowMoveRefusal };
  const entry = planned[index];
  if (entry === undefined) return error;
  const to = entry.move.to;
  const visible =
    entry.kind === "folder"
      ? folderVisibleAtScope(to, clearance, state.rules, state.overrides)
      : canSee(to, clearance.scope, state.rules, state.overrides, clearance.names);
  return refusal(reason, to, visible);
}

/** Whether `path` is `from` or under it: a path a hidden row moved away from earlier in this batch. */
function underPath(path: string, from: string): boolean {
  return path === from || path.startsWith(`${from}/`);
}

/**
 * Move every move in `moves` in one keyed transaction, or none. Throws the
 * refusal of the first move that cannot be made, as a single move's would be.
 */
export async function startRowMoveBatch(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    store: FileStore;
    moves: readonly BatchMove[];
    clearance: Clearance;
    now: number;
    projection?: ProjectionClient | null;
    /** A folder move carries hidden items too (`files.whole-folder-moves`). */
    wholeFolder?: boolean;
    /** An archive merge's own internal moves of rows the caller cannot see (`archivePath`); never set by a client call. */
    allowHiddenSources?: boolean;
  },
): Promise<MoveResult[]> {
  const { workspaceId, store, moves, clearance, now } = args;
  if (moves.length === 0) throw new FileOpError("PATH_INVALID", "A batch needs at least one move.");

  // The path each move's source stood at before earlier moves of this batch: a split displacement restores a
  // visible row from the aside name an earlier move of the same batch creates.
  const sourceAtStart: string[] = [];
  const earlier: { from: string; to: string }[] = [];
  for (const move of moves) {
    let lookup = move.from;
    for (let at = earlier.length - 1; at >= 0; at -= 1) {
      const prior = earlier[at]!;
      if (lookup === prior.to || lookup.startsWith(`${prior.to}/`)) {
        // Follow every earlier hop back to the path the source stood at when the batch began (a split restore
        // can create a path that a later relocation reads).
        lookup = `${prior.from}${lookup.slice(prior.to.length)}`;
      }
    }
    sourceAtStart.push(lookup);
    earlier.push({ from: move.from, to: move.to });
  }
  // Each move's names are read at once: one after another, a batch of 20 outlasted the gateway's wait (2026-10-26).
  const plans = await Promise.all(
    moves.map((move, index) =>
      ctx.runQuery(internal.functions.nodeRowMoves.plan, {
        workspaceId,
        from: sourceAtStart[index]!,
        ...(sourceAtStart[index]! === move.from ? { to: move.to } : {}),
      }),
    ),
  );
  const state = await loadPrivacyState(store);
  if (state.invalid) throw new FileOpError("PRIVACY_MANIFEST_INVALID", "The privacy rules could not be read; the move was not made.");
  const wholeFolder = args.wholeFolder === true;
  const allowHiddenSources = args.allowHiddenSources === true;
  const perRow = wholeFolder || allowHiddenSources;
  const visibleSource = (key: string) => canSee(key, clearance.scope, state.rules, state.overrides, clearance.names);
  const planned: Planned[] = [];
  const visibleCounts: number[] = [];
  for (const [index, move] of moves.entries()) {
    const plan = plans[index];
    if (plan.kind === null) throw notFound();
    if (plan.unkeyed) throw refusal("unkeyed", move.to, true);
    const isInternal = move.internal === true;
    const chained = sourceAtStart[index]! !== move.from;
    const rootSeen = canSee(move.from, clearance.scope, state.rules, state.overrides, clearance.names);
    if (!allowHiddenSources && !rootSeen) throw notFound();
    if (plan.blocked !== null) {
      const visible = plan.kind === "folder" ? folderVisibleAtScope(move.to, clearance, state.rules, state.overrides) : rootSeen;
      throw refusal(plan.blocked, move.to, visible);
    }
    if (plan.tooLarge && !perRow) throw refusal("too_large", move.to, true);
    // An archive merge past the plan's cap lists every file for its own count and destination checks: the visible
    // notes inside a hidden folder still count, wherever they fall in the path order.
    let files = plan.files;
    if (plan.tooLarge && perRow && !(plan.built && plan.kind === "folder" && !plan.listed)) {
      files = [];
      let after: string | undefined;
      for (;;) {
        const page = await ctx.runQuery(internal.functions.nodeRowMoves.planPage, { workspaceId, from: sourceAtStart[index]!, ...(after === undefined ? {} : { after }) });
        files.push(...page.files);
        if (page.unkeyed) throw refusal("unkeyed", move.to, true);
        if (page.next === null || page.next === after) break;
        after = page.next;
      }
    }
    if (chained) {
      // A chained move's rows are named at the path they will hold once the earlier move of this batch lands.
      const base = sourceAtStart[index]!;
      files = files.map((file) => `${move.from}${file.slice(base.length)}`);
    }
    // Count only rows the caller can see, even inside a hidden folder: a visible note there still counts, and a
    // hidden row never changes the caller's cap decision. An internal archive step is never the caller's move.
    const countedVisibleRows = isInternal
      ? 0
      : perRow
        ? plan.rowPaths.length > 0
          ? plan.rowPaths.filter((key) => visibleSource(chained ? `${move.from}${key.slice(sourceAtStart[index]!.length)}` : key)).length
          : plan.tooLarge
            ? files.filter(visibleSource).length
            : rootSeen
              ? plan.rows
              : 0
        : rootSeen
          ? plan.rows
          : 0;
    planned.push({
      move,
      kind: plan.kind,
      files,
      rows: plan.rows,
      rootSeen,
      visibleRows: countedVisibleRows,
      builtFolder: plan.built && plan.kind === "folder" && !plan.listed,
      tooLarge: plan.tooLarge,
      internal: isInternal,
      sourceAtStart: sourceAtStart[index]!,
      chained,
    });
    visibleCounts.push(isInternal ? 0 : perRow ? files.filter(visibleSource).length : rootSeen ? files.length : 0);
  }
  // The caller's visible rows in the small moves are capped together. Hidden rows never change this decision: a
  // clean folder and one holding hidden rows answer the same. A single over-cap move pages through `startRowMove`
  // instead (only whole-folder/archive internal batches may carry one).
  const smallVisible = planned.filter((entry) => !entry.tooLarge).reduce((sum, entry) => sum + entry.visibleRows, 0);
  if (smallVisible > ROW_MOVE_MAX) {
    throw new FileOpError("FOLDER_TOO_LARGE", "These moves hold too many notes to make in one step. Make them in smaller batches.");
  }

  // Every destination is judged visible to the caller, in planned order: a path a hidden row was displaced from
  // earlier in the batch is judged as the visible row landing there will find it (`archivePath`'s merge).
  const vacated: string[] = [];
  const wasVacated = (path: string) => {
    const folded = foldPath(path);
    return vacated.some((from) => {
      const away = foldPath(from);
      return folded === away || folded.startsWith(`${away}/`);
    });
  };
  for (const entry of planned) {
    const { move, rootSeen } = entry;
    // A folder with something in it this caller cannot see cannot move as one: the row move takes all of it.
    if (
      !wholeFolder &&
      !allowHiddenSources &&
      (entry.files.some((key) => !visibleSource(key)) ||
        (entry.builtFolder && (await hidesBeneath(ctx, workspaceId, move.from, clearance, state))))
    ) {
      throw new FileOpError("CONFLICT", "That folder cannot move in one step.");
    }
    const pairs = entry.files.map((key) => ({ source: key, destination: `${move.to}${key.slice(move.from.length)}` }));
    const visiblePairs = perRow ? pairs.filter((pair) => visibleSource(pair.source)) : pairs;
    if (allowHiddenSources) {
      for (const pair of visiblePairs) {
        if (!wasVacated(pair.destination)) assertMoveDestinationsVisible([pair], clearance, state);
      }
    } else {
      assertMoveDestinationsVisible(visiblePairs, clearance, state);
    }
    if (entry.builtFolder && rootSeen && !wasVacated(move.to)) assertMoveDestinationsVisible([{ destination: move.to }], clearance, state);
    if (!rootSeen) vacated.push(move.from);
  }

  const rowsTruth = await ctx.runQuery(internal.functions.nodesAccess.rowsMode, {});
  let batchId: Id<"rowMoves"> | null = null;
  let undoByMove: NarrowUndo[][] = planned.map(() => []);
  if (rowsTruth) {
    // A whole-folder archive that can span transactions gets a durable record before any write: a request that
    // stops between steps leaves it for the watchdog (`rollbackBatchPage`) to roll the committed prefix back.
    const durable = (wholeFolder || allowHiddenSources) && (planned.length > 1 || planned.some((entry) => entry.tooLarge));
    const narrowed = await ctx.runMutation(internal.functions.nodesAccess.narrowMoves, {
      workspaceId,
      moves: planned.map((entry) => ({ from: entry.move.from, to: entry.move.to, ...(entry.rootSeen && !entry.internal ? {} : { carry: true }) })),
      owner: clearance.scope === "private",
      names: [...clearance.names],
      check: true,
      ...(durable
        ? {
            openBatch: {
              from: planned[0]!.move.from,
              to: planned[0]!.move.to,
              scope: clearance.scope,
              grantedNames: [...clearance.names],
              now,
              moves: planned.map((entry) => ({
                from: entry.move.from,
                to: entry.move.to,
                kind: entry.kind,
                internal: entry.internal,
                rootSeen: entry.rootSeen,
                rows: entry.rows,
                tooLarge: entry.tooLarge,
              })),
            },
          }
        : {}),
    });
    if (narrowed.refusal !== null) throw narrowingRefusal(narrowed.refusal);
    batchId = narrowed.batchId;
    undoByMove = (narrowed.undoByMove ?? undoByMove) as NarrowUndo[][];
    if (batchId !== null) {
      const scheduled = ctx.scheduler?.runAfter?.(ROW_MOVE_LEASE_MS, internal.functions.nodeRowMoves.continueRowMove, { id: batchId });
      if (scheduled !== undefined) await scheduled;
    }
  }

  // Each move's rules go to its new name before its rows move, as one move's do; a batch that fails takes them back.
  const carried: { from: string; to: string; added: AddedRules }[] = [];
  let privacyEtag: string | null = null;
  const undoCarried = async () => {
    for (const entry of [...carried].reverse()) {
      await releasePrivacy(store, { from: entry.to, undone: true, added: entry.added }).catch(() => {});
    }
  };

  const madeByIndex = new Map<number, MoveResult>();
  const committed: { from: string; to: string; index: number; undo: NarrowUndo[] }[] = [];
  const vacatedPaths: string[] = [];
  try {
    let index = 0;
    while (index < planned.length) {
      const entry = planned[index]!;
      if (entry.tooLarge) {
        // Over-cap moves go through `startRowMove` at their planned place, paging a big folder (hidden items in
        // its pages included) inside Convex's read budget.
        const { move, rootSeen } = entry;
        const result = await startRowMove(ctx, {
          workspaceId,
          store,
          from: move.from,
          to: move.to,
          clearance,
          now,
          projection: args.projection ?? null,
          ...(move.expectedEtag === undefined ? {} : { expectedEtag: move.expectedEtag }),
          wholeFolder: true,
          deferFollow: true,
          ...(!rootSeen ? { allowHiddenSources: true } : {}),
          ...(vacatedPaths.length > 0 ? { vacated: [...vacatedPaths] } : {}),
        });
        if (result === null) throw new FileOpError("KEYED_WORKSPACE", "This workspace does not move rows in one step.");
        madeByIndex.set(index, result);
        if (batchId !== null) {
          await ctx.runMutation(internal.functions.nodeRowMoves.rowMoveRules, { id: batchId, privacyEtag: null, batchCommitted: index + 1 });
        }
        committed.push({ from: move.from, to: move.to, index, undo: undoByMove[index] ?? [] });
        if (!rootSeen) vacatedPaths.push(move.from);
        index += 1;
        continue;
      }
      // Consecutive small moves within one transaction's row budget, in planned order.
      let end = index;
      let groupRows = 0;
      while (end < planned.length && !planned[end]!.tooLarge) {
        const size = planned[end]!.rows;
        if (end > index && groupRows + size > ROW_MOVE_MAX) break;
        groupRows += Math.max(1, size);
        end += 1;
      }
      const group = planned.slice(index, end).map((item, offset) => ({ entry: item, at: index + offset }));
      if (!rowsTruth) {
        for (const { entry: item } of group) {
          const carry = await carryPrivacy(store, item.move.from, item.move.to);
          if (carry === null) throw new FileOpError("PRIVACY_MANIFEST_INVALID", "The privacy rules could not be read; the move was not made.");
          carried.push({ from: item.move.from, to: item.move.to, added: carry.added });
          privacyEtag = carry.etag;
        }
      }
      // The callers' versions are the keys' (`idLayout.js`); rows the keys moved on from without telling them catch up first.
      const expectations = await Promise.all(group.map(({ entry: item }) => rowEtagFor(store, item.move.from, item.move.expectedEtag)));
      await catchUpKeyedRows(ctx, workspaceId, store, group.map(({ entry: item }, offset) => ({ path: item.move.from, expectedEtag: expectations[offset] })));
      const handed = rowsTruth ? await ctx.runQuery(internal.functions.nodesAccess.privacyEtagNow, { workspaceId }) : privacyEtag;
      let groupMoved: { narrowUndo?: NarrowUndo[] }[] = [];
      try {
        groupMoved = await ctx.runMutation(internal.functions.nodeRowMoves.rowMoveBatch, {
          workspaceId,
          moves: group.map(({ entry: item }, offset) => ({
            from: item.move.from,
            to: item.move.to,
            ...(expectations[offset] === undefined ? {} : { expectedEtag: expectations[offset] }),
            ...(item.builtFolder ? {} : { plannedFiles: item.files }),
            countedRows: item.rows,
            ...(item.rootSeen && !item.internal ? {} : { carry: true }),
          })),
          privacyEtag: handed,
          now,
          ...(rowsTruth ? { narrow: { owner: clearance.scope === "private", names: [...clearance.names] } } : {}),
          ...(batchId === null ? {} : { batch: { id: batchId, index, count: group.length } }),
        });
      } catch (error) {
        throw batchRefusal(error, group.map(({ entry: item }) => item), clearance, state);
      }
      for (const { entry: item, at } of group) {
        madeByIndex.set(at, {
          from: item.move.from,
          to: item.move.to,
          paths: [item.move.to],
          queued: visibleCounts[at] ?? item.files.length,
          rowed: true,
        });
        const actualUndo = groupMoved[at - index]?.narrowUndo;
        committed.push({ from: item.move.from, to: item.move.to, index: at, undo: actualUndo ?? undoByMove[at] ?? [] });
        if (!item.rootSeen) vacatedPaths.push(item.move.from);
      }
      index = end;
    }
  } catch (error) {
    await undoCarried();
    // Take back every move this batch already made, newest first, as the owner: the batch lands whole or not at all.
    for (const move of [...committed].reverse()) {
      try {
        await startRowMove(ctx, {
          workspaceId,
          store,
          from: move.to,
          to: move.from,
          clearance: clearanceOf("private"),
          now,
          wholeFolder: true,
          allowHiddenSources: true,
          deferFollow: true,
        });
      } catch (rollbackError) {
        // Best effort: a rollback that cannot land leaves the original refusal to answer, but the failure is recorded
        // by name (never a path) so a partly moved tree can be found.
        console.error(JSON.stringify({
          event: "rowMoveBatch.rollback_failed",
          workspaceId,
          error: String((rollbackError as Error)?.name ?? "Error"),
        }));
      }
    }
    // Take back the access narrowing the committed moves wrote, newest first: a failed batch changes nobody's access.
    const undone = [...committed].reverse().flatMap((move) => move.undo);
    if (rowsTruth && undone.length > 0) {
      await ctx.runMutation(internal.functions.nodesAccess.narrowMoves, { workspaceId, undo: undone }).catch((undoError: unknown) => {
        console.error(JSON.stringify({
          event: "rowMoveBatch.rollback_undo_failed",
          workspaceId,
          error: String((undoError as Error)?.name ?? "Error"),
        }));
      });
    }
    if (batchId !== null) {
      await ctx.runMutation(internal.functions.nodeRowMoves.rowMoveSettled, { id: batchId }).catch(() => {});
    }
    throw error;
  }

  // Every move landed: the durable record goes before the derivatives follow (the watchdog has nothing to undo).
  if (batchId !== null) await ctx.runMutation(internal.functions.nodeRowMoves.rowMoveSettled, { id: batchId });

  if (!rowsTruth) for (const entry of carried) await releasePrivacy(store, { from: entry.from, undone: false, added: entry.added });
  // Every planned move's forwarding, icons, link repairs and search follow in the planned order, in one call per
  // ledger: an arrival is recorded after the displacement that left its name (forwarding.js orders within a call),
  // and a large move's derivatives are not recorded early inside startRowMove.
  await recordForwarding(
    store,
    planned.map(({ move, kind }) => ({ from: move.from, to: move.to, kind: kind === "folder" ? ("folder" as const) : ("note" as const) })),
    { now },
  );
  await remapIcons(store, planned.map(({ move }) => ({ from: move.from, to: move.to })));
  await queueLinkRepair(
    ctx,
    workspaceId,
    planned.flatMap(({ move, files }) => files.map((file) => ({ from: file, to: move.to + file.slice(move.from.length) }))),
    now,
  );
  if (args.projection) {
    await followInProjection(
      store,
      { written: [], gone: [], moved: planned.map(({ move }) => [move.from, move.to]) },
      args.projection,
    );
  }
  const made: MoveResult[] = [];
  for (let at = 0; at < planned.length; at += 1) {
    const result = madeByIndex.get(at);
    if (result === undefined) throw new FileOpError("PATH_INVALID", "A batch move did not land.");
    made.push(result);
  }
  return made;
}
