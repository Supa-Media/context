/**
 * A batch of moves in a keyed workspace (`move_notes` applied, as row changes):
 * the batch lands whole or not at all. Each move is a row change (`rowMove.ts`),
 * and the batch's rows are one mutation (`nodeRowMoves.rowMoveBatch`), so a
 * refused move throws and takes every move before it back.
 *
 * In order, as `rowMoveStart.ts` does for one move:
 *  1. Each move's names are read (`plan`) and judged as a single move is: a
 *     source the caller cannot see is not found, a folder holding a note the
 *     caller cannot see is refused, and every destination must be one the
 *     caller can see. The caller's visible rows are capped together, before
 *     anything is carried: hidden rows an archive merge carries never change
 *     that decision (`archivePath`).
 *  2. Each move's rules are carried to its new name (`carryPrivacy`), in order,
 *     and the tree's copy of the rules is refreshed once.
 *  3. The rows move. Small moves land in one mutation under `ROW_MOVE_MAX` (visible and hidden rows each capped);
 *     a move whose own subtree is over `ROW_MOVE_MAX` goes through `startRowMove`, which pages it in chunks of
 *     `ROW_MOVE_PAGE`. A refusal takes the carried rules back and throws the refusal of the move, naming it by
 *     its destination.
 *  4. The old names' rules go (`releasePrivacy`), forwarding is recorded, icons
 *     follow, and the search index follows.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { recordForwarding } from "../../../../mcp/src/forwarding.js";
import { remapIcons } from "@context/shared/src/folderIcons.cjs";
import type { Clearance } from "../clearance";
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
import { PRIVACY_KEY, canSee } from "../privacy";
import { type AddedRules, carryPrivacy, releasePrivacy } from "./movePrivacy";
import { ROW_MOVE_MAX, type RowMoveRefusal } from "./rowMove";
import { narrowingRefusal, refusal, startRowMove } from "./rowMoveStart";

/** One note or folder to move in the batch, old name to new. */
export interface BatchMove {
  from: string;
  to: string;
  /** The version the caller read, for a note: refused `CONFLICT` when it has moved on. */
  expectedEtag?: string;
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
}

/** The refusal a batch's throw carries (`nodeRowMoves.rowMoveBatch`): which move, and why. */
function batchRefusal(error: unknown, planned: readonly Planned[], clearance: Clearance, state: PrivacyState): unknown {
  const data = (error as { data?: unknown }).data;
  if (typeof data !== "object" || data === null || (data as { batchRefusal?: unknown }).batchRefusal !== true) return error;
  const { index, reason } = data as { index: number; reason: RowMoveRefusal };
  const entry = planned[index];
  if (entry === undefined) return error;
  const to = entry.move.to;
  const visible =
    entry.kind === "folder"
      ? folderVisibleAtScope(to, clearance, state.rules, state.overrides)
      : canSee(to, clearance.scope, state.rules, state.overrides, clearance.names);
  return refusal(reason, to, visible);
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

  // Each move's names are read at once: one after another, a batch of 20 outlasted the gateway's wait (2026-10-26).
  const plans = await Promise.all(moves.map((move) => ctx.runQuery(internal.functions.nodeRowMoves.plan, { workspaceId, from: move.from })));
  const state = await loadPrivacyState(store);
  if (state.invalid) throw new FileOpError("PRIVACY_MANIFEST_INVALID", "The privacy rules could not be read; the move was not made.");
  const wholeFolder = args.wholeFolder === true;
  const allowHiddenSources = args.allowHiddenSources === true;
  const visibleSource = (key: string) => canSee(key, clearance.scope, state.rules, state.overrides, clearance.names);
  const planned: Planned[] = [];
  const visibleCounts: number[] = [];
  let visibleTotal = 0;
  let hiddenTotal = 0;
  for (const [index, move] of moves.entries()) {
    const plan = plans[index];
    if (plan.kind === null) throw notFound();
    if (plan.unkeyed) throw refusal("unkeyed", move.to, true);
    const rootSeen = canSee(move.from, clearance.scope, state.rules, state.overrides, clearance.names);
    if (!allowHiddenSources && !rootSeen) throw notFound();
    if (plan.tooLarge && !(wholeFolder || allowHiddenSources)) throw refusal("too_large", move.to, true);
    // An archive merge past the plan's cap lists every file for its own count and destination checks: the visible
    // notes inside a hidden folder still count, wherever they fall in the path order.
    let files = plan.files;
    if (plan.tooLarge && (wholeFolder || allowHiddenSources) && !(plan.built && plan.kind === "folder" && !plan.listed)) {
      files = [];
      let after: string | undefined;
      for (;;) {
        const page = await ctx.runQuery(internal.functions.nodeRowMoves.planPage, { workspaceId, from: move.from, ...(after === undefined ? {} : { after }) });
        files.push(...page.files);
        if (page.unkeyed) throw refusal("unkeyed", move.to, true);
        if (page.next === null || page.next === after) break;
        after = page.next;
      }
    }
    // Count only rows the caller can see, even inside a hidden folder: a visible note there still counts, and a
    // hidden row never changes the caller's cap decision.
    const perRow = wholeFolder || allowHiddenSources;
    const countedVisibleRows = perRow
      ? plan.rowPaths.length > 0
        ? plan.rowPaths.filter(visibleSource).length
        : plan.tooLarge
          ? files.filter(visibleSource).length
          : rootSeen
            ? plan.rows
            : 0
      : rootSeen
        ? plan.rows
        : 0;
    const hiddenRows = perRow ? Math.max(0, plan.rows - countedVisibleRows) : rootSeen ? 0 : plan.rows;
    planned.push({
      move,
      kind: plan.kind,
      files,
      rows: plan.rows,
      rootSeen,
      visibleRows: countedVisibleRows,
      builtFolder: plan.built && plan.kind === "folder" && !plan.listed,
      tooLarge: plan.tooLarge,
    });
    visibleCounts.push(perRow ? files.filter(visibleSource).length : rootSeen ? files.length : 0);
    hiddenTotal += hiddenRows;
    visibleTotal += countedVisibleRows;
  }
  // A move whose own subtree is over the batch budget (`tooLarge`): a folder over `ROW_MOVE_MAX` moves through the
  // chunked paged path (`startRowMove`), never as one uncapped mutation. A batch keeps the documented transaction
  // budget for every other move: visible and hidden rows each capped at `ROW_MOVE_MAX`.
  const large = planned.filter((entry) => entry.tooLarge);
  const small = planned.filter((entry) => !entry.tooLarge);
  if (small.some((entry) => entry.move.from === undefined)) throw notFound();
  if (!wholeFolder && !allowHiddenSources && large.length > 0) throw refusal("too_large", large[0]!.move.to, true);
  const smallVisible = small.reduce((sum, entry) => sum + entry.visibleRows, 0);
  const smallHidden = small.reduce((sum, entry) => sum + Math.max(0, entry.rows - entry.visibleRows), 0);
  if (smallVisible > ROW_MOVE_MAX || smallHidden > ROW_MOVE_MAX) {
    throw new FileOpError("FOLDER_TOO_LARGE", "These moves hold too many notes to make in one step. Make them in smaller batches.");
  }
  // Paths a hidden row moved away from earlier in this same internal batch: their old rules travel with it, so a
  // visible row landing there is judged as it would be with the hidden row absent (`archivePath`'s merge).
  const vacated = new Set<string>();
  const wasVacated = (path: string) => {
    if (vacated.size === 0) return false;
    const parts = path.split("/");
    for (let depth = 1; depth <= parts.length; depth += 1) if (vacated.has(parts.slice(0, depth).join("/"))) return true;
    return false;
  };
  for (const entry of small) {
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
    const visiblePairs = wholeFolder || allowHiddenSources ? pairs.filter((pair) => visibleSource(pair.source)) : pairs;
    if (allowHiddenSources) {
      for (const pair of visiblePairs) {
        if (!wasVacated(pair.destination)) assertMoveDestinationsVisible([pair], clearance, state);
      }
    } else {
      assertMoveDestinationsVisible(visiblePairs, clearance, state);
    }
    if (entry.builtFolder && rootSeen && !wasVacated(move.to)) assertMoveDestinationsVisible([{ destination: move.to }], clearance, state);
    if (!rootSeen) vacated.add(move.from);
  }

  // Each move's rules go to its new name before any row moves, as one move's do; a batch that fails takes them back.
  // In rows mode the rows are the truth: nothing is carried, and each move narrows its own row where it would widen.
  const rowsTruth = await ctx.runQuery(internal.functions.nodesAccess.rowsMode, {});
  const carried: { from: string; to: string; added: AddedRules }[] = [];
  let privacyEtag: string | null = null;
  const undoCarried = async () => {
    for (const entry of [...carried].reverse()) {
      await releasePrivacy(store, { from: entry.to, undone: true, added: entry.added }).catch(() => {});
    }
  };
  try {
    // Every move's narrowing in one call: one a move read the workspace's rows again for each note.
    if (rowsTruth) {
      const refused = await ctx.runMutation(internal.functions.nodesAccess.narrowMoves, {
        workspaceId,
        moves: planned
          .filter((entry) => !entry.tooLarge)
          .map((entry) => ({ from: entry.move.from, to: entry.move.to, ...(entry.rootSeen ? {} : { carry: true }) })),
        owner: clearance.scope === "private",
        names: [...clearance.names],
      });
      if (refused !== null) throw narrowingRefusal(refused);
    }
    for (const { move } of small) {
      if (rowsTruth) continue;
      const carry = await carryPrivacy(store, move.from, move.to);
      if (carry === null) throw new FileOpError("PRIVACY_MANIFEST_INVALID", "The privacy rules could not be read; the move was not made.");
      carried.push({ from: move.from, to: move.to, added: carry.added });
      privacyEtag = carry.etag;
    }
  } catch (error) {
    await undoCarried();
    throw error;
  }
  // The callers' versions are the keys' (`idLayout.js`); rows the keys moved on from without telling them catch up first.
  // Each caller's version as the row carries it (`handedVersion.ts`).
  const expectations = await Promise.all(small.map(({ move }) => rowEtagFor(store, move.from, move.expectedEtag)));
  await catchUpKeyedRows(ctx, workspaceId, store, small.map(({ move }, index) => ({ path: move.from, expectedEtag: expectations[index] })));

  // Over-cap moves of their own go one at a time through `startRowMove`, which pages a big folder (and carries
  // hidden items in its pages); they keep the batch's one-transaction behaviour per move and never exceed the
  // documented read budget. Small moves land together under the batch cap below.
  const madeByIndex = new Map<number, MoveResult>();
  const largePlanned = planned
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.tooLarge);
  for (const { entry, index } of largePlanned) {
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
      ...(!rootSeen ? { allowHiddenSources: true } : {}),
    });
    if (result === null) throw new FileOpError("KEYED_WORKSPACE", "This workspace does not move rows in one step.");
    madeByIndex.set(index, result);
  }
  if (small.length > 0) {
    // Rows mode hands out the rows' version after the over-cap moves' own narrowing and snapshot refresh.
    if (rowsTruth) privacyEtag = await ctx.runQuery(internal.functions.nodesAccess.privacyEtagNow, { workspaceId });
    try {
      await ctx.runMutation(internal.functions.nodeRowMoves.rowMoveBatch, {
        workspaceId,
        moves: small.map(({ move, files, builtFolder, visibleRows, tooLarge }, index) => ({
          from: move.from,
          to: move.to,
          ...(expectations[index] === undefined ? {} : { expectedEtag: expectations[index] }),
          ...(builtFolder || tooLarge ? {} : { plannedFiles: files }),
          countedRows: visibleRows,
        })),
        privacyEtag,
        now,
      });
    } catch (error) {
      await undoCarried();
      throw batchRefusal(error, small, clearance, state);
    }
  }

  if (!rowsTruth) for (const entry of carried) await releasePrivacy(store, { from: entry.from, undone: false, added: entry.added });
  if (small.length > 0) {
    await recordForwarding(
      store,
      small.map(({ move, kind }) => ({ from: move.from, to: move.to, kind: kind === "folder" ? ("folder" as const) : ("note" as const) })),
      { now },
    );
    await remapIcons(store, small.map(({ move }) => ({ from: move.from, to: move.to })));
    // The links follow behind the moves (`linkRepair.ts`).
    await queueLinkRepair(
      ctx,
      workspaceId,
      small.flatMap(({ move, files }) => files.map((file) => ({ from: file, to: move.to + file.slice(move.from.length) }))),
      now,
    );
    if (args.projection) {
      await followInProjection(
        store,
        { written: [], gone: [], moved: small.map(({ move }) => [move.from, move.to]) },
        args.projection,
      );
    }
  }
  const made: MoveResult[] = [];
  let smallIndex = 0;
  for (let index = 0; index < planned.length; index += 1) {
    const entry = planned[index]!;
    if (entry.tooLarge) {
      made.push(madeByIndex.get(index)!);
    } else {
      const visible = small[smallIndex]!;
      made.push({
        from: visible.move.from,
        to: visible.move.to,
        paths: [visible.move.to],
        queued: visibleCounts[index] ?? visible.files.length,
        rowed: true,
      });
      smallIndex += 1;
    }
  }
  return made;
}
